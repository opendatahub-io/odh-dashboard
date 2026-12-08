package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	k8s "github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/models"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"sigs.k8s.io/yaml"
)

// operatorTemplatePartOfLabel is the label key/value marking ConfigMaps managed
// by the trustyai-service-operator.
const operatorTemplatePartOfLabel = "platform.opendatahub.io/part-of"
const operatorTemplatePartOfValue = "trustyai-module-operator"

// Annotations set by the trustyai-service-operator on guardrail template
// ConfigMaps describing their purpose and behavior.
const (
	descriptionAnnotation = "guardrail-description"
	actionsAnnotation     = "guardrail-actions"
	locationsAnnotation   = "guardrail-locations"
	tagsAnnotation        = "guardrail-tags"
)

// GuardrailsRepository implements the guardrails endpoints. The optional
// local overrides redirect guardrail service connections for local
// development (see GuardrailsLocalConfig).
type GuardrailsRepository struct {
	local *GuardrailsLocalConfig
}

func NewGuardrailsRepository(local *GuardrailsLocalConfig) *GuardrailsRepository {
	return &GuardrailsRepository{local: local}
}

// GetTemplates lists the platform catalog: guardrail configuration
// templates shipped by the trustyai-service-operator in the shared
// namespace. The catalog is read-only; user-authored configurations are
// managed through the configurations API.
func (r *GuardrailsRepository) GetTemplates(
	internalClient k8s.KubernetesClientInterface,
	ctx context.Context,
	templateNamespace string,
) ([]models.GuardrailTemplate, error) {
	// The read runs with the BFF's credentials; an empty namespace would
	// list ConfigMaps across every namespace in the cluster. Startup
	// validates this, but the privileged read fails closed regardless.
	if strings.TrimSpace(templateNamespace) == "" {
		return nil, fmt.Errorf("guardrails template namespace must not be empty")
	}
	platformConfigMaps, err := internalClient.ListConfigMapsByLabel(ctx, templateNamespace, constants.GuardrailsTemplateLabel)
	if err != nil {
		return nil, fmt.Errorf("error fetching platform guardrail templates: %w", err)
	}

	templates := make([]models.GuardrailTemplate, 0, len(platformConfigMaps))
	for i := range platformConfigMaps {
		template := newTemplateModel(&platformConfigMaps[i])
		template.Source = "platform"
		templates = append(templates, template)
	}

	sort.Slice(templates, func(i, j int) bool {
		return templates[i].Name < templates[j].Name
	})
	return templates, nil
}

// GetConfigurations lists every guardrail configuration in the user's
// namespace: any ConfigMap with the guardrails label, whether authored as
// YAML, copied from a catalog template, or left behind by a detached
// server. Each configuration records which servers reference it.
func (r *GuardrailsRepository) GetConfigurations(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace string,
) ([]models.GuardrailConfiguration, error) {
	configMaps, err := client.ListConfigMapsByLabel(ctx, namespace, constants.GuardrailsConfigurationLabel)
	if err != nil {
		if apierrors.IsForbidden(err) || apierrors.IsNotFound(err) {
			return []models.GuardrailConfiguration{}, nil
		}
		return nil, fmt.Errorf("error fetching guardrail configurations in namespace %s: %w", namespace, err)
	}

	// Map each ConfigMap name to the servers whose nemoConfigs reference
	// it. A user who can read ConfigMaps but not list NemoGuardrails still
	// gets their configurations — the attachment column is reported as
	// unavailable instead of failing the whole response.
	serverRefs, attachmentsUnavailable, err := r.configMapServerReferencesBestEffort(client, ctx, identity, namespace)
	if err != nil {
		return nil, err
	}

	configurations := make([]models.GuardrailConfiguration, 0, len(configMaps))
	for i := range configMaps {
		configMap := &configMaps[i]
		config := newConfigurationModel(configMap)
		config.AttachedServers = serverRefs[configMap.Name]
		config.AttachmentsUnavailable = attachmentsUnavailable
		configurations = append(configurations, config)
	}

	sort.Slice(configurations, func(i, j int) bool {
		return configurations[i].Name < configurations[j].Name
	})
	return configurations, nil
}

// GetConfiguration returns a single configuration with its file contents.
func (r *GuardrailsRepository) GetConfiguration(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace, name string,
) (*models.GuardrailConfigurationDetail, error) {
	configMap, err := client.GetConfigMap(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrail configuration %s: %w", name, err)
	}
	// The list only includes labeled ConfigMaps; the by-name detail read
	// applies the same filter, so an arbitrary ConfigMap cannot be
	// fetched through the configuration detail endpoint. Report NotFound
	// rather than Forbidden so the response does not confirm it exists.
	if configMap.Labels["opendatahub.io/guardrails-configuration"] != "true" {
		return nil, apierrors.NewNotFound(
			schema.GroupResource{Group: "", Resource: "configmaps"}, name)
	}

	// Same best-effort attachment lookup as the list endpoint: an
	// unreadable server list must not hide a readable configuration.
	serverRefs, attachmentsUnavailable, err := r.configMapServerReferencesBestEffort(client, ctx, identity, namespace)
	if err != nil {
		return nil, err
	}
	config := newConfigurationModel(configMap)
	config.AttachedServers = serverRefs[configMap.Name]
	config.AttachmentsUnavailable = attachmentsUnavailable

	detail := &models.GuardrailConfigurationDetail{
		GuardrailConfiguration: config,
		Files:                  make([]models.GuardrailConfigFile, 0, len(configMap.Data)),
	}
	for _, key := range sortedKeys(configMap.Data) {
		detail.Files = append(detail.Files, models.GuardrailConfigFile{
			Key:     key,
			Content: configMap.Data[key],
		})
	}
	return detail, nil
}

// configMapServerReferences builds a map from ConfigMap name to the names
// of guardrails servers whose nemoConfigs entries reference it.
// configMapServerReferences maps each ConfigMap name to the servers whose
// nemoConfigs reference it. The list error is propagated so callers fail
// closed — an unreadable server list must never look like "no references"
// (the delete guard depends on it).
func (r *GuardrailsRepository) configMapServerReferences(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
) (map[string][]string, error) {
	refs := map[string][]string{}
	servers, err := client.ListNemoGuardrails(ctx, namespace)
	if err != nil {
		return nil, fmt.Errorf("error listing guardrails servers in namespace %s: %w", namespace, err)
	}
	for i := range servers {
		serverName := servers[i].GetName()
		for _, entry := range nestedNemoConfigs(&servers[i]) {
			for _, configMapName := range entry.ConfigMaps {
				refs[configMapName] = append(refs[configMapName], serverName)
			}
		}
	}
	return refs, nil
}

// configMapServerReferencesBestEffort is the read-path variant of
// configMapServerReferences: a user who can read ConfigMaps but cannot
// list NemoGuardrails still gets their configurations, with attachment
// information reported as unavailable rather than failing the whole
// response. The list permission is pre-checked with a SelfSubjectAccessReview
// so the enrichment is skipped before any server data is read; a Forbidden
// from the list itself is still degraded the same way as defense in depth.
// Any other error still propagates.
func (r *GuardrailsRepository) configMapServerReferencesBestEffort(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace string,
) (map[string][]string, bool, error) {
	allowed, err := client.CanListNemoGuardrails(ctx, identity, namespace)
	if err != nil || !allowed {
		// A failed review cannot distinguish denied from broken — treat
		// the attachment data as unavailable rather than leaking server
		// names or failing the whole response.
		return map[string][]string{}, true, nil
	}
	refs, err := r.configMapServerReferences(client, ctx, namespace)
	if err == nil {
		return refs, false, nil
	}
	if apierrors.IsForbidden(err) || apierrors.IsNotFound(err) {
		return map[string][]string{}, true, nil
	}
	return nil, false, err
}

// newConfigurationModel builds a configuration model from a ConfigMap.
func newConfigurationModel(configMap *corev1.ConfigMap) models.GuardrailConfiguration {
	config := models.GuardrailConfiguration{
		Name:      configMap.Name,
		Namespace: configMap.Namespace,
		Keys:      sortedKeys(configMap.Data),
		CreatedAt: configMap.CreationTimestamp.UTC().Format(time.RFC3339),
		// Zero-value slices so both fields serialize as arrays, not
		// null, for ConfigMaps without a config.yaml.
		Summary: models.GuardrailConfigSummary{
			Models:    []string{},
			RailFlows: []models.GuardrailRailFlow{},
		},
		Description: strings.TrimSpace(configMap.Annotations[descriptionAnnotation]),
		Actions:     parseAnnotationList(configMap.Annotations[actionsAnnotation]),
		Locations:   parseAnnotationList(configMap.Annotations[locationsAnnotation]),
		Tags:        parseAnnotationList(configMap.Annotations[tagsAnnotation]),
	}
	config.TemplateNamespace, config.TemplateName = parseTemplateSource(
		configMap.Annotations[constants.TemplateSourceAnnotation],
	)
	if configYAML, ok := configMap.Data[constants.GuardrailsConfigYAMLKey]; ok {
		config.Summary = parseConfigSummary(configYAML)
		// Derive actions and locations from rail flows when the
		// annotations are absent.
		actions, locations := deriveGuardrailActionsAndLocations(config.Summary)
		if len(config.Actions) == 0 {
			config.Actions = actions
		}
		if len(config.Locations) == 0 {
			config.Locations = locations
		}
	}
	return config
}

// GetTemplate returns a single guardrail configuration template with its full
// file contents.
func (r *GuardrailsRepository) GetTemplate(client k8s.KubernetesClientInterface, ctx context.Context, templateNamespace, namespace, name string) (*models.GuardrailTemplateDetail, error) {
	configMap, err := client.GetConfigMap(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrail template %s: %w", name, err)
	}

	// The catalog only lists ConfigMaps carrying the guardrails label; the
	// by-name fetch must apply the same filter, or any ConfigMap in the
	// namespace could be read through the template detail endpoint. Report
	// NotFound rather than Forbidden so the response does not confirm that
	// an unlabeled ConfigMap exists.
	if configMap.Labels["nemo-guardrails-config"] != "true" {
		return nil, apierrors.NewNotFound(
			schema.GroupResource{Group: "", Resource: "configmaps"}, name)
	}

	template := newTemplateModel(configMap)
	// Match the list endpoint: the configured catalog namespace is
	// platform-sourced; a user-namespace template read through the detail
	// endpoint is user-sourced.
	if namespace == templateNamespace {
		template.Source = "platform"
	} else {
		template.Source = "user"
	}
	detail := &models.GuardrailTemplateDetail{
		GuardrailTemplate: template,
		Files:             make([]models.GuardrailConfigFile, 0, len(configMap.Data)),
	}
	for _, key := range template.Keys {
		detail.Files = append(detail.Files, models.GuardrailConfigFile{
			Key:     key,
			Content: configMap.Data[key],
		})
	}
	return detail, nil
}

// GatewayManagedError reports a mutation attempt against a server running
// in AI Gateway mode: the operator manages its workloads and configuration
// copies in the AI Gateway infra namespace, so configurations can only be
// changed by deleting and recreating the server.
type GatewayManagedError struct {
	Server string
}

func (e *GatewayManagedError) Error() string {
	return fmt.Sprintf(
		"guardrails server %s runs in AI Gateway mode; its configurations are managed by the AI Gateway — delete and recreate the server to change them",
		e.Server)
}

