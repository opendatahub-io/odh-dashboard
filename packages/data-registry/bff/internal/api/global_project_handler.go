package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"sort"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-registry/bff/internal/constants"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/kubernetes"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/util/validation"
)

const (
	GlobalProjectCandidatesPath = ApiPathPrefix + "/global-project/candidates"
	GlobalProjectSettingPath    = ApiPathPrefix + "/global-project/setting"
	GlobalProjectDiscoveryPath  = ApiPathPrefix + "/global-project/discovery"
	globalProjectSelectionKey   = kubernetes.GlobalProjectSelectionDataKey
)

type GlobalProjectCandidate struct {
	Namespace   string  `json:"namespace"`
	DisplayName *string `json:"displayName,omitempty"`
	Description *string `json:"description,omitempty"`
	Phase       string  `json:"phase"`
}

type GlobalProjectSelection struct {
	Namespace string `json:"namespace"`
}

type GlobalProjectSetting struct {
	State           string                   `json:"state"`
	Projects        []GlobalProjectSelection `json:"projects"`
	UID             string                   `json:"uid"`
	ResourceVersion string                   `json:"resourceVersion"`
	InvalidReason   string                   `json:"invalidReason,omitempty"`
}

type GlobalProjectDiscovery struct {
	State    string                   `json:"state"`
	Projects []GlobalProjectSelection `json:"projects"`
}

type GlobalProjectCandidatesEnvelope Envelope[[]GlobalProjectCandidate, None]
type GlobalProjectSettingEnvelope Envelope[GlobalProjectSetting, None]
type GlobalProjectDiscoveryEnvelope Envelope[GlobalProjectDiscovery, None]

type saveGlobalProjectSettingRequest struct {
	Projects                *[]GlobalProjectSelection `json:"projects"`
	ExpectedUID             string                    `json:"expectedUID"`
	ExpectedResourceVersion string                    `json:"expectedResourceVersion"`
}

type globalProjectSelectionDocument struct {
	SchemaVersion *int                      `json:"schemaVersion"`
	Projects      *[]GlobalProjectSelection `json:"projects"`
}

func (app *App) GetGlobalProjectCandidatesHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	client, ok := app.globalProjectCallerClient(w, r, ctx)
	if !ok {
		return
	}
	namespace, err := globalProjectNamespace()
	if err != nil {
		app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "global project Settings are unavailable", err)
		return
	}
	// This named ConfigMap read gates the admin candidate API with the caller's RBAC.
	if _, err := client.GetGlobalProjectSelection(ctx, namespace); err != nil {
		app.globalProjectKubernetesError(w, r, "FORBIDDEN", "global project Settings access is required", err)
		return
	}
	projects, err := client.ListProjects(ctx)
	if err != nil {
		app.globalProjectKubernetesError(w, r, "PROJECT_LIST_UNAVAILABLE", "caller-visible Projects are unavailable", err)
		return
	}

	candidates := make([]GlobalProjectCandidate, 0, len(projects))
	dashboardNamespace := namespace
	for _, project := range projects {
		candidate, eligible := globalProjectCandidateFrom(project, dashboardNamespace)
		if !eligible {
			continue
		}
		candidates = append(candidates, candidate)
	}
	sort.Slice(candidates, func(i, j int) bool { return candidates[i].Namespace < candidates[j].Namespace })
	if err := app.WriteJSON(w, http.StatusOK, GlobalProjectCandidatesEnvelope{Data: candidates}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) GetGlobalProjectSettingHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	client, ok := app.globalProjectCallerClient(w, r, ctx)
	if !ok {
		return
	}
	namespace, err := globalProjectNamespace()
	if err != nil {
		app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "global project Settings are unavailable", err)
		return
	}
	configMap, err := client.GetGlobalProjectSelection(ctx, namespace)
	if err != nil {
		app.globalProjectKubernetesError(w, r, "FORBIDDEN", "global project Settings access is required", err)
		return
	}
	setting := GlobalProjectSetting{
		State:           "invalid",
		Projects:        []GlobalProjectSelection{},
		UID:             string(configMap.UID),
		ResourceVersion: configMap.ResourceVersion,
	}
	raw, found := configMap.Data[globalProjectSelectionKey]
	if !found {
		setting.InvalidReason = "selection.json is missing"
		app.writeGlobalProjectSetting(w, r, setting)
		return
	}
	document, parseErr := decodeGlobalProjectSelection(raw)
	if parseErr != nil {
		setting.Projects = recoverGlobalProjectSelection(raw)
		setting.InvalidReason = "stored selection is malformed or unsupported"
		app.writeGlobalProjectSetting(w, r, setting)
		return
	}
	setting.Projects = *document.Projects
	if len(setting.Projects) == 0 {
		setting.State = "unset"
		app.writeGlobalProjectSetting(w, r, setting)
		return
	}
	setting.State = "selected"
	app.writeGlobalProjectSetting(w, r, setting)
}

func (app *App) PutGlobalProjectSettingHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	client, ok := app.globalProjectCallerClient(w, r, ctx)
	if !ok {
		return
	}
	var request saveGlobalProjectSettingRequest
	if err := app.ReadJSON(w, r, &request); err != nil {
		app.globalProjectError(w, r, http.StatusUnprocessableEntity, "INVALID_REQUEST", "invalid global project selection request", err)
		return
	}
	if request.Projects == nil || request.ExpectedUID == "" || request.ExpectedResourceVersion == "" {
		app.globalProjectError(w, r, http.StatusUnprocessableEntity, "INVALID_REQUEST", "projects, expectedUID, and expectedResourceVersion are required", nil)
		return
	}
	if len(*request.Projects) > 1 {
		app.globalProjectError(w, r, http.StatusUnprocessableEntity, "INVALID_SELECTION", "version 1 supports zero or one project", nil)
		return
	}
	namespace, err := globalProjectNamespace()
	if err != nil {
		app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "global project Settings are unavailable", err)
		return
	}
	configMap, err := client.GetGlobalProjectSelection(ctx, namespace)
	if err != nil {
		app.globalProjectKubernetesError(w, r, "FORBIDDEN", "global project Settings access is required", err)
		return
	}
	if string(configMap.UID) != request.ExpectedUID || configMap.ResourceVersion != request.ExpectedResourceVersion {
		app.globalProjectError(w, r, http.StatusConflict, "STALE_SELECTION", "selection changed; reload before saving", nil)
		return
	}
	if len(*request.Projects) == 1 {
		projectName := (*request.Projects)[0].Namespace
		if !isGlobalProjectNameEligible(projectName, namespace) {
			app.globalProjectError(w, r, http.StatusUnprocessableEntity, "INELIGIBLE_PROJECT", "selected Project is not eligible", nil)
			return
		}
		_, eligible, err := validateCallerProject(ctx, client, projectName, namespace)
		if err != nil {
			app.globalProjectKubernetesError(w, r, "PROJECT_LIST_UNAVAILABLE", "caller-visible Project validation is unavailable", err)
			return
		}
		if !eligible {
			app.globalProjectError(w, r, http.StatusUnprocessableEntity, "INELIGIBLE_PROJECT", "selected Project is not a caller-visible Active Project", nil)
			return
		}
	}

	document := globalProjectSelectionDocument{SchemaVersion: intPointer(1), Projects: request.Projects}
	encoded, err := json.Marshal(document)
	if err != nil {
		app.globalProjectError(w, r, http.StatusInternalServerError, "INTERNAL_ERROR", "could not encode global project selection", err)
		return
	}
	if configMap.Data == nil {
		configMap.Data = make(map[string]string)
	}
	configMap.Data[globalProjectSelectionKey] = string(encoded)
	updated, err := client.UpdateGlobalProjectSelection(ctx, namespace, configMap)
	if err != nil {
		if apierrors.IsConflict(err) {
			app.globalProjectError(w, r, http.StatusConflict, "STALE_SELECTION", "selection changed; reload before saving", nil)
			return
		}
		app.globalProjectKubernetesError(w, r, "FORBIDDEN", "global project Settings write is not permitted", err)
		return
	}
	state := "selected"
	if len(*request.Projects) == 0 {
		state = "unset"
	}
	app.writeGlobalProjectSetting(w, r, GlobalProjectSetting{
		State:           state,
		Projects:        *request.Projects,
		UID:             string(updated.UID),
		ResourceVersion: updated.ResourceVersion,
	})
}

