package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"gopkg.in/yaml.v3"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
	"k8s.io/apimachinery/pkg/util/validation"
	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/metadata"
)

var (
	ErrMcpDeploymentNotFound   = errors.New("MCP deployment not found")
	ErrMcpDeploymentConflict   = errors.New("MCP deployment already exists")
	ErrMcpDeploymentValidation = errors.New("MCP deployment validation failed")
)

var k8sNameRegexp = regexp.MustCompile(`^[a-z0-9]([a-z0-9\-]*[a-z0-9])?$`)

const maxMcpDeploymentConfigMaps = 10

var mcpServerGVR = schema.GroupVersionResource{
	Group:    "mcp.x-k8s.io",
	Version:  "v1beta1",
	Resource: "mcpservers",
}

var configMapGVR = schema.GroupVersionResource{Version: "v1", Resource: "configmaps"}

const (
	mcpServerAPIVersion          = "mcp.x-k8s.io/v1beta1"
	mcpServerKind                = "MCPServer"
	mcpDisplayNameAnnotation     = "mcp.opendatahub.io/display-name"
	mcpCatalogServerAnnotation   = "mcp.opendatahub.io/catalog-server"
	mcpRegistryServerAnnotation  = "mcp.opendatahub.io/registry-server"
	mcpRegistryVersionAnnotation = "mcp.opendatahub.io/registry-version"
	defaultMcpPort               = int32(8080)
	dashboardResourceLabel       = "opendatahub.io/dashboard"
	maxK8sNameLength             = 253
	// How long a create may take to finish its work once objects exist, and how long
	// undoing it may take after that.
	mcpCreateTimeout   = 30 * time.Second
	mcpRollbackTimeout = 15 * time.Second
)

type McpDeploymentRepository struct {
	logger *slog.Logger
	// Overridable in tests.
	dynamicClientFor  func(client k8s.KubernetesClientInterface) (dynamic.Interface, error)
	metadataClientFor func(client k8s.KubernetesClientInterface) (metadata.Interface, error)
	randomSuffix      func() string
}

func NewMcpDeploymentRepository(logger *slog.Logger) *McpDeploymentRepository {
	if logger == nil {
		logger = slog.New(slog.DiscardHandler)
	}
	r := &McpDeploymentRepository{logger: logger, randomSuffix: func() string { return uuid.NewString()[:4] }}
	r.dynamicClientFor = r.buildDynamicClient
	r.metadataClientFor = buildMetadataClient
	return r
}

func buildMetadataClient(client k8s.KubernetesClientInterface) (metadata.Interface, error) {
	cfg, err := restConfigForClient(client)
	if err != nil {
		return nil, err
	}
	meta, err := metadata.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create metadata Kubernetes client: %w", err)
	}
	return meta, nil
}

func (r *McpDeploymentRepository) buildDynamicClient(client k8s.KubernetesClientInterface) (dynamic.Interface, error) {
	cfg, err := restConfigForClient(client)
	if err != nil {
		return nil, err
	}
	dyn, err := dynamic.NewForConfig(cfg)
	if err != nil {
		return nil, fmt.Errorf("failed to create dynamic Kubernetes client: %w", err)
	}
	return dyn, nil
}

func (r *McpDeploymentRepository) List(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
) (models.McpDeploymentList, error) {
	if namespace == "" {
		return models.McpDeploymentList{}, errors.New("namespace is required")
	}

	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeploymentList{}, err
	}

	list, err := dyn.Resource(mcpServerGVR).Namespace(namespace).List(ctx, metav1.ListOptions{})
	if err != nil {
		return models.McpDeploymentList{}, fmt.Errorf("failed to list MCPServer resources: %w", err)
	}

	items := make([]models.McpDeployment, 0, len(list.Items))
	for _, item := range list.Items {
		deployment, err := convertUnstructuredToMcpDeployment(item)
		if err != nil {
			r.logger.Warn("skipping MCPServer conversion", "name", item.GetName(), "error", err)
			continue
		}
		items = append(items, deployment)
	}

	return models.McpDeploymentList{
		Items: items,
		Size:  int32(len(items)),
	}, nil
}