// ServerConflictError reports that a server update kept conflicting with
// a concurrent writer and ran out of retries.
type ServerConflictError struct {
	Server string
}

func (e *ServerConflictError) Error() string {
	return fmt.Sprintf(
		"guardrails server %s could not be updated after repeated conflicts with a concurrent writer; retry the change",
		e.Server)
}

// ConfigurationInUseError reports a delete attempt against a configuration
// referenced by a guardrails server. Detach it from the server first.
type ConfigurationInUseError struct {
	Name    string
	Servers []string
}

// AttachmentsUnavailableError reports that the requester cannot list
// guardrails servers, so attachment references cannot be verified before
// a destructive operation. The operation fails closed rather than
// proceeding on unverified attachment state.
type AttachmentsUnavailableError struct {
	Namespace string
}

func (e *AttachmentsUnavailableError) Error() string {
	return fmt.Sprintf(
		"cannot verify configuration attachments: user is not allowed to list guardrails servers in namespace %s",
		e.Namespace,
	)
}

func (e *ConfigurationInUseError) Error() string {
	return fmt.Sprintf(
		"guardrail configuration %s is attached to server(s) %s; remove it from the server(s) before deleting",
		e.Name, strings.Join(e.Servers, ", "))
}

func (r *GuardrailsRepository) DeleteConfiguration(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace, name string,
) error {
	configMap, err := client.GetConfigMap(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return err
		}
		return fmt.Errorf("error fetching guardrail configuration %s: %w", name, err)
	}

	// A ConfigMap without the configuration label is not a
	// configuration at all — report NotFound rather than confirming it
	// exists.
	if configMap.Labels["opendatahub.io/guardrails-configuration"] != "true" {
		return apierrors.NewNotFound(
			schema.GroupResource{Group: "", Resource: "configmaps"}, name)
	}

	// Configurations not created by the dashboard are rejected, matching
	// the update path — hand-authored ConfigMaps are visible in the
	// Configurations tab but not managed by it.
	if configMap.Labels[constants.DashboardManagedLabel] != "true" {
		return &NotDashboardManagedError{Name: name}
	}

	// A configuration referenced by a server's nemoConfigs cannot be
	// deleted; detach it first so the server does not break. The list
	// permission is pre-checked so a user who cannot list servers gets an
	// explicit denial instead of an opaque list failure, and the reference
	// lookup itself fails closed — an unreadable server list is an error,
	// not an empty one.
	listAllowed, err := client.CanListNemoGuardrails(ctx, identity, namespace)
	if err != nil {
		return err
	}
	if !listAllowed {
		return &AttachmentsUnavailableError{Namespace: namespace}
	}
	serverRefs, err := r.configMapServerReferences(client, ctx, namespace)
	if err != nil {
		return err
	}
	if servers, attached := serverRefs[name]; attached {
		return &ConfigurationInUseError{Name: name, Servers: servers}
	}

	if err := client.DeleteConfigMap(ctx, namespace, name); err != nil {
		if apierrors.IsNotFound(err) {
			return err
		}
		return err
	}
	return nil
}

// configModelStatus reports, for one configuration ConfigMap fetched a
// single time, whether its rails require the main LLM and whether it
// declares a main model of its own. A failed fetch is an error, not
// "no model needed": the two-check sequence (rails then model) must not
// treat an unreadable config.yaml as confirmation that a model is
// unnecessary.
func configModelStatus(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace, configMapName string,
) (requiresModel bool, hasOwnModel bool, err error) {
	configMap, err := client.GetConfigMap(ctx, namespace, configMapName)
	if err != nil {
		return false, false, fmt.Errorf("error fetching configuration %s: %w", configMapName, err)
	}
	configYAML, ok := configMap.Data[constants.GuardrailsConfigYAMLKey]
	if !ok {
		// No config.yaml at all — nothing to inspect.
		return false, false, nil
	}
	summary := parseConfigSummary(configYAML)
	for _, railFlow := range summary.RailFlows {
		if railFlowRequiresModel(railFlow.Flow) {
			requiresModel = true
			break
		}
	}
	hasOwnModel = mainModelNameFromConfig(configYAML) != ""
	return requiresModel, hasOwnModel, nil
}

// validateDirectServerModels rejects requests that would newly host a
// model-requiring configuration on a direct server with no model: the
// rails call the main LLM, and neither the configuration's own main
// model nor a server-wide model resolves one. Configurations already
// hosted on the server are exempt — they ride its existing wiring.
func (r *GuardrailsRepository) validateDirectServerModels(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	request models.GuardrailServerApplyRequest,
	alreadyHosted map[string]bool,
	serverModelWired bool,
) error {
	modelless := make([]string, 0, len(request.Configurations))
	for _, config := range request.Configurations {
		if alreadyHosted[config.ConfigurationName] {
			continue
		}
		requiresModel, hasOwnModel, err := configModelStatus(client, ctx, namespace, config.ConfigurationName)
		if err != nil {
			return err
		}
		if requiresModel && !hasOwnModel {
			modelless = append(modelless, config.ConfigurationName)
		}
	}
	if len(modelless) > 0 && !serverModelWired {
		return fmt.Errorf(
			"direct server requires a model for configuration(s) %s — set a server-wide model or give the configurations their own",
			strings.Join(modelless, ", "))
	}
	return nil
}

// ApplyServer creates or updates a guardrails server to match the
// requested state in one atomic operation: the nemoConfigs list is set
// to exactly the requested configurations (with the designated
// default), avoiding the per-config update race with the operator.
// The integration mode and server-wide model apply to creation only.
func (r *GuardrailsRepository) ApplyServer(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace, name string,
	request models.GuardrailServerApplyRequest,
	authorizedExisting bool,
) (*models.GuardrailServerDetail, error) {
	if err := ValidateServerName(name); err != nil {
		return nil, err
	}
	if len(request.Configurations) == 0 {
		return nil, fmt.Errorf("at least one configuration is required")
	}
	// At most one default.
	defaultCount := 0
	for _, config := range request.Configurations {
		if config.Default {
			defaultCount++
		}
	}
	if defaultCount > 1 {
		return nil, fmt.Errorf("only one configuration may be the default")
	}

	// Validate the configuration list structurally before making API
	// calls: duplicates and empty names fail fast.
	seen := map[string]bool{}
	for _, config := range request.Configurations {
		if config.ConfigurationName == "" {
			return nil, fmt.Errorf("configuration name is required")
		}
		if seen[config.ConfigurationName] {
			return nil, fmt.Errorf("configuration %s is listed more than once", config.ConfigurationName)
		}
		seen[config.ConfigurationName] = true
	}

	// Validate all configurations exist before touching anything.
	for _, config := range request.Configurations {
		if _, err := client.GetConfigMap(ctx, namespace, config.ConfigurationName); err != nil {
			if apierrors.IsNotFound(err) {
				return nil, fmt.Errorf("configuration %s does not exist in namespace %s", config.ConfigurationName, namespace)
			}
			return nil, fmt.Errorf("error fetching configuration %s: %w", config.ConfigurationName, err)
		}
	}

	// Validate the model wiring up front.
	var wiring *models.GuardrailModelWiring
	if request.Model != nil {
		validated, err := ValidateModelWiring(request.Model)
		if err != nil {
			return nil, err
		}
		wiring = validated
	}

	// Name-aware get reviews for every requested configuration: in
	// internal authentication mode the reads below would otherwise run
	// under the BFF credential, exposing configuration data to callers
	// denied access to it. In user-token mode the apiserver enforces the
	// reads themselves; the reviews are then a redundant pre-check.
	reviewedConfigurations := map[string]bool{}
	for _, spec := range request.Configurations {
		if spec.ConfigurationName == "" || reviewedConfigurations[spec.ConfigurationName] {
			continue
		}
		reviewedConfigurations[spec.ConfigurationName] = true
		allowed, reviewErr := client.CanGetConfigMap(ctx, identity, namespace, spec.ConfigurationName)
		if reviewErr != nil {
			return nil, reviewErr
		}
		if !allowed {
			return nil, apierrors.NewForbidden(
				schema.GroupResource{Group: "", Resource: "configmaps"},
				spec.ConfigurationName,
				errors.New("user is not allowed to get this configuration"))
		}
	}

	// Fetch the existing CR.
	item, err := client.GetNemoGuardrails(ctx, namespace, name)
	serverExists := err == nil
	if err != nil && !apierrors.IsNotFound(err) {
		return nil, fmt.Errorf("error fetching guardrails server %s: %w", name, err)
	}
	// The handler authorized create or update from the existence state it
	// observed. A mismatch means the server changed in between, so the
	// authorized verb no longer matches the operation this write would
	// perform — a create-only caller must not slip an update through the
	// race, and an update-only caller must not create. Fail with a
	// conflict; the client retries and the handler re-authorizes against
	// the fresh state.
	if serverExists != authorizedExisting {
		return nil, &ServerConflictError{Server: name}
	}

	var updatedCR *unstructured.Unstructured
	if !serverExists {
		// Build the desired nemoConfigs list: a new server starts from
		// scratch, so every entry is built from the request.
		nemoConfigs, err := r.buildApplyNemoConfigs(client, ctx, namespace, nil, request)
		if err != nil {
			return nil, err
		}

		// Validate and default the integration mode.
		integrationMode := request.IntegrationMode
		if integrationMode == "" {
			integrationMode = constants.IntegrationModeGateway
		}
		if integrationMode != constants.IntegrationModeGateway && integrationMode != constants.IntegrationModeDirect {
			return nil, fmt.Errorf("invalid integration mode %q: must be %q or %q",
				integrationMode, constants.IntegrationModeGateway, constants.IntegrationModeDirect)
		}

		// Direct servers forward messages to a model: creating one
		// without a server-wide model fails at request time for any
		// configuration whose rails call the main LLM and carries no
		// model of its own. Enforced here too, so API consumers get the
		// same guardrail the editor enforces.
		if integrationMode == constants.IntegrationModeDirect {
			if err := r.validateDirectServerModels(client, ctx, namespace, request, nil, wiring != nil); err != nil {
				return nil, err
			}
		}

		spec := map[string]interface{}{
			"replicas":    int64(1),
			"exposeRoute": true,
			"nemoConfigs": nemoConfigs,
		}
		if integrationMode == constants.IntegrationModeGateway {
			spec["aiGatewayMode"] = true
		}
		annotations := map[string]interface{}{
			constants.EnableAuthAnnotation:      "true",
			constants.IntegrationModeAnnotation: integrationMode,
		}
		if wiring != nil {
			spec["env"] = []interface{}{
				map[string]interface{}{
					"name":  constants.MainModelBaseURLEnv,
					"value": wiring.Endpoint,
				},
				map[string]interface{}{
					"name":  constants.MainModelEngineEnv,
					"value": constants.MainModelEngineDefault,
				},
			}
			// Retain the selected model's name: the test endpoint
			// resolves it without the guardrail service's model
			// discovery, which can report nothing even for a wired
			// server.
			if wiring.Name != "" {
				annotations[constants.MainModelNameAnnotation] = wiring.Name
			}
		}

		cr := &unstructured.Unstructured{
			Object: map[string]interface{}{
				"apiVersion": fmt.Sprintf("%s/%s", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsAPIVersion),
				"kind":       "NemoGuardrails",
				"metadata": map[string]interface{}{
					"name":        name,
					"labels":      map[string]interface{}{constants.DashboardManagedLabel: "true"},
					"annotations": annotations,
				},
				"spec": spec,
			},
		}
		updatedCR, err = client.CreateNemoGuardrails(ctx, namespace, cr)
		if err != nil {
			return nil, err
		}
	} else {
		// Update: replace the nemoConfigs list in one operation. Retry
		// on conflict — the operator may be reconciling concurrently.
		// Every attempt rebuilds the desired list from the freshly read
		// CR and re-checks the gateway lock, so a concurrent writer's
		// changes to retained entries are never overwritten with values
		// from a stale snapshot.
		for attempt := 0; attempt < 3; attempt++ {
			// Gateway-managed servers cannot be edited — re-checked on
			// every attempt against the current snapshot.
			if nestedBool(item, "spec", "aiGatewayMode") {
				return nil, &GatewayManagedError{Server: name}
			}

			attemptEntries, _, _ := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")

			// Direct servers: configurations newly hosted by this request
			// must resolve a model — their own or the server's
			// MAIN_MODEL_BASE_URL — checked against the fresh state so a
			// concurrent addition is not falsely accused.
			if item.GetAnnotations()[constants.IntegrationModeAnnotation] == constants.IntegrationModeDirect {
				currentlyHosted := map[string]bool{}
				for _, e := range attemptEntries {
					if raw, ok := e.(map[string]interface{}); ok {
						if configMaps, ok := raw["configMaps"].([]interface{}); ok {
							for _, cm := range configMaps {
								if cmName, ok := cm.(string); ok {
									currentlyHosted[cmName] = true
								}
							}
						}
					}
				}
				if err := r.validateDirectServerModels(client, ctx, namespace, request, currentlyHosted, hasMainModelBaseURL(item)); err != nil {
					return nil, err
				}
			}
			var attemptConfigs []interface{}
			if request.AttachOnly {
				// Add-only: merge into whatever the server currently
				// hosts — rebuilt from the freshly read CR on every
				// retry, so configurations added after the request was
				// built are preserved, never dropped as deselected.
				attemptConfigs = buildAttachOnlyNemoConfigs(attemptEntries, request)
			} else {
				attemptConfigs, err = r.buildApplyNemoConfigs(client, ctx, namespace, attemptEntries, request)
				if err != nil {
					return nil, err
				}
			}
			if err := unstructured.SetNestedSlice(item.Object, attemptConfigs, "spec", "nemoConfigs"); err != nil {
				return nil, fmt.Errorf("error setting configurations on server %s: %w", name, err)
			}
			updatedCR, err = client.UpdateNemoGuardrails(ctx, namespace, item)
			if err == nil {
				break
			}
			if !apierrors.IsConflict(err) {
				return nil, err
			}
			// Conflict: re-fetch and retry against the fresh resource.
			item, err = client.GetNemoGuardrails(ctx, namespace, name)
			if err != nil {
				return nil, fmt.Errorf("error re-fetching guardrails server %s: %w", name, err)
			}
		}
		if updatedCR == nil {
			return nil, &ServerConflictError{Server: name}
		}
	}

	referenced := map[string]bool{}
	for _, configMapName := range referencedConfigMapNames(updatedCR) {
		referenced[configMapName] = true
	}
	configSources, configSourcesUnavailable := r.resolveConfigSources(client, ctx, identity, namespace, referenced)

	detail := &models.GuardrailServerDetail{
		GuardrailServer: newServerModel(updatedCR, configSources, configSourcesUnavailable),
		ExposeRoute:     nestedBool(updatedCR, "spec", "exposeRoute"),
		EnvVarNames:     nestedEnvVarNames(updatedCR),
	}
	return detail, nil
}