func (app *App) GetGlobalProjectDiscoveryHandler(w http.ResponseWriter, r *http.Request, _ httprouter.Params) {
	ctx := r.Context()
	client, ok := app.globalProjectCallerClient(w, r, ctx)
	if !ok {
		return
	}
	identity, _ := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if _, err := client.GetUser(identity); err != nil {
		switch {
		case apierrors.IsUnauthorized(err):
			app.globalProjectError(w, r, http.StatusUnauthorized, "401", "authentication required", err)
		case apierrors.IsForbidden(err):
			app.globalProjectError(w, r, http.StatusForbidden, "FORBIDDEN", "caller identity could not be verified", err)
		default:
			app.globalProjectError(w, r, http.StatusServiceUnavailable, "IDENTITY_UNAVAILABLE", "caller identity could not be verified", err)
		}
		return
	}
	state := GlobalProjectDiscovery{State: "unavailable", Projects: []GlobalProjectSelection{}}
	if app.globalProjectSelectionReader == nil {
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	namespace, err := globalProjectNamespace()
	if err != nil {
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	selection, err := app.globalProjectSelectionReader.GetSelectionConfigMap(ctx, namespace)
	if err != nil {
		if apierrors.IsNotFound(err) {
			app.writeGlobalProjectDiscovery(w, r, state)
			return
		}
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	rawSelection, found := selection.Data[globalProjectSelectionKey]
	if !found {
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	document, err := decodeGlobalProjectSelection(rawSelection)
	if err != nil {
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	if len(*document.Projects) == 0 {
		app.writeGlobalProjectDiscovery(w, r, GlobalProjectDiscovery{State: "unset", Projects: []GlobalProjectSelection{}})
		return
	}
	selected := (*document.Projects)[0].Namespace
	if !isGlobalProjectNameEligible(selected, namespace) {
		app.writeGlobalProjectDiscovery(w, r, state)
		return
	}
	app.writeGlobalProjectDiscovery(w, r, GlobalProjectDiscovery{
		State:    "selected",
		Projects: []GlobalProjectSelection{{Namespace: selected}},
	})
}

func (app *App) globalProjectCallerClient(w http.ResponseWriter, r *http.Request, ctx context.Context) (kubernetes.KubernetesClientInterface, bool) {
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*kubernetes.RequestIdentity)
	if !ok || identity == nil || identity.Token == "" {
		app.globalProjectError(w, r, http.StatusUnauthorized, "401", "authentication required", nil)
		return nil, false
	}
	if app.kubernetesClientFactory == nil {
		app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "Kubernetes access is unavailable", nil)
		return nil, false
	}
	client, err := app.kubernetesClientFactory.GetClient(ctx)
	if err != nil {
		app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "Kubernetes access is unavailable", err)
		return nil, false
	}
	return client, true
}

func (app *App) writeGlobalProjectSetting(w http.ResponseWriter, r *http.Request, setting GlobalProjectSetting) {
	if err := app.WriteJSON(w, http.StatusOK, GlobalProjectSettingEnvelope{Data: setting}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) writeGlobalProjectDiscovery(w http.ResponseWriter, r *http.Request, discovery GlobalProjectDiscovery) {
	if err := app.WriteJSON(w, http.StatusOK, GlobalProjectDiscoveryEnvelope{Data: discovery}, nil); err != nil {
		app.serverErrorResponse(w, r, err)
	}
}

func (app *App) globalProjectKubernetesError(w http.ResponseWriter, r *http.Request, code, message string, err error) {
	if apierrors.IsUnauthorized(err) {
		app.globalProjectError(w, r, http.StatusUnauthorized, "401", "authentication required", nil)
		return
	}
	if apierrors.IsForbidden(err) {
		app.globalProjectError(w, r, http.StatusForbidden, code, message, err)
		return
	}
	if apierrors.IsConflict(err) {
		app.globalProjectError(w, r, http.StatusConflict, "STALE_SELECTION", "selection changed; reload before saving", nil)
		return
	}
	app.globalProjectError(w, r, http.StatusServiceUnavailable, "SERVICE_UNAVAILABLE", "global project service is unavailable", err)
}

func (app *App) globalProjectError(w http.ResponseWriter, r *http.Request, status int, code, message string, detail error) {
	if detail != nil && app.logger != nil {
		app.logger.Error("global project request failed", slog.String("code", code), slog.String("method", r.Method), slog.String("path", r.URL.Path), slog.Any("error", detail))
	}
	app.errorResponse(w, r, &HTTPError{StatusCode: status, Error: ErrorPayload{Code: code, Message: message}})
}

func globalProjectNamespace() (string, error) {
	namespace := strings.TrimSpace(os.Getenv(kubernetes.PodNamespaceEnvVar))
	if namespace == "" || len(validation.IsDNS1123Label(namespace)) != 0 {
		return "", fmt.Errorf("%s is missing or invalid", kubernetes.PodNamespaceEnvVar)
	}
	return namespace, nil
}

func globalProjectCandidateFrom(project *unstructured.Unstructured, dashboardNamespace string) (GlobalProjectCandidate, bool) {
	if project == nil || !isGlobalProjectNameEligible(project.GetName(), dashboardNamespace) {
		return GlobalProjectCandidate{}, false
	}
	phase, found, err := unstructured.NestedString(project.Object, "status", "phase")
	if err != nil || !found || phase != "Active" {
		return GlobalProjectCandidate{}, false
	}
	candidate := GlobalProjectCandidate{Namespace: project.GetName(), Phase: phase}
	annotations := project.GetAnnotations()
	if displayName := strings.TrimSpace(annotations["openshift.io/display-name"]); displayName != "" {
		candidate.DisplayName = &displayName
	}
	if description := strings.TrimSpace(annotations["openshift.io/description"]); description != "" {
		candidate.Description = &description
	}
	return candidate, true
}

func isGlobalProjectNameEligible(name, dashboardNamespace string) bool {
	if len(validation.IsDNS1123Label(name)) != 0 || name == "default" || name == "system" ||
		strings.HasPrefix(name, "openshift") || strings.HasPrefix(name, "kube") || name == dashboardNamespace {
		return false
	}
	return true
}

func validateCallerProject(ctx context.Context, client kubernetes.KubernetesClientInterface, name, dashboardNamespace string) (*unstructured.Unstructured, bool, error) {
	if !isGlobalProjectNameEligible(name, dashboardNamespace) {
		return nil, false, nil
	}
	projects, err := client.ListProjects(ctx)
	if err != nil {
		return nil, false, err
	}
	for _, project := range projects {
		if project != nil && project.GetName() == name {
			_, eligible := globalProjectCandidateFrom(project, dashboardNamespace)
			return project, eligible, nil
		}
	}
	return nil, false, nil
}

func decodeGlobalProjectSelection(raw string) (*globalProjectSelectionDocument, error) {
	var document globalProjectSelectionDocument
	decoder := json.NewDecoder(bytes.NewBufferString(raw))
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&document); err != nil {
		return nil, err
	}
	if err := decoder.Decode(&struct{}{}); !errors.Is(err, io.EOF) {
		return nil, errors.New("selection contains multiple JSON values")
	}
	if document.SchemaVersion == nil || *document.SchemaVersion != 1 || document.Projects == nil || len(*document.Projects) > 1 {
		return nil, errors.New("selection schema is unsupported")
	}
	for _, project := range *document.Projects {
		if project.Namespace == "" {
			return nil, errors.New("selection project namespace is required")
		}
	}
	return &document, nil
}

func recoverGlobalProjectSelection(raw string) []GlobalProjectSelection {
	var partial struct {
		Projects []map[string]any `json:"projects"`
	}
	if err := json.Unmarshal([]byte(raw), &partial); err != nil {
		return []GlobalProjectSelection{}
	}
	projects := make([]GlobalProjectSelection, 0, len(partial.Projects))
	for _, project := range partial.Projects {
		if name, ok := project["namespace"].(string); ok {
			projects = append(projects, GlobalProjectSelection{Namespace: name})
		}
	}
	return projects
}

func intPointer(value int) *int { return &value }