func (r *McpDeploymentRepository) Get(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	name string,
) (models.McpDeployment, error) {
	if namespace == "" || name == "" {
		return models.McpDeployment{}, errors.New("namespace and name are required")
	}

	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeployment{}, err
	}

	item, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Get(ctx, name, metav1.GetOptions{})
	if err != nil {
		if apierrors.IsNotFound(err) {
			return models.McpDeployment{}, fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentNotFound, name, namespace)
		}
		return models.McpDeployment{}, fmt.Errorf("failed to get MCPServer %q: %w", name, err)
	}

	return convertUnstructuredToMcpDeployment(*item)
}

func (r *McpDeploymentRepository) Create(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	req models.McpDeploymentCreateRequest,
) (models.McpDeployment, error) {
	if namespace == "" {
		return models.McpDeployment{}, errors.New("namespace is required")
	}

	if err := validateCreateRequest(req); err != nil {
		return models.McpDeployment{}, err
	}

	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeployment{}, err
	}

	server, err := buildMcpServerFromCreateRequest(namespace, req)
	if err != nil {
		return models.McpDeployment{}, err
	}

	var gatewayConfigMap *unstructured.Unstructured
	if req.GatewayRef != nil {
		// The suffix also identifies this request's server after a create that timed out.
		configMapName := mcpGatewayConfigMapName(server.Metadata.Name, r.randomSuffix())
		server.Spec.Gateway = &models.MCPGatewaySpec{Provider: mcpGatewayProvider, ConfigRef: configMapName}
		gatewayConfigMap = buildMcpGatewayConfigMap(namespace, configMapName, *req.GatewayRef)

		// Fail on permissions or admission before anything exists that would need a rollback.
		if _, err := dyn.Resource(configMapGVR).Namespace(namespace).Create(
			ctx, gatewayConfigMap, metav1.CreateOptions{DryRun: []string{metav1.DryRunAll}},
		); err != nil {
			return models.McpDeployment{}, fmt.Errorf("failed to create gateway ConfigMap %q: %w", configMapName, err)
		}
	}

	missingConfigMaps, err := missingMcpConfigMaps(ctx, dyn, namespace, req.ConfigMaps)
	if err != nil {
		return models.McpDeployment{}, err
	}

	obj, err := convertMcpServerToUnstructured(server)
	if err != nil {
		return models.McpDeployment{}, err
	}
	// A taken name or a refused MCPServer also has to fail before anything is created.
	if _, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Create(
		ctx, &obj, metav1.CreateOptions{DryRun: []string{metav1.DryRunAll}},
	); err != nil {
		return models.McpDeployment{}, mcpServerCreateError(err, server.Metadata.Name, namespace)
	}

	ctx, cancel := createWorkContext(ctx)
	defer cancel()

	// The ConfigMaps come first: the operator validates the MCPServer as soon as it exists
	// and rejects it while a ConfigMap it refers to is missing.
	//
	// A default ConfigMap is shared: other servers in the namespace mount it, and a deploy
	// running at the same time may already count on the one made here. So a failed create
	// leaves it in place, undoes only what is this deployment's alone, and names in its error
	// the ConfigMaps it left.
	made := mcpCreateRollback{namespace: namespace, serverName: server.Metadata.Name, server: mcpServerNotCreated}
	var createdConfigMaps []string
	for _, cm := range missingConfigMaps {
		if _, err := dyn.Resource(configMapGVR).Namespace(namespace).Create(ctx, cm, metav1.CreateOptions{}); err != nil {
			if apierrors.IsAlreadyExists(err) {
				continue
			}
			createErr := fmt.Errorf("failed to create ConfigMap %q: %w", cm.GetName(), err)
			// A create that failed may still have gone through.
			return models.McpDeployment{}, withLeftovers(createErr, r.leftConfigMaps(dyn, namespace, createdConfigMaps, cm.GetName()))
		}
		createdConfigMaps = append(createdConfigMaps, cm.GetName())
	}
	withDefaultConfigMaps := func(err error) error {
		return withLeftovers(err, r.leftConfigMaps(dyn, namespace, createdConfigMaps, ""))
	}

	if gatewayConfigMap != nil {
		made.gatewayConfigMapName = gatewayConfigMap.GetName()
		if _, err := dyn.Resource(configMapGVR).Namespace(namespace).Create(ctx, gatewayConfigMap, metav1.CreateOptions{}); err != nil {
			createErr := fmt.Errorf("failed to create gateway ConfigMap %q: %w", made.gatewayConfigMapName, err)
			// The name was free at the dry run, so a ConfigMap that has it now is someone else's.
			if apierrors.IsAlreadyExists(err) {
				return models.McpDeployment{}, withDefaultConfigMaps(createErr)
			}
			// A create that failed may still have gone through, and the name is this request's alone.
			return models.McpDeployment{}, withDefaultConfigMaps(r.rollbackCreate(dyn, made, createErr))
		}
	}

	created, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Create(ctx, &obj, metav1.CreateOptions{})
	if err != nil {
		if made.gatewayConfigMapName != "" && !apierrors.IsAlreadyExists(err) {
			made.server = mcpServerUnconfirmed
		}
		rollbackErr := r.rollbackCreate(dyn, made, mcpServerCreateError(err, server.Metadata.Name, namespace))
		return models.McpDeployment{}, withDefaultConfigMaps(rollbackErr)
	}
	made.server = mcpServerCreated

	// The gateway ConfigMap belongs to this server alone, so it is removed with it.
	if gatewayConfigMap != nil {
		if err := setMcpServerOwner(ctx, dyn, namespace, made.gatewayConfigMapName, created); err != nil {
			ownerErr := fmt.Errorf("failed to set the owner of gateway ConfigMap %q: %w", made.gatewayConfigMapName, err)
			return models.McpDeployment{}, withDefaultConfigMaps(r.rollbackCreate(dyn, made, ownerErr))
		}
	}

	deployment, err := convertUnstructuredToMcpDeployment(*created)
	if err != nil {
		return models.McpDeployment{}, err
	}
	deployment.ConfigMaps = configMapResults(req.ConfigMaps, createdConfigMaps)
	return deployment, nil
}