// buildApplyNemoConfigs builds the desired nemoConfigs list for an apply
// request against the given current entries snapshot. Entries are matched
// ONLY by the ConfigMaps they reference — an entry whose name happens to
// equal a requested configuration name but references different ConfigMaps
// must not be silently substituted for the requested configuration. Each
// matched entry is carried over in place (at most once, even when the
// request selects several ConfigMaps the same entry references) to
// preserve its ID and any fields hand-authored CRs carry; new entries are
// built from scratch. Unmanageable entries — referencing at least one
// ConfigMap that exists but is not in the dashboard's configurations
// catalog — are preserved with their default flag cleared (the request
// always designates exactly one default among its own entries), since the
// user cannot see or edit them and dropping them would silently remove
// working guardrails. This includes mixed entries that reference both
// labeled and unlabeled ConfigMaps: the uncatalogued source cannot be
// dropped, so the whole entry is kept. Entries whose ConfigMaps all exist
// and are all labeled, but are absent from the request, were intentionally
// deselected by the user; entries whose ConfigMaps are all gone are stale.
// A ConfigMap lookup that fails with anything other than NotFound is an
// error: treating it as missing could silently drop a live entry.
func (r *GuardrailsRepository) buildApplyNemoConfigs(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	rawEntries []interface{},
	request models.GuardrailServerApplyRequest,
) ([]interface{}, error) {
	defaultCount := 0
	for _, config := range request.Configurations {
		if config.Default {
			defaultCount++
		}
	}

	// Index entries by the ConfigMaps they reference — all of them: a
	// ConfigMap referenced by several entries is ambiguous, and the
	// request cannot say which entry the selection means.
	entriesByConfigMap := map[string][]int{}
	for i, e := range rawEntries {
		raw, ok := e.(map[string]interface{})
		if !ok {
			continue
		}
		if configMaps, ok := raw["configMaps"].([]interface{}); ok {
			for _, cm := range configMaps {
				if cmName, ok := cm.(string); ok {
					entriesByConfigMap[cmName] = append(entriesByConfigMap[cmName], i)
				}
			}
		}
	}

	// Entries matched by the request — any entry referencing a requested
	// configuration's ConfigMap is retained through that selection. A
	// ConfigMap referenced by more than one entry is rejected: silently
	// picking one (or dropping the others as deselected) would change
	// which guardrails the server hosts.
	matchedEntryIdx := map[int]bool{}
	for _, config := range request.Configurations {
		candidates, ok := entriesByConfigMap[config.ConfigurationName]
		if !ok {
			continue
		}
		if len(candidates) > 1 {
			entryNames := make([]string, 0, len(candidates))
			for _, idx := range candidates {
				if raw, ok := rawEntries[idx].(map[string]interface{}); ok {
					if nameVal, ok := raw["name"].(string); ok {
						entryNames = append(entryNames, nameVal)
					}
				}
			}
			return nil, fmt.Errorf(
				"configuration %s is referenced by several server entries (%s); the dashboard cannot determine which entry to keep — remove the duplicate references from the server first",
				config.ConfigurationName, strings.Join(entryNames, ", "))
		}
		matchedEntryIdx[candidates[0]] = true
	}

	// Preservation pass first: unmatched entries hosting at least one
	// ConfigMap that exists outside the configurations catalog cannot be
	// dropped. Inspect every reference — mixed labeled/unlabeled entries
	// are preserved whole, since their uncatalogued source cannot be
	// dropped. Entries whose ConfigMaps all exist and are all labeled were
	// intentionally deselected; entries whose ConfigMaps are all gone are
	// stale. A ConfigMap lookup failing with anything other than NotFound
	// is an error: treating it as missing could silently drop a live
	// entry.
	preservedEntries := make([]interface{}, 0)
	for i, e := range rawEntries {
		if matchedEntryIdx[i] {
			continue
		}
		raw, ok := e.(map[string]interface{})
		if !ok {
			continue
		}
		configMaps, ok := raw["configMaps"].([]interface{})
		if !ok || len(configMaps) == 0 {
			continue
		}
		allMissing := true
		anyUnlabeled := false
		for _, cm := range configMaps {
			cmName, ok := cm.(string)
			if !ok {
				continue
			}
			cmObj, err := client.GetConfigMap(ctx, namespace, cmName)
			if err != nil {
				if apierrors.IsNotFound(err) {
					continue
				}
				// Forbidden or transient failures must not look like a
				// missing ConfigMap — the entry could be silently
				// dropped. Fail closed instead.
				return nil, fmt.Errorf("error checking configuration reference %s on server entries: %w", cmName, err)
			}
			allMissing = false
			if cmObj.Labels["opendatahub.io/guardrails-configuration"] != "true" {
				anyUnlabeled = true
			}
		}
		if anyUnlabeled && !allMissing {
			// The request designates the default among its own entries;
			// a preserved entry must not keep a second default flag.
			raw["default"] = false
			preservedEntries = append(preservedEntries, raw)
			matchedEntryIdx[i] = true
		}
	}

	// IDs of every retained entry — a new entry must not reuse one
	// (duplicate config_ids make request routing ambiguous on the
	// server). IDs of dropped entries are free again.
	existingIDs := map[string]bool{}
	for i, e := range rawEntries {
		if !matchedEntryIdx[i] {
			continue
		}
		if raw, ok := e.(map[string]interface{}); ok {
			if nameVal, ok := raw["name"].(string); ok {
				existingIDs[nameVal] = true
			}
		}
	}

	nemoConfigs := make([]interface{}, 0, len(request.Configurations)+len(preservedEntries))
	emittedIdx := map[int]bool{}
	for i, config := range request.Configurations {
		isDefault := config.Default || (defaultCount == 0 && i == 0)
		// Ambiguity (several entries referencing this ConfigMap) was
		// already rejected above; at most one candidate remains.
		var entryIdx int
		hasMatch := false
		if candidates, ok := entriesByConfigMap[config.ConfigurationName]; ok && len(candidates) == 1 {
			entryIdx = candidates[0]
			hasMatch = true
		}
		if hasMatch {
			// Preserve the matched entry (its ID, configMaps, and any
			// custom fields); update only the default flag. An entry
			// referencing several ConfigMaps can be selected through
			// any of them — it is emitted once, and the default
			// designation aggregates across those selections: a later
			// selection without the default flag must not clear one
			// set by an earlier selection of the same entry.
			raw := rawEntries[entryIdx].(map[string]interface{})
			if !emittedIdx[entryIdx] {
				raw["default"] = isDefault
				nemoConfigs = append(nemoConfigs, raw)
				emittedIdx[entryIdx] = true
			} else if isDefault {
				raw["default"] = true
			}
		} else {
			// A retained entry may already use the requested
			// configuration's name as its ID (a legacy entry named
			// config-a referencing config-b): allocate a distinct ID so
			// both configurations remain separately addressable.
			entryID := config.ConfigurationName
			for suffix := 2; existingIDs[entryID]; suffix++ {
				entryID = fmt.Sprintf("%s-%d", config.ConfigurationName, suffix)
			}
			existingIDs[entryID] = true
			nemoConfigs = append(nemoConfigs, map[string]interface{}{
				"name":       entryID,
				"configMaps": []interface{}{config.ConfigurationName},
				"default":    isDefault,
			})
		}
	}
	return append(nemoConfigs, preservedEntries...), nil
}