// configMapResults says, for each requested ConfigMap, whether this create made it.
func configMapResults(requested []models.McpDeploymentConfigMap, created []string) []models.McpDeploymentConfigMapResult {
	if len(requested) == 0 {
		return nil
	}
	results := make([]models.McpDeploymentConfigMapResult, 0, len(requested))
	for _, cm := range requested {
		results = append(results, models.McpDeploymentConfigMapResult{
			Name:    cm.Name,
			Created: slices.Contains(created, cm.Name),
		})
	}
	return results
}

// missingMcpConfigMaps returns the requested ConfigMaps the namespace doesn't have yet, each
// already accepted by a dry-run create so permission or admission errors surface before
// anything exists that would need a rollback. ConfigMaps that exist are left as they are.
// McpLookupError is a failed read of an object that a create looks for before it makes
// anything, so a refusal of it is not taken for a refusal to create.
type McpLookupError struct {
	Err error
}

func (e *McpLookupError) Error() string { return e.Err.Error() }

func (e *McpLookupError) Unwrap() error { return e.Err }

func missingMcpConfigMaps(
	ctx context.Context,
	dyn dynamic.Interface,
	namespace string,
	configMaps []models.McpDeploymentConfigMap,
) ([]*unstructured.Unstructured, error) {
	var missing []*unstructured.Unstructured
	for _, cm := range configMaps {
		_, err := dyn.Resource(configMapGVR).Namespace(namespace).Get(ctx, cm.Name, metav1.GetOptions{})
		if err == nil {
			continue
		}
		if !apierrors.IsNotFound(err) {
			return nil, &McpLookupError{Err: fmt.Errorf("failed to check ConfigMap %q: %w", cm.Name, err)}
		}
		obj := buildMcpConfigMap(namespace, cm)
		if _, err := dyn.Resource(configMapGVR).Namespace(namespace).Create(
			ctx, obj, metav1.CreateOptions{DryRun: []string{metav1.DryRunAll}},
		); err != nil {
			// Another deploy created it since the check above, so it is there after all.
			if apierrors.IsAlreadyExists(err) {
				continue
			}
			return nil, fmt.Errorf("failed to create ConfigMap %q: %w", cm.Name, err)
		}
		missing = append(missing, obj)
	}
	return missing, nil
}