// buildAttachOnlyNemoConfigs merges the requested configurations into the
// server's current hosted set: every existing entry is preserved exactly
// as-is (its ID, ConfigMap references, default flag, and any custom
// fields), and each requested configuration not already hosted is
// appended with a collision-free entry ID. Already-hosted requests are
// no-ops, making the operation idempotent. The default designation is
// never changed — when no entry carries the flag the NeMo server uses
// the first entry, per the CRD.
func buildAttachOnlyNemoConfigs(
	rawEntries []interface{},
	request models.GuardrailServerApplyRequest,
) []interface{} {
	hostedConfigMaps := map[string]bool{}
	existingIDs := map[string]bool{}
	nemoConfigs := make([]interface{}, 0, len(rawEntries)+len(request.Configurations))
	for _, e := range rawEntries {
		nemoConfigs = append(nemoConfigs, e)
		raw, ok := e.(map[string]interface{})
		if !ok {
			continue
		}
		if nameVal, ok := raw["name"].(string); ok {
			existingIDs[nameVal] = true
		}
		if configMaps, ok := raw["configMaps"].([]interface{}); ok {
			for _, cm := range configMaps {
				if cmName, ok := cm.(string); ok {
					hostedConfigMaps[cmName] = true
				}
			}
		}
	}
	for _, config := range request.Configurations {
		if hostedConfigMaps[config.ConfigurationName] {
			// Already hosted — the merge is idempotent.
			continue
		}
		entryID := config.ConfigurationName
		for suffix := 2; existingIDs[entryID]; suffix++ {
			entryID = fmt.Sprintf("%s-%d", config.ConfigurationName, suffix)
		}
		existingIDs[entryID] = true
		hostedConfigMaps[config.ConfigurationName] = true
		nemoConfigs = append(nemoConfigs, map[string]interface{}{
			"name":       entryID,
			"configMaps": []interface{}{config.ConfigurationName},
		})
	}
	return nemoConfigs
}

// DeleteServer deletes a NemoGuardrails deployment. Its configuration
// ConfigMaps are kept as detached configurations the user manages from the
// configurations tab.
func (r *GuardrailsRepository) DeleteServer(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace, name string,
) error {
	_, err := client.GetNemoGuardrails(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return err
		}
		return fmt.Errorf("error fetching guardrails server %s: %w", name, err)
	}

	if err := client.DeleteNemoGuardrails(ctx, namespace, name, "", ""); err != nil {
		if apierrors.IsNotFound(err) {
			return err
		}
		return err
	}

	// The server CR is deleted; its configuration ConfigMaps remain as
	// detached configurations the user manages from the configurations tab.
	return nil
}

// resolveTemplateClient returns the client and namespace to read the
// referenced template from: user templates live in their own namespace and are
// read with the requesting user's client; platform templates are read with the
// service account client.
func resolveTemplateClient(
	client k8s.KubernetesClientInterface,
	internalClient k8s.KubernetesClientInterface,
	platformNamespace string,
	templateNamespace string,
) (k8s.KubernetesClientInterface, string) {
	if templateNamespace != "" && templateNamespace != platformNamespace {
		return client, templateNamespace
	}
	return internalClient, platformNamespace
}

// GetServers lists the guardrails servers (NemoGuardrails resources) in the
// namespace, with their configurations resolved from the ConfigMaps the
// nemoConfigs entries reference.
func (r *GuardrailsRepository) GetServers(client k8s.KubernetesClientInterface, ctx context.Context, identity *k8s.RequestIdentity, namespace string) ([]models.GuardrailServer, error) {
	items, err := client.ListNemoGuardrails(ctx, namespace)
	if err != nil {
		return nil, fmt.Errorf("error fetching guardrails servers: %w", err)
	}

	// Collect all referenced ConfigMap names, then resolve each once.
	referenced := map[string]bool{}
	for i := range items {
		for _, name := range referencedConfigMapNames(&items[i]) {
			referenced[name] = true
		}
	}
	configSources, configSourcesUnavailable := r.resolveConfigSources(client, ctx, identity, namespace, referenced)

	servers := make([]models.GuardrailServer, 0, len(items))
	for i := range items {
		// Skip CRs being deleted: the finalizer keeps them in the list
		// briefly after the delete returns, and they must not appear
		// (a refresh right after a delete would otherwise still show
		// the deleted server).
		if items[i].GetDeletionTimestamp() != nil {
			continue
		}
		servers = append(servers, newServerModel(&items[i], configSources, configSourcesUnavailable))
	}

	sort.Slice(servers, func(i, j int) bool {
		return servers[i].Name < servers[j].Name
	})
	return servers, nil
}

// GetServer returns a single guardrails server with its full specification.
func (r *GuardrailsRepository) GetServer(client k8s.KubernetesClientInterface, ctx context.Context, identity *k8s.RequestIdentity, namespace, name string) (*models.GuardrailServerDetail, error) {
	item, err := client.GetNemoGuardrails(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrails server %s: %w", name, err)
	}

	referenced := map[string]bool{}
	for _, configMapName := range referencedConfigMapNames(item) {
		referenced[configMapName] = true
	}
	configSources, configSourcesUnavailable := r.resolveConfigSources(client, ctx, identity, namespace, referenced)

	detail := &models.GuardrailServerDetail{
		GuardrailServer: newServerModel(item, configSources, configSourcesUnavailable),
		ExposeRoute:     nestedBool(item, "spec", "exposeRoute"),
		EnvVarNames:     nestedEnvVarNames(item),
	}
	return detail, nil
}

// dns1123NamePattern matches DNS-1123 lowercase names up to 63 characters.
var dns1123NamePattern = regexp.MustCompile(`^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$`)

// validateDNS1123 checks that a name is a valid DNS-1123 lowercase name
// (lowercase alphanumeric with hyphens, start and end with alphanumeric,
// at most 63 characters). The what label names the value in the error.
func validateDNS1123(value, what string) error {
	if !dns1123NamePattern.MatchString(value) {
		return fmt.Errorf("invalid %s %q: must be lowercase alphanumeric with hyphens, start and end with alphanumeric, and be at most 63 characters", what, value)
	}
	return nil
}

// ValidateServerName checks that the server name is a valid DNS-1123
// lowercase name suitable for the CR.
func ValidateServerName(name string) error {
	return validateDNS1123(name, "server name")
}

// ValidateConfigID checks that the configuration id is a valid DNS-1123
// lowercase name: it is the nemoConfigs entry name and mount directory.
func ValidateConfigID(name string) error {
	return validateDNS1123(name, "configuration id")
}

// ValidateTemplateName checks that the template name is a valid DNS-1123
// lowercase name suitable for the ConfigMap.
func ValidateTemplateName(name string) error {
	return validateDNS1123(name, "template name")
}

// maxTemplateConfigSize bounds the config.yaml accepted for user templates
// (ConfigMap values are limited to 1 MiB by the API server).
const maxTemplateConfigSize = 512 * 1024

// NotDashboardManagedError reports an update attempt against a template
// ConfigMap the dashboard does not own.
type NotDashboardManagedError struct {
	Name string
}

func (e *NotDashboardManagedError) Error() string {
	return fmt.Sprintf("template %s was not created by the dashboard and cannot be edited here", e.Name)
}

// validateTemplateConfigYAML checks that the config.yaml parses as a YAML
// mapping and is within the size bound.
func validateTemplateConfigYAML(configYAML string) error {
	if strings.TrimSpace(configYAML) == "" {
		return fmt.Errorf("configYAML is required")
	}
	if len(configYAML) > maxTemplateConfigSize {
		return fmt.Errorf("configYAML must be at most %d bytes", maxTemplateConfigSize)
	}
	var parsed map[string]interface{}
	if err := yaml.Unmarshal([]byte(configYAML), &parsed); err != nil {
		return fmt.Errorf("configYAML is not valid YAML: %w", err)
	}
	if parsed == nil {
		return fmt.Errorf("configYAML must be a YAML mapping")
	}
	return nil
}

// selfCheckPromptTasks maps the self-check rail flows to the prompt task
// each requires: the server rejects a config at load time when a self-check
// flow has no matching prompt template.
var selfCheckPromptTasks = map[string]string{
	"self check input":         "self_check_input",
	"self check output":        "self_check_output",
	"self check facts":         "self_check_facts",
	"self check hallucination": "self_check_hallucination",
}

// railFlowName strips the trailing flow parameters from a rail flow entry:
// `hf classifier check input $classifier="prompt-injection"` names the flow
// `hf classifier check input`.
func railFlowName(flow string) string {
	return strings.TrimSpace(strings.SplitN(flow, " $", 2)[0])
}

// cloneConfigMapData deep-copies a ConfigMap's string data.
func cloneConfigMapData(data map[string]string) map[string]string {
	if data == nil {
		return nil
	}
	out := make(map[string]string, len(data))
	for key, value := range data {
		out[key] = value
	}
	return out
}

// cloneBinaryData deep-copies a ConfigMap's binary data.
func cloneBinaryData(data map[string][]byte) map[string][]byte {
	if data == nil {
		return nil
	}
	out := make(map[string][]byte, len(data))
	for key, value := range data {
		copied := make([]byte, len(value))
		copy(copied, value)
		out[key] = copied
	}
	return out
}

// promptTasksFromFiles collects prompt task names declared in any YAML
// file of a configuration's file set: prompts can live in config.yaml or
// a separate prompts.yml, and the server satisfies a self-check flow's
// requirement from the complete directory — validating config.yaml alone
// would reject valid cloned configurations whose prompts ride along in
// the other files.
func promptTasksFromFiles(files map[string]string) map[string]bool {
	tasks := map[string]bool{}
	for key, content := range files {
		// The config.yaml in the set is the file being REPLACED — its
		// prompts are about to disappear and must not satisfy the
		// requirement. Only the other files (a prompts.yml among them)
		// ride along.
		if key == constants.GuardrailsConfigYAMLKey {
			continue
		}
		if !strings.HasSuffix(key, ".yaml") && !strings.HasSuffix(key, ".yml") {
			continue
		}
		var parsed map[string]interface{}
		if err := yaml.Unmarshal([]byte(content), &parsed); err != nil {
			continue
		}
		collectPromptTasks(parsed, tasks)
	}
	return tasks
}

func collectPromptTasks(parsed map[string]interface{}, tasks map[string]bool) {
	prompts, ok := parsed["prompts"].([]interface{})
	if !ok {
		return
	}
	for _, promptRaw := range prompts {
		prompt, ok := promptRaw.(map[string]interface{})
		if !ok {
			continue
		}
		if task := strings.TrimSpace(stringValue(prompt["task"])); task != "" {
			tasks[task] = true
		}
	}
}

// validateTemplateRails checks a config.yaml's rail flow names, rails.config
// keys and self-check prompt requirements against the server's known
// vocabulary, so mistakes surface at save time with a precise message
// instead of as a generic guardrail load failure at deploy or test time.
// The server ignores unknown rails.config keys (a typo silently disables a
// rail's configuration) and rejects unknown flows and missing self-check
// prompts at config load. siblingPromptTasks carries prompt tasks declared
// in the configuration's OTHER files (for example a retained prompts.yml),
// which the server counts toward the requirement.
func validateTemplateRails(configYAML string, siblingPromptTasks map[string]bool) error {
	var parsed map[string]interface{}
	if err := yaml.Unmarshal([]byte(configYAML), &parsed); err != nil {
		return nil // malformed YAML is reported by validateTemplateConfigYAML
	}
	rails, _ := parsed["rails"].(map[string]interface{})
	if len(rails) == 0 {
		return nil
	}

	promptTasks := map[string]bool{}
	for task := range siblingPromptTasks {
		promptTasks[task] = true
	}
	collectPromptTasks(parsed, promptTasks)

	for _, position := range []string{"input", "output"} {
		positionRails, _ := rails[position].(map[string]interface{})
		flows, _ := positionRails["flows"].([]interface{})
		for _, flowRaw := range flows {
			flow, ok := flowRaw.(string)
			if !ok || strings.TrimSpace(flow) == "" {
				continue
			}
			name := railFlowName(flow)
			// Flow names are NOT validated against a known list: the
			// server is the authoritative validator and its flow set
			// evolves independently of this dashboard. A hardcoded
			// whitelist would block configurations using flows the
			// server has added since the list was enumerated. The
			// self-check prompt requirement below still catches the
			// common authoring mistake of missing prompt templates.
			if task, requiresPrompt := selfCheckPromptTasks[name]; requiresPrompt && !promptTasks[task] {
				return fmt.Errorf(
					"rail flow %q requires a prompts entry with task %q",
					name, task)
			}
		}
	}

	railsConfig, _ := rails["config"].(map[string]interface{})
	knownConfigKeys := make(map[string]bool, len(constants.KnownRailsConfigKeys))
	for _, key := range constants.KnownRailsConfigKeys {
		knownConfigKeys[key] = true
	}
	for key := range railsConfig {
		if !knownConfigKeys[key] {
			return fmt.Errorf(
				"unknown rails.config key %q; recognized keys are: %s (unknown keys are ignored by the server, so the rail would run without its configuration)",
				key, strings.Join(constants.KnownRailsConfigKeys, ", "))
		}
	}
	return nil
}

// templateAnnotations builds the annotations for a user-created template
// ConfigMap from the upsert request.
func templateAnnotations(description string) map[string]string {
	annotations := map[string]string{}
	if trimmed := strings.TrimSpace(description); trimmed != "" {
		annotations[descriptionAnnotation] = trimmed
	}
	return annotations
}

// CreateConfiguration creates a guardrail configuration (a single
// config.yaml) as a ConfigMap in the user's namespace.
func (r *GuardrailsRepository) CreateConfiguration(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	request models.GuardrailConfigurationUpsertRequest,
) (*models.GuardrailConfiguration, error) {
	if err := ValidateTemplateName(request.Name); err != nil {
		return nil, err
	}
	if err := validateTemplateConfigYAML(request.ConfigYAML); err != nil {
		return nil, err
	}
	if err := validateTemplateRails(request.ConfigYAML, nil); err != nil {
		return nil, err
	}

	configMap := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name: request.Name,
			Labels: map[string]string{
				"opendatahub.io/guardrails-configuration": "true",
				constants.DashboardManagedLabel:           "true",
			},
			Annotations: templateAnnotations(request.Description),
		},
		Data: map[string]string{
			constants.GuardrailsConfigYAMLKey: request.ConfigYAML,
		},
	}
	created, err := client.CreateConfigMap(ctx, request.Namespace, configMap)
	if err != nil {
		return nil, err
	}

	configuration := newConfigurationModel(created)
	return &configuration, nil
}

// UpdateConfiguration updates a dashboard-created configuration's
// config.yaml and description. Configurations not created by the dashboard
// are rejected so operator-managed and hand-written ConfigMaps are never
// modified.
func (r *GuardrailsRepository) UpdateConfiguration(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace, name string,
	request models.GuardrailConfigurationUpsertRequest,
) (*models.GuardrailConfiguration, error) {
	if err := ValidateTemplateName(name); err != nil {
		return nil, err
	}
	// YAML validation only runs when the YAML is being changed; a
	// description-only edit must not re-validate existing content
	// (which may reference flows the dashboard's known list hasn't
	// caught up with).
	if request.ConfigYAML != "" {
		if err := validateTemplateConfigYAML(request.ConfigYAML); err != nil {
			return nil, err
		}
	}

	configMap, err := client.GetConfigMap(ctx, namespace, name)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrail template %s: %w", name, err)
	}
	// A ConfigMap without the configuration label is not a
	// configuration at all — report NotFound rather than confirming it
	// exists.
	if configMap.Labels["opendatahub.io/guardrails-configuration"] != "true" {
		return nil, apierrors.NewNotFound(
			schema.GroupResource{Group: "", Resource: "configmaps"}, name)
	}
	if configMap.Labels[constants.DashboardManagedLabel] != "true" {
		return nil, &NotDashboardManagedError{Name: name}
	}

	if request.ConfigYAML != "" {
		// The update replaces config.yaml; the configuration's other
		// files (a prompts.yml among them) are retained and count toward
		// the self-check prompt requirement.
		siblingTasks := promptTasksFromFiles(configMap.Data)
		if err := validateTemplateRails(request.ConfigYAML, siblingTasks); err != nil {
			return nil, err
		}
	}

	// Preserve any other keys (for example rails.co) the template may carry.
	data := configMap.Data
	if data == nil {
		data = map[string]string{}
	}
	if request.ConfigYAML != "" {
		data[constants.GuardrailsConfigYAMLKey] = request.ConfigYAML
	}
	configMap.Data = data
	// Merge the description into the existing annotations — replacing
	// them wholesale would wipe the template-source origin (and any
	// operator annotations) recorded when the configuration was created.
	annotations := configMap.Annotations
	if annotations == nil {
		annotations = map[string]string{}
	}
	if trimmed := strings.TrimSpace(request.Description); trimmed != "" {
		annotations[descriptionAnnotation] = trimmed
	} else {
		delete(annotations, descriptionAnnotation)
	}
	configMap.Annotations = annotations

	updated, err := client.UpdateConfigMap(ctx, namespace, configMap)
	if err != nil {
		return nil, err
	}

	configuration := newConfigurationModel(updated)
	return &configuration, nil
}

// CreateConfigurationFromTemplate clones a catalog template into the user's
// namespace as a guardrail configuration (step one of the two-step flow).
// The configuration exists independently of any server; attaching it is a
// separate action. The optional Model injects a main model entry into the
// copied config.yaml.
func (r *GuardrailsRepository) CreateConfigurationFromTemplate(
	client k8s.KubernetesClientInterface,
	internalClient k8s.KubernetesClientInterface,
	ctx context.Context,
	templateNamespace string,
	request models.GuardrailConfigurationUpsertRequest,
) (*models.GuardrailConfiguration, error) {
	if err := ValidateTemplateName(request.Name); err != nil {
		return nil, err
	}

	var wiring *models.GuardrailModelWiring
	if request.Model != nil {
		validated, err := ValidateModelWiring(request.Model)
		if err != nil {
			return nil, err
		}
		wiring = validated
	}

	templateClient, templateNamespace := resolveTemplateClient(
		client, internalClient, templateNamespace, request.TemplateNamespace)
	template, err := templateClient.GetConfigMap(ctx, templateNamespace, request.TemplateName)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrail template %s: %w", request.TemplateName, err)
	}

	// Same label gate as the template detail endpoint: the clone copies the
	// ConfigMap's full data into the user's namespace, so an unlabeled
	// ConfigMap must not be clonable through this path. NotFound avoids
	// confirming its existence.
	if template.Labels["nemo-guardrails-config"] != "true" {
		return nil, apierrors.NewNotFound(
			schema.GroupResource{Group: "", Resource: "configmaps"}, request.TemplateName)
	}

	// Clone the template ConfigMap into the user's namespace as a
	// configuration: the whole file set (config.yaml, rails.co,
	// actions.py, ...) is copied — nothing references the original.
	configMapCopy := &corev1.ConfigMap{
		ObjectMeta: metav1.ObjectMeta{
			Name: request.Name,
			Labels: map[string]string{
				"opendatahub.io/guardrails-configuration": "true",
				constants.DashboardManagedLabel:           "true",
			},
			Annotations: map[string]string{
				// Record where the copy came from so the configuration can
				// show its template origin.
				constants.TemplateSourceAnnotation: fmt.Sprintf("%s/%s", templateNamespace, request.TemplateName),
			},
		},
		// Deep-copy the source data (and any binary assets) so the
		// clone's config.yaml replacement never mutates the template.
		Data:       cloneConfigMapData(template.Data),
		BinaryData: cloneBinaryData(template.BinaryData),
	}

	// The provided config.yaml (when the user edited the template's in the
	// configure flow) replaces the template's; the other files ride along.
	// The replacement is validated exactly like a hand-authored one.
	if request.ConfigYAML != "" {
		if _, ok := configMapCopy.Data[constants.GuardrailsConfigYAMLKey]; !ok {
			return nil, fmt.Errorf("template %s has no %s to replace", request.TemplateName, constants.GuardrailsConfigYAMLKey)
		}
		if err := validateTemplateConfigYAML(request.ConfigYAML); err != nil {
			return nil, err
		}
		// The clone retains the template's other files (a prompts.yml
		// among them); their prompt tasks count toward the requirement.
		siblingTasks := promptTasksFromFiles(template.Data)
		if err := validateTemplateRails(request.ConfigYAML, siblingTasks); err != nil {
			return nil, err
		}
		configMapCopy.Data[constants.GuardrailsConfigYAMLKey] = request.ConfigYAML
	}
	if request.Description != "" {
		annotations := configMapCopy.Annotations
		if annotations == nil {
			annotations = map[string]string{}
		}
		annotations[descriptionAnnotation] = strings.TrimSpace(request.Description)
		configMapCopy.Annotations = annotations
	}

	if wiring != nil {
		configYAML, ok := configMapCopy.Data[constants.GuardrailsConfigYAMLKey]
		if !ok {
			return nil, fmt.Errorf("template %s has no %s to wire the model into", request.TemplateName, constants.GuardrailsConfigYAMLKey)
		}
		modified, err := injectMainModel(configYAML, wiring)
		if err != nil {
			return nil, fmt.Errorf("error wiring model into template config: %w", err)
		}
		configMapCopy.Data[constants.GuardrailsConfigYAMLKey] = modified
	}

	created, err := client.CreateConfigMap(ctx, request.Namespace, configMapCopy)
	if err != nil {
		return nil, err
	}

	config := newConfigurationModel(created)
	return &config, nil
}