// leftConfigMaps lists the default ConfigMaps a failed create leaves in the namespace: the
// ones it made and, when the create of one failed, that one too if it is there after all.
func (r *McpDeploymentRepository) leftConfigMaps(dyn dynamic.Interface, namespace string, created []string, failed string) []McpLeftoverObject {
	var leftovers []McpLeftoverObject
	for _, name := range created {
		leftovers = append(leftovers, McpLeftoverObject{Kind: "ConfigMap", Name: name, Namespace: namespace})
	}
	if failed == "" {
		return leftovers
	}
	// The create's context may be what expired, so the lookup gets a time limit of its own.
	ctx, cancel := context.WithTimeout(context.Background(), mcpRollbackTimeout)
	defer cancel()
	_, err := dyn.Resource(configMapGVR).Namespace(namespace).Get(ctx, failed, metav1.GetOptions{})
	switch {
	case err == nil:
		leftovers = append(leftovers, McpLeftoverObject{Kind: "ConfigMap", Name: failed, Namespace: namespace})
	case !apierrors.IsNotFound(err):
		r.logger.Error("failed to check for a ConfigMap after MCP deployment creation failed",
			"name", failed, "namespace", namespace, "error", err)
		leftovers = append(leftovers, McpLeftoverObject{Kind: "ConfigMap", Name: failed, Namespace: namespace, Unconfirmed: true})
	}
	return leftovers
}

// withLeftovers adds objects a failed create left behind to its error.
func withLeftovers(err error, leftovers []McpLeftoverObject) error {
	if len(leftovers) == 0 {
		return err
	}
	var leftover *McpCreateLeftoverError
	if errors.As(err, &leftover) {
		leftover.Leftovers = append(leftover.Leftovers, leftovers...)
		return err
	}
	return &McpCreateLeftoverError{Cause: err, Leftovers: leftovers}
}

// createWorkContext is the context for the part of a create that makes objects. Finishing or
// undoing that work must not be cut short when the caller goes away, so it ignores the
// request's cancellation and has its own deadline.
func createWorkContext(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), mcpCreateTimeout)
}

func mcpServerCreateError(err error, name, namespace string) error {
	if apierrors.IsAlreadyExists(err) {
		return fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentConflict, name, namespace)
	}
	return fmt.Errorf("failed to create MCPServer: %w", err)
}

// buildMcpConfigMap builds a ConfigMap the MCP server mounts. It has no owner: other MCP
// servers in the namespace can mount the same ConfigMap, so it outlives any one of them.
func buildMcpConfigMap(namespace string, cm models.McpDeploymentConfigMap) *unstructured.Unstructured {
	data := make(map[string]interface{}, len(cm.Data))
	for key, value := range cm.Data {
		data[key] = value
	}
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "v1",
		"kind":       "ConfigMap",
		"metadata": map[string]interface{}{
			"name":      cm.Name,
			"namespace": namespace,
			"labels":    map[string]interface{}{dashboardResourceLabel: "true"},
		},
		"data": data,
	}}
}

func (r *McpDeploymentRepository) Update(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	name string,
	req models.McpDeploymentUpdateRequest,
) (models.McpDeployment, error) {
	if namespace == "" || name == "" {
		return models.McpDeployment{}, errors.New("namespace and name are required")
	}

	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return models.McpDeployment{}, err
	}

	patchBody, err := buildMcpDeploymentPatch(req)
	if err != nil {
		return models.McpDeployment{}, err
	}

	patchBytes, err := json.Marshal(patchBody)
	if err != nil {
		return models.McpDeployment{}, fmt.Errorf("failed to encode patch body: %w", err)
	}

	patched, err := dyn.Resource(mcpServerGVR).Namespace(namespace).Patch(
		ctx, name, types.MergePatchType, patchBytes, metav1.PatchOptions{},
	)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return models.McpDeployment{}, fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentNotFound, name, namespace)
		}
		return models.McpDeployment{}, fmt.Errorf("failed to patch MCPServer %q: %w", name, err)
	}

	return convertUnstructuredToMcpDeployment(*patched)
}

func (r *McpDeploymentRepository) Delete(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	namespace string,
	name string,
) error {
	if namespace == "" || name == "" {
		return errors.New("namespace and name are required")
	}

	dyn, err := r.dynamicClientFor(client)
	if err != nil {
		return err
	}

	if err := dyn.Resource(mcpServerGVR).Namespace(namespace).Delete(ctx, name, metav1.DeleteOptions{}); err != nil {
		if apierrors.IsNotFound(err) {
			return fmt.Errorf("%w: %q in namespace %q", ErrMcpDeploymentNotFound, name, namespace)
		}
		return fmt.Errorf("failed to delete MCPServer %q: %w", name, err)
	}

	return nil
}

// ValidateMcpDeploymentCreateRequest checks the shape of a create request, so a handler can
// reject a malformed one before it checks anything against the cluster.
func ValidateMcpDeploymentCreateRequest(req models.McpDeploymentCreateRequest) error {
	return validateCreateRequest(req)
}