// AttachConfigurationToServer attaches an existing guardrail configuration
// to a guardrails server by patching the server's nemoConfigs (step two of
// the two-step flow). When the server does not exist yet, it is created
// with this configuration as its first.
func (r *GuardrailsRepository) AttachConfigurationToServer(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace, serverName string,
	request models.GuardrailConfigAttachRequest,
	authorizedExisting bool,
) (*models.GuardrailServer, error) {
	if err := ValidateServerName(serverName); err != nil {
		return nil, err
	}
	if err := ValidateConfigID(request.ConfigID); err != nil {
		return nil, err
	}
	// The model wiring is only used when the attach creates the server;
	// validate it up front so an invalid wiring fails before anything
	// changes.
	var wiring *models.GuardrailModelWiring
	if request.Model != nil {
		validated, err := ValidateModelWiring(request.Model)
		if err != nil {
			return nil, err
		}
		wiring = validated
	}

	// Name-aware get review for the requested configuration: in
	// internal authentication mode the read below would otherwise run
	// under the BFF credential, exposing configuration data to callers
	// denied access to it. In user-token mode the apiserver enforces the
	// read itself; the review is then a redundant pre-check.
	configAllowed, reviewErr := client.CanGetConfigMap(ctx, identity, namespace, request.ConfigurationName)
	if reviewErr != nil {
		return nil, reviewErr
	}
	if !configAllowed {
		return nil, apierrors.NewForbidden(
			schema.GroupResource{Group: "", Resource: "configmaps"},
			request.ConfigurationName,
			errors.New("user is not allowed to get this configuration"))
	}

	// The configuration (ConfigMap) must exist in the namespace.
	configMap, err := client.GetConfigMap(ctx, namespace, request.ConfigurationName)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrail configuration %s: %w", request.ConfigurationName, err)
	}

	// Fetch the server CR up front so a duplicate configuration id fails
	// before anything changes.
	item, err := client.GetNemoGuardrails(ctx, namespace, serverName)
	if err != nil && !apierrors.IsNotFound(err) {
		return nil, fmt.Errorf("error fetching guardrails server %s: %w", serverName, err)
	}
	serverExists := err == nil
	// The handler authorized create or update from the existence state it
	// observed; a mismatch means the server changed in between and the
	// authorized verb no longer matches this write. Fail with a conflict;
	// the client retries and the handler re-authorizes.
	if serverExists != authorizedExisting {
		return nil, &ServerConflictError{Server: serverName}
	}
	if serverExists {
		// Gateway-managed servers cannot gain configurations, matching
		// ApplyServer, RemoveConfigFromServer, and SetDefaultConfig. (A
		// gateway server is created with its complete configuration set
		// through the atomic apply; the sequential attach flow this
		// endpoint once served no longer exists.)
		if nestedBool(item, "spec", "aiGatewayMode") {
			return nil, &GatewayManagedError{Server: serverName}
		}
		for _, entry := range nestedNemoConfigs(item) {
			if entry.Name == request.ConfigID {
				return nil, &ConfigIDExistsError{Server: serverName, ConfigID: request.ConfigID}
			}
		}
		// A ConfigMap already hosted under another entry id cannot be
		// attached under a second id: the atomic editor matches entries
		// by ConfigMap reference and rejects a ConfigMap referenced by
		// several entries as ambiguous, so the alias would create state
		// the editor cannot save.
		for _, entry := range nestedNemoConfigs(item) {
			for _, configMapRef := range entry.ConfigMaps {
				if configMapRef == request.ConfigurationName {
					return nil, &ConfigurationAlreadyHostedError{
						Server:            serverName,
						ConfigurationName: request.ConfigurationName,
						ConfigID:          entry.Name,
					}
				}
			}
		}
		// Direct servers: the configuration being attached must resolve a
		// model — its own, or the server's MAIN_MODEL_BASE_URL — the same
		// requirement the apply path enforces on every mutation.
		// Configurations already hosted (under any entry ID) are exempt:
		// they ride the server's existing wiring.
		if item.GetAnnotations()[constants.IntegrationModeAnnotation] == constants.IntegrationModeDirect {
			currentlyHosted := map[string]bool{}
			for _, entry := range nestedNemoConfigs(item) {
				for _, configMapRef := range entry.ConfigMaps {
					currentlyHosted[configMapRef] = true
				}
			}
			attachRequest := models.GuardrailServerApplyRequest{
				Configurations: []models.GuardrailConfigSpec{
					{ConfigurationName: request.ConfigurationName},
				},
			}
			if err := r.validateDirectServerModels(client, ctx, namespace, attachRequest, currentlyHosted, hasMainModelBaseURL(item)); err != nil {
				return nil, err
			}
		}
	}

	nemoConfigEntry := map[string]interface{}{
		"name":       request.ConfigID,
		"configMaps": []interface{}{configMap.Name},
	}
	// A new server's first configuration is the default one.
	if !serverExists {
		nemoConfigEntry["default"] = true
	}

	// Re-verify the configuration still exists immediately before the
	// server write: a concurrent delete of an unattached configuration
	// lands between the read above and this write, and the write is
	// guarded only by the server's resource version — which the delete
	// does not touch. Re-reading narrows the race to the write itself.
	if _, err := client.GetConfigMap(ctx, namespace, request.ConfigurationName); err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error re-verifying guardrail configuration %s: %w", request.ConfigurationName, err)
	}

	var updatedCR *unstructured.Unstructured
	if !serverExists {
		// Validate and default the integration mode before anything changes.
		integrationMode := request.IntegrationMode
		if integrationMode == "" {
			integrationMode = constants.IntegrationModeGateway
		}
		if integrationMode != constants.IntegrationModeGateway && integrationMode != constants.IntegrationModeDirect {
			return nil, fmt.Errorf("invalid integration mode %q: must be %q or %q",
				integrationMode, constants.IntegrationModeGateway, constants.IntegrationModeDirect)
		}

		// Direct servers: the same model requirement the apply path
		// enforces, before the CR is created.
		if integrationMode == constants.IntegrationModeDirect {
			applyRequest := models.GuardrailServerApplyRequest{
				Configurations: []models.GuardrailConfigSpec{
					{ConfigurationName: request.ConfigurationName},
				},
			}
			if err := r.validateDirectServerModels(client, ctx, namespace, applyRequest, nil, wiring != nil); err != nil {
				return nil, err
			}
		}

		// Create the server with this configuration as its first.
		spec := map[string]interface{}{
			"replicas":    int64(1),
			"exposeRoute": true,
			"nemoConfigs": []interface{}{nemoConfigEntry},
		}
		if integrationMode == constants.IntegrationModeGateway {
			// The official CR field: the operator runs the workloads in the
			// AI Gateway infra namespace and manages copies of the
			// referenced ConfigMaps there.
			spec["aiGatewayMode"] = true
		}
		annotations := map[string]interface{}{
			constants.EnableAuthAnnotation:      "true",
			constants.IntegrationModeAnnotation: integrationMode,
		}
		if wiring != nil {
			// Server-wide model: configurations without their own main
			// model resolve through these environment variables.
			spec["env"] = []interface{}{
				map[string]interface{}{
					"name":  constants.MainModelBaseURLEnv,
					"value": wiring.Endpoint,
				},
				map[string]interface{}{
					"name":  constants.MainModelEngineEnv,
					"value": constants.MainModelEngineDefault,
				},
			}
			// Retain the selected model's name for the test endpoint.
			if wiring.Name != "" {
				annotations[constants.MainModelNameAnnotation] = wiring.Name
			}
		}
		cr := &unstructured.Unstructured{
			Object: map[string]interface{}{
				"apiVersion": fmt.Sprintf("%s/%s", constants.NemoGuardrailsAPIGroup, constants.NemoGuardrailsAPIVersion),
				"kind":       "NemoGuardrails",
				"metadata": map[string]interface{}{
					"name": serverName,
					"labels": map[string]interface{}{
						constants.DashboardManagedLabel: "true",
					},
					"annotations": annotations,
				},
				"spec": spec,
			},
		}
		updatedCR, err = client.CreateNemoGuardrails(ctx, namespace, cr)
		if err != nil {
			return nil, err
		}
	} else {
		entries, _, _ := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")
		entries = append(entries, nemoConfigEntry)
		if err := unstructured.SetNestedSlice(item.Object, entries, "spec", "nemoConfigs"); err != nil {
			return nil, fmt.Errorf("error attaching configuration to server %s: %w", serverName, err)
		}
		updatedCR, err = client.UpdateNemoGuardrails(ctx, namespace, item)
		if err != nil {
			return nil, err
		}
	}

	// Build the server model with the updated CR.
	configSources := map[string]models.GuardrailConfigSource{
		configMap.Name: {
			Name:      configMap.Name,
			Found:     true,
			Keys:      sortedKeys(configMap.Data),
			MainModel: mainModelNameFromConfig(configMap.Data[constants.GuardrailsConfigYAMLKey]),
		},
	}
	// The source details come from this operation's own authorized read
	// of the attached ConfigMap — not from enrichment, so they are not
	// subject to the list-review availability flag.
	server := newServerModel(updatedCR, configSources, false)
	return &server, nil
}

// ConfigIDExistsError reports an attach attempt with a configuration id the
// server already hosts.
type ConfigIDExistsError struct {
	Server   string
	ConfigID string
}

func (e *ConfigIDExistsError) Error() string {
	return fmt.Sprintf("guardrails server %s already hosts a configuration with id %s", e.Server, e.ConfigID)
}

// ConfigurationAlreadyHostedError reports an attach attempt for a
// ConfigMap the server already hosts under a different entry id. The
// atomic editor matches entries by ConfigMap reference and rejects a
// ConfigMap referenced by several entries as ambiguous, so an alias
// would create state the editor cannot save.
type ConfigurationAlreadyHostedError struct {
	Server            string
	ConfigurationName string
	ConfigID          string
}

func (e *ConfigurationAlreadyHostedError) Error() string {
	return fmt.Sprintf(
		"configuration %s is already hosted by server %s as %s; detach it before attaching it under a different id",
		e.ConfigurationName, e.Server, e.ConfigID)
}

// ConfigNotFoundError reports a reference to a configuration the server
// does not host.
type ConfigNotFoundError struct {
	Server   string
	ConfigID string
}

func (e *ConfigNotFoundError) Error() string {
	return fmt.Sprintf("guardrails server %s does not host a configuration with id %s", e.Server, e.ConfigID)
}

// findNemoConfig finds a nemoConfigs entry by name.
func findNemoConfig(entries []models.GuardrailNemoConfig, name string) (models.GuardrailNemoConfig, bool) {
	for _, entry := range entries {
		if entry.Name == name {
			return entry, true
		}
	}
	return models.GuardrailNemoConfig{}, false
}

// RemoveConfigFromServer removes a configuration from a guardrails server
// by dropping its nemoConfigs entry. This detaches only: the configuration
// ConfigMap remains as a detached configuration the user manages from the
// Configurations tab. When the last configuration is removed, the server
// itself is deleted; the return value reports whether that happened.
func (r *GuardrailsRepository) RemoveConfigFromServer(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace, serverName, configID string,
) (serverDeleted bool, err error) {
	item, err := client.GetNemoGuardrails(ctx, namespace, serverName)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return false, err
		}
		return false, fmt.Errorf("error fetching guardrails server %s: %w", serverName, err)
	}
	if nestedBool(item, "spec", "aiGatewayMode") {
		return false, &GatewayManagedError{Server: serverName}
	}

	entries := nestedNemoConfigs(item)
	_, found := findNemoConfig(entries, configID)
	if !found {
		return false, &ConfigNotFoundError{Server: serverName, ConfigID: configID}
	}

	// Detach only: the ConfigMaps remain as unattached configurations the
	// user can manage (edit, re-attach, or delete) from the configurations
	// tab. Deleting a configuration that is still attached is blocked.

	if len(entries) == 1 {
		// The last configuration: remove the server as well — but only if
		// this snapshot is still current. The delete carries the observed
		// UID and resource version as preconditions, so a concurrent
		// request that attached another configuration in between fails
		// the delete instead of silently removing a server that no longer
		// matches what was authorized and inspected. The caller retries
		// and recomputes against the fresh state.
		deleteErr := client.DeleteNemoGuardrails(
			ctx, namespace, serverName, string(item.GetUID()), item.GetResourceVersion())
		if deleteErr != nil {
			if apierrors.IsNotFound(deleteErr) {
				return false, deleteErr
			}
			if apierrors.IsConflict(deleteErr) || apierrors.IsInvalid(deleteErr) {
				return false, &ServerConflictError{Server: serverName}
			}
			return false, deleteErr
		}
		return true, nil
	}

	// Filter the raw entries: rebuilding them from the parsed model would
	// drop any fields hand-authored CRs carry beyond
	// name/configMaps/default.
	rawEntries, found, err := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")
	if err != nil || !found {
		return false, fmt.Errorf("error reading configurations of server %s", serverName)
	}
	remaining := make([]interface{}, 0, len(rawEntries)-1)
	detachedIsDefault := false
	hasDefault := false
	for _, e := range rawEntries {
		entry, ok := e.(map[string]interface{})
		if ok && entry["name"] == configID {
			if isDefault, ok := entry["default"].(bool); ok && isDefault {
				detachedIsDefault = true
			}
			continue
		}
		if isDefault, ok := entry["default"].(bool); ok && isDefault {
			hasDefault = true
		}
		remaining = append(remaining, e)
	}
	// Detaching the default would leave a multi-config server with no
	// default — ApplyServer always designates one. Promote the first
	// remaining entry, mirroring ApplyServer's first-entry fallback.
	if detachedIsDefault && !hasDefault && len(remaining) > 0 {
		if first, ok := remaining[0].(map[string]interface{}); ok {
			first["default"] = true
		}
	}
	if err := unstructured.SetNestedSlice(item.Object, remaining, "spec", "nemoConfigs"); err != nil {
		return false, fmt.Errorf("error removing configuration from server %s: %w", serverName, err)
	}
	if _, err := client.UpdateNemoGuardrails(ctx, namespace, item); err != nil {
		return false, err
	}
	return false, nil
}