func validateCreateRequest(req models.McpDeploymentCreateRequest) error {
	if strings.TrimSpace(req.Image) == "" {
		return fmt.Errorf("%w: image is required", ErrMcpDeploymentValidation)
	}
	if ref := req.GatewayRef; ref != nil && (ref.ExtensionName == "" || ref.ExtensionNamespace == "" || ref.Listener == "") {
		return fmt.Errorf("%w: gatewayRef needs extensionName, extensionNamespace and listener", ErrMcpDeploymentValidation)
	}
	if req.Name != "" {
		if err := validateMcpDeploymentName(req.Name); err != nil {
			return fmt.Errorf("%w: invalid name: %v", ErrMcpDeploymentValidation, err)
		}
	}
	return validateCreateConfigMaps(req.ConfigMaps)
}

func validateCreateConfigMaps(configMaps []models.McpDeploymentConfigMap) error {
	if len(configMaps) > maxMcpDeploymentConfigMaps {
		return fmt.Errorf("%w: at most %d configMaps are allowed", ErrMcpDeploymentValidation, maxMcpDeploymentConfigMaps)
	}
	seen := make(map[string]bool, len(configMaps))
	for _, cm := range configMaps {
		// The names Kubernetes accepts for a ConfigMap, which may contain dots.
		if errs := validation.IsDNS1123Subdomain(cm.Name); len(errs) > 0 {
			return fmt.Errorf("%w: invalid configMaps name %q: %s", ErrMcpDeploymentValidation, cm.Name, strings.Join(errs, "; "))
		}
		if seen[cm.Name] {
			return fmt.Errorf("%w: configMaps lists %q more than once", ErrMcpDeploymentValidation, cm.Name)
		}
		seen[cm.Name] = true
		if len(cm.Data) == 0 {
			return fmt.Errorf("%w: configMaps %q needs data", ErrMcpDeploymentValidation, cm.Name)
		}
		for key := range cm.Data {
			if errs := validation.IsConfigMapKey(key); len(errs) > 0 {
				return fmt.Errorf("%w: configMaps %q has an invalid key %q: %s", ErrMcpDeploymentValidation, cm.Name, key, strings.Join(errs, "; "))
			}
		}
	}
	return nil
}

func validateMcpDeploymentName(name string) error {
	if len(name) > maxK8sNameLength {
		return fmt.Errorf("name must be no more than %d characters", maxK8sNameLength)
	}
	if !k8sNameRegexp.MatchString(name) {
		return fmt.Errorf("name must consist of lowercase alphanumeric characters or '-', and must start and end with an alphanumeric character")
	}
	return nil
}

func buildMcpServerFromCreateRequest(namespace string, req models.McpDeploymentCreateRequest) (models.MCPServer, error) {
	name := req.Name
	if name == "" {
		name = "mcp-" + uuid.New().String()[:8]
	}

	server := models.MCPServer{
		APIVersion: mcpServerAPIVersion,
		Kind:       mcpServerKind,
		Metadata: models.MCPMetadata{
			Name: name,
			// Always the URL path parameter, never read from req/YAML, so the caller can't
			// target a different namespace than the one it was authorized against.
			Namespace: namespace,
		},
		Spec: models.MCPServerSpec{
			Source: models.MCPSourceSpec{
				Type: "ContainerImage",
				ContainerImage: &models.MCPContainerImage{
					Ref: req.Image,
				},
			},
		},
	}

	if req.DisplayName != "" || req.ServerName != "" || req.RegistryServer != "" || req.RegistryVersion != "" {
		server.Metadata.Annotations = map[string]string{}
		if req.DisplayName != "" {
			server.Metadata.Annotations[mcpDisplayNameAnnotation] = req.DisplayName
		}
		if req.ServerName != "" {
			server.Metadata.Annotations[mcpCatalogServerAnnotation] = req.ServerName
		}
		if req.RegistryServer != "" {
			server.Metadata.Annotations[mcpRegistryServerAnnotation] = req.RegistryServer
		}
		if req.RegistryVersion != "" {
			server.Metadata.Annotations[mcpRegistryVersionAnnotation] = req.RegistryVersion
		}
	}

	if req.YAML != "" {
		spec, err := parseSpecYAML(req.YAML)
		if err != nil {
			return models.MCPServer{}, fmt.Errorf("%w: invalid configuration YAML: %v", ErrMcpDeploymentValidation, err)
		}
		if spec.Config != nil {
			server.Spec.Config = *spec.Config
		}
		if spec.Runtime != nil {
			server.Spec.Runtime = spec.Runtime
		}
	}

	if server.Spec.Config.Port == 0 {
		server.Spec.Config.Port = defaultMcpPort
	}

	return server, nil
}

func convertMcpServerToUnstructured(server models.MCPServer) (unstructured.Unstructured, error) {
	objMap, err := runtime.DefaultUnstructuredConverter.ToUnstructured(&server)
	if err != nil {
		return unstructured.Unstructured{}, fmt.Errorf("failed to convert MCPServer to unstructured: %w", err)
	}

	delete(objMap, "status")
	if metadata, ok := objMap["metadata"].(map[string]interface{}); ok {
		delete(metadata, "creationTimestamp")
	}

	var u unstructured.Unstructured
	u.Object = objMap
	return u, nil
}

func convertUnstructuredToMcpDeployment(obj unstructured.Unstructured) (models.McpDeployment, error) {
	var server models.MCPServer
	if err := runtime.DefaultUnstructuredConverter.FromUnstructured(obj.Object, &server); err != nil {
		return models.McpDeployment{}, fmt.Errorf("failed to convert MCPServer %q: %w", obj.GetName(), err)
	}

	deployment := models.McpDeployment{
		Name:              server.Metadata.Name,
		Namespace:         server.Metadata.Namespace,
		UID:               string(obj.GetUID()),
		CreationTimestamp: obj.GetCreationTimestamp().UTC().Format("2006-01-02T15:04:05Z"),
		Port:              server.Spec.Config.Port,
		Path:              server.Spec.Config.Path,
	}

	// A pre-existing CR created without spec.config.port (e.g. via kubectl, or an earlier
	// version of this tool) would otherwise report Port: 0 here, which buildMcpAccessEndpointUrl
	// expands to an unroutable ":0" address. Mirrors the same default applied on the create/patch
	// paths (buildMcpServerFromCreateRequest, buildMcpDeploymentPatch).
	if deployment.Port == 0 {
		deployment.Port = defaultMcpPort
	}

	if server.Metadata.Annotations != nil {
		deployment.DisplayName = server.Metadata.Annotations[mcpDisplayNameAnnotation]
		deployment.ServerName = server.Metadata.Annotations[mcpCatalogServerAnnotation]
		deployment.RegistryServer = server.Metadata.Annotations[mcpRegistryServerAnnotation]
		deployment.RegistryVersion = server.Metadata.Annotations[mcpRegistryVersionAnnotation]
	}

	if server.Spec.Source.ContainerImage != nil {
		deployment.Image = server.Spec.Source.ContainerImage.Ref
	}

	specBody := models.McpSpecBody{Config: &server.Spec.Config}
	if server.Spec.Runtime != nil {
		specBody.Runtime = server.Spec.Runtime
	}
	deployment.YAML = marshalSpecToYAML(specBody)

	if server.Spec.Gateway != nil {
		deployment.Gateway = &models.McpDeploymentGateway{
			Provider:  server.Spec.Gateway.Provider,
			ConfigRef: server.Spec.Gateway.ConfigRef,
		}
	}

	deployment.Conditions = extractMcpServerConditions(obj)
	deployment.Address = extractMcpServerAddress(obj)

	return deployment, nil
}