// SetDefaultConfig makes the named nemoConfigs entry the server's default
// (the configuration applied to requests that do not pass
// guardrails.config_id), clearing the flag from the other entries.
func (r *GuardrailsRepository) SetDefaultConfig(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace, serverName, configID string,
) (*models.GuardrailServerDetail, error) {
	item, err := client.GetNemoGuardrails(ctx, namespace, serverName)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrails server %s: %w", serverName, err)
	}

	if nestedBool(item, "spec", "aiGatewayMode") {
		return nil, &GatewayManagedError{Server: serverName}
	}

	entries := nestedNemoConfigs(item)
	if _, found := findNemoConfig(entries, configID); !found {
		return nil, &ConfigNotFoundError{Server: serverName, ConfigID: configID}
	}

	// Mutate the raw entries in place: rebuilding them from the parsed
	// model would drop any fields hand-authored CRs carry beyond
	// name/configMaps/default.
	rawEntries, found, err := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")
	if err != nil || !found {
		return nil, fmt.Errorf("error reading configurations of server %s", serverName)
	}
	for _, e := range rawEntries {
		entry, ok := e.(map[string]interface{})
		if !ok {
			continue
		}
		entry["default"] = entry["name"] == configID
	}
	if err := unstructured.SetNestedSlice(item.Object, rawEntries, "spec", "nemoConfigs"); err != nil {
		return nil, fmt.Errorf("error setting default configuration on server %s: %w", serverName, err)
	}
	updatedCR, err := client.UpdateNemoGuardrails(ctx, namespace, item)
	if err != nil {
		return nil, err
	}

	referenced := map[string]bool{}
	for _, configMapName := range referencedConfigMapNames(updatedCR) {
		referenced[configMapName] = true
	}
	configSources, configSourcesUnavailable := r.resolveConfigSources(client, ctx, identity, namespace, referenced)

	detail := &models.GuardrailServerDetail{
		GuardrailServer: newServerModel(updatedCR, configSources, configSourcesUnavailable),
		ExposeRoute:     nestedBool(updatedCR, "spec", "exposeRoute"),
		EnvVarNames:     nestedEnvVarNames(updatedCR),
	}
	return detail, nil
}

// ValidateModelWiring checks the model wiring fields and normalizes the
// endpoint: it must be a parseable http(s) URL with a host and no embedded
// credentials, and it gains a /v1 suffix when missing (the OpenAI-compatible
// path chat completions are served under).
func ValidateModelWiring(wiring *models.GuardrailModelWiring) (*models.GuardrailModelWiring, error) {
	name := strings.TrimSpace(wiring.Name)
	if name == "" {
		return nil, fmt.Errorf("model name is required when model wiring is provided")
	}
	if len(name) > 253 {
		return nil, fmt.Errorf("model name must be at most 253 characters")
	}

	endpoint := strings.TrimSpace(wiring.Endpoint)
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return nil, fmt.Errorf("model endpoint %q is not a valid URL", wiring.Endpoint)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, fmt.Errorf("model endpoint scheme must be http or https, got %q", parsed.Scheme)
	}
	if parsed.User != nil {
		return nil, fmt.Errorf("model endpoint must not contain credentials")
	}

	return &models.GuardrailModelWiring{
		Name:     name,
		Endpoint: ensureV1Suffix(parsed.String()),
	}, nil
}

// injectMainModel writes the main model entry into a NeMo Guardrails
// config.yaml: an existing model with type "main" is replaced (merging its
// parameters, mirroring the server's own update logic), otherwise the entry
// is appended. Other models and configuration keys are preserved.
func injectMainModel(configYAML string, wiring *models.GuardrailModelWiring) (string, error) {
	var parsed map[string]interface{}
	if err := yaml.Unmarshal([]byte(configYAML), &parsed); err != nil {
		return "", fmt.Errorf("cannot parse config.yaml: %w", err)
	}
	if parsed == nil {
		parsed = map[string]interface{}{}
	}

	modelsRaw, _ := parsed["models"].([]interface{})
	entry := map[string]interface{}{
		"type":       "main",
		"engine":     constants.MainModelEngineDefault,
		"model":      wiring.Name,
		"parameters": map[string]interface{}{"base_url": wiring.Endpoint},
	}

	replaced := false
	for i, modelRaw := range modelsRaw {
		model, ok := modelRaw.(map[string]interface{})
		if !ok || stringValue(model["type"]) != "main" {
			continue
		}
		parameters, _ := model["parameters"].(map[string]interface{})
		merged := make(map[string]interface{}, len(parameters)+1)
		for key, value := range parameters {
			merged[key] = value
		}
		merged["base_url"] = wiring.Endpoint
		model["engine"] = constants.MainModelEngineDefault
		model["model"] = wiring.Name
		model["parameters"] = merged
		modelsRaw[i] = model
		replaced = true
		break
	}
	if !replaced {
		modelsRaw = append(modelsRaw, entry)
	}
	parsed["models"] = modelsRaw

	modified, err := yaml.Marshal(parsed)
	if err != nil {
		return "", fmt.Errorf("cannot serialize config.yaml: %w", err)
	}
	return string(modified), nil
}

// resolveConfigSources fetches each referenced ConfigMap once and builds the
// config source descriptors. Missing ConfigMaps are reported as not found
// rather than failing the whole listing. The ConfigMap list permission is
// pre-checked with a SelfSubjectAccessReview: a denied or failed review
// skips every ConfigMap read — in internal authentication mode the reads
// would otherwise run under the BFF credential and expose configuration
// metadata to users denied ConfigMap access — and the second return value
// reports the sources as unavailable so responses distinguish "cannot
// know" from "does not exist".
func (r *GuardrailsRepository) resolveConfigSources(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	identity *k8s.RequestIdentity,
	namespace string,
	names map[string]bool,
) (map[string]models.GuardrailConfigSource, bool) {
	sources := make(map[string]models.GuardrailConfigSource, len(names))
	if len(names) == 0 {
		return sources, false
	}

	listAllowed, err := client.CanListConfigMaps(ctx, identity, namespace)
	if err != nil || !listAllowed {
		for name := range names {
			sources[name] = models.GuardrailConfigSource{Name: name, Found: false}
		}
		return sources, true
	}

	// One labeled list covers the guardrail ConfigMaps (the common case);
	// only referenced ConfigMaps outside that label fall back to
	// individual gets.
	indexed := make(map[string]*corev1.ConfigMap)
	if listed, err := client.ListConfigMapsByLabel(ctx, namespace, constants.GuardrailsConfigurationLabel); err == nil {
		for i := range listed {
			indexed[listed[i].Name] = &listed[i]
		}
	}

	for name := range names {
		source := models.GuardrailConfigSource{Name: name, Found: false}
		configMap, found := indexed[name]
		if !found {
			fetched, err := client.GetConfigMap(ctx, namespace, name)
			if err == nil {
				configMap = fetched
				found = true
			}
		}
		if found {
			source.Found = true
			source.Keys = sortedKeys(configMap.Data)
			source.IsOperatorTemplate = configMap.Labels[operatorTemplatePartOfLabel] == operatorTemplatePartOfValue
			source.IsDashboardManaged = configMap.Labels[constants.DashboardManagedLabel] == "true"
			source.TemplateNamespace, source.TemplateName = parseTemplateSource(
				configMap.Annotations[constants.TemplateSourceAnnotation],
			)
			if configYAML, ok := configMap.Data[constants.GuardrailsConfigYAMLKey]; ok {
				summary := parseConfigSummary(configYAML)
				source.HasModelSpec = summary.ModelCount > 0
				source.MainModel = mainModelNameFromConfig(configYAML)
				source.RailFlows = summary.RailFlows
			}
		}
		sources[name] = source
	}
	return sources, false
}

// parseTemplateSource splits a template-source annotation value
// ("<namespace>/<name>") into its parts. Malformed values yield empty
// strings.
func parseTemplateSource(value string) (namespace, name string) {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return "", ""
	}
	namespace, name, found := strings.Cut(trimmed, "/")
	if !found || namespace == "" || name == "" {
		return "", ""
	}
	return namespace, name
}

// mainModelNameFromConfig extracts the model name of the first type "main"
// entry in a NeMo Guardrails config.yaml. Missing or unparsable configs yield
// an empty string.
func mainModelNameFromConfig(configYAML string) string {
	var parsed map[string]interface{}
	if err := yaml.Unmarshal([]byte(configYAML), &parsed); err != nil {
		return ""
	}
	modelsRaw, ok := parsed["models"].([]interface{})
	if !ok {
		return ""
	}
	for _, modelRaw := range modelsRaw {
		model, ok := modelRaw.(map[string]interface{})
		if !ok || stringValue(model["type"]) != "main" {
			continue
		}
		if name := strings.TrimSpace(stringValue(model["model"])); name != "" {
			return name
		}
	}
	return ""
}

func newTemplateModel(configMap *corev1.ConfigMap) models.GuardrailTemplate {
	template := models.GuardrailTemplate{
		Name:      configMap.Name,
		Namespace: configMap.Namespace,
		Keys:      sortedKeys(configMap.Data),
		CreatedAt: configMap.CreationTimestamp.UTC().Format(time.RFC3339),
		// Zero-value slices so both fields serialize as arrays, not
		// null, for ConfigMaps without a config.yaml.
		Summary: models.GuardrailConfigSummary{
			Models:    []string{},
			RailFlows: []models.GuardrailRailFlow{},
		},
		Description: strings.TrimSpace(configMap.Annotations[descriptionAnnotation]),
		Actions:     parseAnnotationList(configMap.Annotations[actionsAnnotation]),
		Locations:   parseAnnotationList(configMap.Annotations[locationsAnnotation]),
		Tags:        parseAnnotationList(configMap.Annotations[tagsAnnotation]),
	}
	if configYAML, ok := configMap.Data[constants.GuardrailsConfigYAMLKey]; ok {
		template.Summary = parseConfigSummary(configYAML)
		// The operator annotates platform templates with the guard actions
		// and enforcement locations; user-created templates carry no such
		// annotations, so derive them from the config's rail flows as a
		// fallback.
		actions, locations := deriveGuardrailActionsAndLocations(template.Summary)
		if len(template.Actions) == 0 {
			template.Actions = actions
		}
		if len(template.Locations) == 0 {
			template.Locations = locations
		}
	}
	return template
}