func buildMcpDeploymentPatch(req models.McpDeploymentUpdateRequest) (map[string]interface{}, error) {
	patch := map[string]interface{}{}

	if req.DisplayName != nil || req.ServerName != nil || req.RegistryServer != nil || req.RegistryVersion != nil {
		annotations := map[string]interface{}{}
		if req.DisplayName != nil {
			annotations[mcpDisplayNameAnnotation] = *req.DisplayName
		}
		if req.ServerName != nil {
			annotations[mcpCatalogServerAnnotation] = *req.ServerName
		}
		if req.RegistryServer != nil {
			annotations[mcpRegistryServerAnnotation] = *req.RegistryServer
		}
		if req.RegistryVersion != nil {
			annotations[mcpRegistryVersionAnnotation] = *req.RegistryVersion
		}
		patch["metadata"] = map[string]interface{}{
			"annotations": annotations,
		}
	}

	specPatch := map[string]interface{}{}

	if req.Image != nil {
		specPatch["source"] = map[string]interface{}{
			"type": "ContainerImage",
			"containerImage": map[string]interface{}{
				"ref": *req.Image,
			},
		}
	}

	if req.YAML != nil {
		if *req.YAML == "" {
			specPatch["config"] = map[string]interface{}{
				"port":      defaultMcpPort,
				"path":      nil,
				"arguments": nil,
				"env":       nil,
				"envFrom":   nil,
				"storage":   nil,
			}
			specPatch["runtime"] = nil
		} else {
			spec, err := parseSpecYAML(*req.YAML)
			if err != nil {
				return nil, fmt.Errorf("%w: invalid configuration YAML: %v", ErrMcpDeploymentValidation, err)
			}

			if spec.Config != nil {
				// A partial config YAML that omits port would otherwise serialize as
				// "port": 0 (Port has no `omitempty`) and, via JSON merge patch semantics,
				// overwrite the CR's real listening port with 0. Default it the same way
				// buildMcpServerFromCreateRequest does, instead of silently zeroing it out.
				if spec.Config.Port == 0 {
					spec.Config.Port = defaultMcpPort
				}
				configMap, err := runtime.DefaultUnstructuredConverter.ToUnstructured(spec.Config)
				if err != nil {
					return nil, fmt.Errorf("failed to convert config to patch: %w", err)
				}
				specPatch["config"] = configMap
			}

			if spec.Runtime != nil {
				runtimeMap, err := runtime.DefaultUnstructuredConverter.ToUnstructured(spec.Runtime)
				if err != nil {
					return nil, fmt.Errorf("failed to convert runtime to patch: %w", err)
				}
				specPatch["runtime"] = runtimeMap
			}
		}
	}

	if len(specPatch) > 0 {
		patch["spec"] = specPatch
	}

	return patch, nil
}

// parseSpecYAML unmarshals the frontend YAML into McpSpecBody.
// Expects config/runtime keys at the top level.
func parseSpecYAML(rawYAML string) (*models.McpSpecBody, error) {
	var generic map[string]interface{}
	if err := yaml.Unmarshal([]byte(rawYAML), &generic); err != nil {
		return nil, fmt.Errorf("failed to parse YAML: %w", err)
	}

	jsonBytes, err := json.Marshal(generic)
	if err != nil {
		return nil, fmt.Errorf("failed to convert YAML to JSON: %w", err)
	}

	var direct models.McpSpecBody
	if err := json.Unmarshal(jsonBytes, &direct); err != nil {
		return nil, fmt.Errorf("failed to parse spec: %w", err)
	}

	if direct.Config != nil || direct.Runtime != nil {
		return &direct, nil
	}

	return nil, fmt.Errorf("YAML must contain config or runtime")
}

func marshalSpecToYAML(spec models.McpSpecBody) string {
	jsonBytes, err := json.Marshal(spec)
	if err != nil {
		return ""
	}

	var generic map[string]interface{}
	if err := json.Unmarshal(jsonBytes, &generic); err != nil {
		return ""
	}

	yamlBytes, err := yaml.Marshal(generic)
	if err != nil {
		return ""
	}
	return string(yamlBytes)
}

func extractMcpServerConditions(obj unstructured.Unstructured) []models.McpDeploymentCondition {
	status, ok := obj.Object["status"].(map[string]interface{})
	if !ok {
		return []models.McpDeploymentCondition{}
	}

	condList, ok := status["conditions"].([]interface{})
	if !ok {
		return []models.McpDeploymentCondition{}
	}

	conditions := make([]models.McpDeploymentCondition, 0, len(condList))
	for _, item := range condList {
		c, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		conditions = append(conditions, models.McpDeploymentCondition{
			Type:               getString(c, "type"),
			Status:             getString(c, "status"),
			LastTransitionTime: getString(c, "lastTransitionTime"),
			Reason:             getString(c, "reason"),
			Message:            getString(c, "message"),
		})
	}

	return conditions
}

func extractMcpServerAddress(obj unstructured.Unstructured) *models.McpDeploymentAddress {
	status, ok := obj.Object["status"].(map[string]interface{})
	if !ok {
		return nil
	}
	addr, ok := status["address"].(map[string]interface{})
	if !ok {
		return nil
	}
	url := getString(addr, "url")
	if url == "" {
		return nil
	}
	return &models.McpDeploymentAddress{URL: url}
}