// deriveGuardrailActionsAndLocations infers the guard actions (block, mask)
// and enforcement locations (input, output) from a config's rail flows: a
// flow whose name mentions masking or redaction masks its input; any other
// rail blocks. Flow-less configs (pure passthrough) yield neither.
func deriveGuardrailActionsAndLocations(summary models.GuardrailConfigSummary) (actions, locations []string) {
	hasMask, hasBlock := false, false
	seenInput, seenOutput := false, false
	for _, railFlow := range summary.RailFlows {
		switch strings.ToLower(strings.TrimSpace(railFlow.Category)) {
		case "input":
			seenInput = true
		case "output":
			seenOutput = true
		}
		name := strings.ToLower(railFlow.Flow)
		if strings.Contains(name, "mask") || strings.Contains(name, "redact") || strings.Contains(name, "anonymize") {
			hasMask = true
		} else {
			hasBlock = true
		}
	}
	if hasBlock {
		actions = append(actions, "block")
	}
	if hasMask {
		actions = append(actions, "mask")
	}
	if seenInput {
		locations = append(locations, "input")
	}
	if seenOutput {
		locations = append(locations, "output")
	}
	return actions, locations
}

// parseAnnotationList parses a JSON string array annotation (for example
// guardrail-actions). Missing or malformed values yield nil.
func parseAnnotationList(value string) []string {
	trimmed := strings.TrimSpace(value)
	if trimmed == "" {
		return nil
	}
	var result []string
	if err := json.Unmarshal([]byte(trimmed), &result); err != nil {
		return nil
	}
	return result
}

func newServerModel(item *unstructured.Unstructured, configSources map[string]models.GuardrailConfigSource, configSourcesUnavailable bool) models.GuardrailServer {
	phase, _, _ := unstructured.NestedString(item.Object, "status", "phase")
	endpoint, _, _ := unstructured.NestedString(item.Object, "status", "endpoint")

	server := models.GuardrailServer{
		Name:                     item.GetName(),
		Namespace:                item.GetNamespace(),
		Phase:                    phase,
		Ready:                    isDeploymentReady(item),
		Endpoint:                 endpoint,
		CreatedAt:                item.GetCreationTimestamp().UTC().Format(time.RFC3339),
		DashboardManaged:         item.GetLabels()[constants.DashboardManagedLabel] == "true",
		ModelEnvWired:            hasMainModelBaseURL(item),
		AiGatewayMode:            nestedBool(item, "spec", "aiGatewayMode"),
		ConfigSourcesUnavailable: configSourcesUnavailable,
		Conditions:               nestedConditions(item),
		Configs:                  []models.GuardrailServerConfig{},
	}
	// The official aiGatewayMode field is authoritative for gateway use;
	// the dashboard annotation distinguishes direct servers from ones we
	// did not create.
	if server.AiGatewayMode {
		server.IntegrationMode = constants.IntegrationModeGateway
	} else if integrationMode := item.GetAnnotations()[constants.IntegrationModeAnnotation]; integrationMode != "" {
		server.IntegrationMode = integrationMode
	}

	if replicas, ok, _ := unstructured.NestedInt64(item.Object, "spec", "replicas"); ok {
		server.Replicas = &replicas
	}

	// The MAIN_MODEL_BASE_URL environment variable is server-wide: every
	// configuration without its own main model resolves through it.
	serverEnvWired := hasMainModelBaseURL(item)

	for _, entry := range nestedNemoConfigs(item) {
		config := models.GuardrailServerConfig{
			ConfigID:          entry.Name,
			ConfigMaps:        entry.ConfigMaps,
			Default:           entry.Default,
			Found:             true,
			ModelWired:        serverEnvWired,
			TemplateNamespace: "",
			TemplateName:      "",
		}
		requiresModel := false
		for _, configMapName := range entry.ConfigMaps {
			source, ok := configSources[configMapName]
			if !ok || !source.Found {
				config.Found = false
				continue
			}
			if len(config.Keys) == 0 {
				config.Keys = source.Keys
			}
			if config.TemplateName == "" {
				config.TemplateName = source.TemplateName
				config.TemplateNamespace = source.TemplateNamespace
			}
			if source.MainModel != "" {
				config.ModelWired = true
				if config.MainModel == "" {
					config.MainModel = source.MainModel
				}
			}
			for _, railFlow := range source.RailFlows {
				if railFlowRequiresModel(railFlow.Flow) {
					requiresModel = true
				}
			}
			if len(config.RailFlows) == 0 {
				config.RailFlows = source.RailFlows
			}
		}
		// Rails that never call the main LLM (classifiers, detection,
		// masking) make the configuration testable without model wiring.
		// A configuration whose ConfigMap is missing is not checks-only —
		// its rails cannot be known.
		config.ChecksOnly = config.Found && !requiresModel
		server.Configs = append(server.Configs, config)
	}

	return server
}

// railFlowRequiresModel reports whether a rail flow needs the guardrail's
// main LLM to evaluate: the self-check family prompts the model to judge
// the content, while classifier, detection and masking rails run locally.
func railFlowRequiresModel(flow string) bool {
	return strings.HasPrefix(strings.TrimSpace(flow), "self check")
}

// hasMainModelBaseURL reports whether the CR spec carries the
// MAIN_MODEL_BASE_URL environment variable (name only; values are never read).
func hasMainModelBaseURL(item *unstructured.Unstructured) bool {
	for _, name := range nestedEnvVarNames(item) {
		if name == constants.MainModelBaseURLEnv {
			return true
		}
	}
	return false
}

func isDeploymentReady(item *unstructured.Unstructured) bool {
	conditions, found, err := unstructured.NestedSlice(item.Object, "status", "conditions")
	if !found || err != nil {
		return false
	}
	for _, raw := range conditions {
		condition, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		if conditionType, _ := condition["type"].(string); conditionType == "DeploymentReady" {
			status, _ := condition["status"].(string)
			return status == "True"
		}
	}
	return false
}

func nestedConditions(item *unstructured.Unstructured) []models.GuardrailCondition {
	conditions, found, err := unstructured.NestedSlice(item.Object, "status", "conditions")
	if !found || err != nil {
		return []models.GuardrailCondition{}
	}
	result := make([]models.GuardrailCondition, 0, len(conditions))
	for _, raw := range conditions {
		condition, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		conditionModel := models.GuardrailCondition{
			Type:               stringValue(condition["type"]),
			Status:             stringValue(condition["status"]),
			Reason:             stringValue(condition["reason"]),
			Message:            stringValue(condition["message"]),
			LastTransitionTime: stringValue(condition["lastTransitionTime"]),
		}
		if conditionModel.Type == "" && conditionModel.Status == "" {
			continue
		}
		result = append(result, conditionModel)
	}
	return result
}

func nestedNemoConfigs(item *unstructured.Unstructured) []models.GuardrailNemoConfig {
	nemoConfigs, found, err := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")
	if !found || err != nil {
		return nil
	}
	result := make([]models.GuardrailNemoConfig, 0, len(nemoConfigs))
	for _, raw := range nemoConfigs {
		entry, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		configMaps, _, _ := unstructured.NestedStringSlice(entry, "configMaps")
		isDefault, _, _ := unstructured.NestedBool(entry, "default")
		name := stringValue(entry["name"])
		if name == "" {
			continue
		}
		result = append(result, models.GuardrailNemoConfig{
			Name:       name,
			ConfigMaps: configMaps,
			Default:    isDefault,
		})
	}
	return result
}

// nestedEnvVarNames extracts only the names of the env entries. Values are
// intentionally never surfaced by the BFF.
func nestedEnvVarNames(item *unstructured.Unstructured) []string {
	envEntries, found, err := unstructured.NestedSlice(item.Object, "spec", "env")
	if !found || err != nil {
		return nil
	}
	names := make([]string, 0, len(envEntries))
	for _, raw := range envEntries {
		entry, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		if name := stringValue(entry["name"]); name != "" {
			names = append(names, name)
		}
	}
	return names
}

func referencedConfigMapNames(item *unstructured.Unstructured) []string {
	nemoConfigs, found, err := unstructured.NestedSlice(item.Object, "spec", "nemoConfigs")
	if !found || err != nil {
		return nil
	}
	seen := map[string]bool{}
	var names []string
	for _, raw := range nemoConfigs {
		entry, ok := raw.(map[string]interface{})
		if !ok {
			continue
		}
		configMaps, _, _ := unstructured.NestedStringSlice(entry, "configMaps")
		for _, name := range configMaps {
			if !seen[name] {
				seen[name] = true
				names = append(names, name)
			}
		}
	}
	return names
}

func nestedBool(item *unstructured.Unstructured, fields ...string) bool {
	value, found, err := unstructured.NestedBool(item.Object, fields...)
	return found && err == nil && value
}

func stringValue(value interface{}) string {
	result, _ := value.(string)
	return result
}

func sortedKeys(data map[string]string) []string {
	keys := make([]string, 0, len(data))
	for key := range data {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// parseConfigSummary performs a best-effort parse of a NeMo Guardrails
// config.yaml, extracting the model descriptors, rail flows, prompt count and
// passthrough flag. Unparsable configs yield an empty summary.
func parseConfigSummary(configYAML string) models.GuardrailConfigSummary {
	summary := models.GuardrailConfigSummary{
		Models:    []string{},
		RailFlows: []models.GuardrailRailFlow{},
	}

	var parsed map[string]interface{}
	if err := yaml.Unmarshal([]byte(configYAML), &parsed); err != nil {
		return summary
	}

	summary.Passthrough, _ = parsed["passthrough"].(bool)

	if modelsRaw, ok := parsed["models"].([]interface{}); ok {
		for _, modelRaw := range modelsRaw {
			model, ok := modelRaw.(map[string]interface{})
			if !ok {
				continue
			}
			modelType := stringValue(model["type"])
			engine := stringValue(model["engine"])
			modelName := stringValue(model["model"])
			var descriptor string
			switch {
			case engine != "" && modelName != "":
				descriptor = fmt.Sprintf("%s/%s", engine, modelName)
			case modelName != "":
				descriptor = modelName
			case engine != "":
				descriptor = engine
			default:
				continue
			}
			if modelType != "" {
				descriptor = fmt.Sprintf("%s (%s)", descriptor, modelType)
			}
			summary.Models = append(summary.Models, descriptor)
		}
	}
	summary.ModelCount = len(summary.Models)

	if rails, ok := parsed["rails"].(map[string]interface{}); ok {
		for category, railsRaw := range rails {
			rail, ok := railsRaw.(map[string]interface{})
			if !ok {
				continue
			}
			flows, ok := rail["flows"].([]interface{})
			if !ok {
				continue
			}
			for _, flowRaw := range flows {
				flow, ok := flowRaw.(string)
				if !ok {
					continue
				}
				summary.RailFlows = append(summary.RailFlows, models.GuardrailRailFlow{
					Category: strings.TrimSpace(category),
					Flow:     strings.TrimSpace(flow),
				})
			}
		}
	}

	if prompts, ok := parsed["prompts"].([]interface{}); ok {
		summary.PromptCount = len(prompts)
	}

	return summary
}
