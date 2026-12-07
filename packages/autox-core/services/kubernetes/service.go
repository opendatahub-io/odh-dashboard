package kubernetes

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sync"

	v1 "k8s.io/api/core/v1"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

// Client defines the contract for Kubernetes operations.
//
// Security: Identity is REQUIRED for all operations and must be stored in the context
// via ContextWithIdentity before calling any method. Missing identity is rejected to
// prevent privilege escalation and ensure RBAC enforcement.
//
// Identity behavior by implementation:
//   - internalClient: Creates impersonated clients scoped to user's RBAC permissions.
//   - tokenClient: Uses token from identity for bearer authentication.
//
// Always inject identity into context via middleware (InjectRequestIdentity).
type Client interface {
	// Generic resource operations
	ListResources(ctx context.Context, gvr schema.GroupVersionResource, namespace string) (*unstructured.UnstructuredList, error)
	GetResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error)
	CreateResource(ctx context.Context, gvr schema.GroupVersionResource, namespace string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error)
	PatchResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string, patchType types.PatchType, patchData []byte) (*unstructured.Unstructured, error)

	// Deployment operations
	PatchDeployment(ctx context.Context, namespace, name string, patchType types.PatchType, patchData []byte) error

	// Common resource operations
	GetNamespaces(ctx context.Context) ([]v1.Namespace, error)
	GetPods(ctx context.Context, namespace string) (*v1.PodList, error)
	GetSecrets(ctx context.Context, namespace string) ([]v1.Secret, error)
	GetSecret(ctx context.Context, namespace, secretName string) (*v1.Secret, error)

	// User identity and permissions
	GetUser(ctx context.Context) (string, error)
	IsClusterAdmin(ctx context.Context) (bool, error)
	CanAccessResource(ctx context.Context, namespace, verb, group, resource, name string) (bool, error)

	// DiscoverResourceGVR discovers the preferred API version for a custom resource
	// by trying known versions in preference order (newer to older).
	// Returns the first working GroupVersionResource or an error if none are available.
	DiscoverResourceGVR(ctx context.Context, group, resource, namespace string, knownVersions []string) (schema.GroupVersionResource, error)
}

// Service defines the public contract for the Kubernetes service layer.
// Consumers should depend on this interface to enable mock substitution in tests.
type Service interface {
	GetNamespaces(ctx context.Context) ([]v1.Namespace, error)
	GetNamespaceInfos(ctx context.Context) ([]NamespaceInfo, error)
	GetAccessibleNamespaces(ctx context.Context) ([]v1.Namespace, error)
	GetAccessibleNamespaceInfos(ctx context.Context) ([]NamespaceInfo, error)
	GetPods(ctx context.Context, namespace string) (*v1.PodList, error)
	GetSecrets(ctx context.Context, namespace string) ([]v1.Secret, error)
	GetSecretInfos(ctx context.Context, namespace string) ([]SecretInfo, error)
	GetSecret(ctx context.Context, namespace, secretName string) (*v1.Secret, error)
	GetUser(ctx context.Context) (string, error)
	IsClusterAdmin(ctx context.Context) (bool, error)
	GetUserInfo(ctx context.Context) (*UserInfo, error)
	CanAccessResource(ctx context.Context, namespace, verb, group, resource, name string) (bool, error)
	ListResources(ctx context.Context, gvr schema.GroupVersionResource, namespace string) (*unstructured.UnstructuredList, error)
	GetResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error)
	CreateResource(ctx context.Context, gvr schema.GroupVersionResource, namespace string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error)
	PatchResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string, patchType types.PatchType, patchData []byte) (*unstructured.Unstructured, error)
	PatchDeployment(ctx context.Context, namespace, name string, patchType types.PatchType, patchData []byte) error
	DiscoverResourceGVR(ctx context.Context, group, resource, namespace string, knownVersions []string) (schema.GroupVersionResource, error)
}

type ServiceConfig struct {
	Logger *slog.Logger
}

type service struct {
	Client             Client
	Logger             *slog.Logger
	leaseObservationMu sync.Mutex
	leaseObservations  map[string]leaseObservation
}

var secretResourceGVR = schema.GroupVersionResource{Version: "v1", Resource: "secrets"}

// Compile-time interface check.
var _ Service = (*service)(nil)

func NewService(cfg ServiceConfig, client Client) Service {
	return &service{
		Client: client,
		Logger: cfg.Logger,
	}
}

// --- Namespaces ---

func (s *service) GetNamespaces(ctx context.Context) ([]v1.Namespace, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("fetching namespaces")

	namespaces, err := s.Client.GetNamespaces(ctx)
	if err != nil {
		s.Logger.Error("failed to get namespaces", "error", err)
		return nil, TranslateK8sError(err, "namespaces", "list")
	}

	return namespaces, nil
}

// GetNamespaceInfos retrieves namespaces with display names.
// Does NOT perform permission filtering — use GetAccessibleNamespaceInfos for that.
func (s *service) GetNamespaceInfos(ctx context.Context) ([]NamespaceInfo, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("fetching namespace infos")

	namespaces, err := s.Client.GetNamespaces(ctx)
	if err != nil {
		s.Logger.Error("failed to get namespaces", "error", err)
		return nil, TranslateK8sError(err, "namespaces", "list")
	}

	return mapNamespacesToInfos(namespaces), nil
}

// GetAccessibleNamespaces returns namespaces the user can access.
func (s *service) GetAccessibleNamespaces(ctx context.Context) ([]v1.Namespace, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Debug("fetching accessible namespaces")

	// Skip per-namespace SSAR checks for cluster admins — they can access everything.
	// This avoids N+1 API calls (one SSAR per namespace).
	isAdmin, err := s.Client.IsClusterAdmin(ctx)
	if err == nil && isAdmin {
		logger.Debug("user is cluster admin, returning all namespaces")
		namespaces, err := s.Client.GetNamespaces(ctx)
		if err != nil {
			return nil, TranslateK8sError(err, "namespaces", "list")
		}
		return namespaces, nil
	}

	namespaces, err := s.Client.GetNamespaces(ctx)
	if err != nil {
		s.Logger.Error("failed to get namespaces", "error", err)
		return nil, TranslateK8sError(err, "namespaces", "list")
	}

	// Filter by per-namespace SSAR check
	allowed := make([]v1.Namespace, 0)
	for _, ns := range namespaces {
		canAccess, err := s.Client.CanAccessResource(ctx, ns.Name, "get", "", "namespaces", "")
		if err != nil {
			s.Logger.Warn("failed to check namespace access", "namespace", ns.Name, "error", err)
			continue
		}
		if canAccess {
			allowed = append(allowed, ns)
		}
	}

	logger.Info("filtered namespaces by permission", "total", len(namespaces), "accessible", len(allowed))
	return allowed, nil
}

// GetAccessibleNamespaceInfos returns namespaces the user can access with display names.
func (s *service) GetAccessibleNamespaceInfos(ctx context.Context) ([]NamespaceInfo, error) {
	namespaces, err := s.GetAccessibleNamespaces(ctx)
	if err != nil {
		return nil, err
	}
	return mapNamespacesToInfos(namespaces), nil
}

// --- Pods ---

func (s *service) GetPods(ctx context.Context, namespace string) (*v1.PodList, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("fetching pods", "namespace", namespace)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}

	pods, err := s.Client.GetPods(ctx, namespace)
	if err != nil {
		s.Logger.Error("failed to get pods", "namespace", namespace, "error", err)
		return nil, TranslateK8sError(err, "pods", "list")
	}

	return pods, nil
}

// --- Secrets ---

func (s *service) GetSecrets(ctx context.Context, namespace string) ([]v1.Secret, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("fetching secrets", "namespace", namespace)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}

	secrets, err := s.Client.GetSecrets(ctx, namespace)
	if err != nil {
		s.Logger.Error("failed to get secrets", "namespace", namespace, "error", err)
		return nil, TranslateK8sError(err, "secrets", "list")
	}

	return secrets, nil
}

// GetSecretInfos retrieves all secrets from a namespace with raw key data.
// Filtering and redaction are the responsibility of the caller.
func (s *service) GetSecretInfos(ctx context.Context, namespace string) ([]SecretInfo, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("fetching secret infos", "namespace", namespace)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}

	secrets, err := s.Client.GetSecrets(ctx, namespace)
	if err != nil {
		s.Logger.Error("failed to get secrets", "namespace", namespace, "error", err)
		return nil, TranslateK8sError(err, "secrets", "list")
	}

	secretInfos := make([]SecretInfo, 0, len(secrets))
	for _, secret := range secrets {
		var responseType string
		if annotationType, hasAnnotation := secret.Annotations["opendatahub.io/connection-type"]; hasAnnotation && annotationType != "" {
			responseType = annotationType
		}

		secretInfos = append(secretInfos, SecretInfo{
			UUID:        string(secret.UID),
			Name:        secret.Name,
			Type:        responseType,
			Data:        buildKeysMap(secret),
			DisplayName: secret.Annotations["openshift.io/display-name"],
			Description: secret.Annotations["openshift.io/description"],
			Annotations: secret.Annotations,
		})
	}

	return secretInfos, nil
}

func (s *service) GetSecret(ctx context.Context, namespace, secretName string) (*v1.Secret, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Debug("fetching secret", "namespace", namespace, "secretName", secretName)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}
	if err := ValidateResourceName("secret", secretName); err != nil {
		s.Logger.Error("invalid secret name", "error", err)
		return nil, err
	}

	secret, err := s.Client.GetSecret(ctx, namespace, secretName)
	if err != nil {
		s.Logger.Error("failed to get secret", "namespace", namespace, "secretName", secretName, "error", err)
		return nil, TranslateK8sError(err, "secret", "get")
	}

	return secret, nil
}

// UpsertSecret creates a Secret when it does not exist or replaces its
// user-managed fields with a merge patch when it does. When
// expectedResourceVersion is non-nil, the operation is guarded by that
// resourceVersion (an empty value means the caller expects the Secret to be
// absent). This keeps product-specific Secret rotation logic on top of a
// reusable, namespace-scoped Kubernetes capability.
func UpsertSecret(
	ctx context.Context,
	service Service,
	namespace string,
	secret *v1.Secret,
	expectedResourceVersion *string,
) (*v1.Secret, error) {
	if secret == nil {
		return nil, fmt.Errorf("%w: Secret must not be nil", ErrInvalid)
	}
	if secret.Name == "" {
		return nil, fmt.Errorf("%w: Secret name must not be empty", ErrInvalid)
	}

	current, err := service.GetSecret(ctx, namespace, secret.Name)
	if err != nil && !errors.Is(err, ErrNotFound) {
		return nil, err
	}
	if errors.Is(err, ErrNotFound) {
		current = nil
	}

	if expectedResourceVersion != nil {
		expected := *expectedResourceVersion
		if current == nil {
			if expected != "" {
				return nil, fmt.Errorf("%w: expected Secret %q resourceVersion %q, but it was not found", ErrConflict, secret.Name, expected)
			}
		} else if current.ResourceVersion != expected {
			return nil, fmt.Errorf("%w: Secret %q changed from resourceVersion %q to %q", ErrConflict, secret.Name, expected, current.ResourceVersion)
		}
	}

	desired := secret.DeepCopy()
	desired.Namespace = namespace
	desired.TypeMeta = metav1.TypeMeta{APIVersion: "v1", Kind: "Secret"}
	if current == nil {
		object, err := secretToUnstructured(desired)
		if err != nil {
			return nil, err
		}
		created, err := service.CreateResource(ctx, secretResourceGVR, namespace, object)
		if err != nil {
			return nil, err
		}
		return unstructuredToSecret(created)
	}

	annotations := current.Annotations
	if desired.Annotations != nil {
		annotations = desired.Annotations
	}
	labels := current.Labels
	if desired.Labels != nil {
		labels = desired.Labels
	}
	metadataPatch := map[string]interface{}{
		"annotations":     stringMapMergePatch(current.Annotations, annotations),
		"labels":          stringMapMergePatch(current.Labels, labels),
		"resourceVersion": current.ResourceVersion,
	}
	if desired.OwnerReferences != nil {
		metadataPatch["ownerReferences"] = desired.OwnerReferences
	}
	patch := map[string]interface{}{"metadata": metadataPatch}
	if desired.Type != "" {
		patch["type"] = desired.Type
	}
	if desiredData, replaceData := secretDataForUpdate(desired); replaceData {
		patch["data"] = secretDataMergePatch(current.Data, desiredData)
	}
	if desired.Immutable != nil {
		patch["immutable"] = desired.Immutable
	}
	patchData, err := json.Marshal(patch)
	if err != nil {
		return nil, fmt.Errorf("%w: encode Secret patch: %v", ErrInvalid, err)
	}
	patched, err := service.PatchResource(
		ctx,
		secretResourceGVR,
		namespace,
		secret.Name,
		types.MergePatchType,
		patchData,
	)
	if err != nil {
		return nil, err
	}
	return unstructuredToSecret(patched)
}

func stringMapMergePatch(current, desired map[string]string) map[string]interface{} {
	patch := make(map[string]interface{}, len(desired))
	for key, value := range desired {
		patch[key] = value
	}
	for key := range current {
		if _, ok := desired[key]; !ok {
			patch[key] = nil
		}
	}
	return patch
}

func secretDataMergePatch(current, desired map[string][]byte) interface{} {
	if desired == nil {
		return nil
	}
	patch := make(map[string]interface{}, len(desired))
	for key, value := range desired {
		patch[key] = base64.StdEncoding.EncodeToString(value)
	}
	for key := range current {
		if _, ok := desired[key]; !ok {
			patch[key] = nil
		}
	}
	return patch
}

func secretDataForUpdate(secret *v1.Secret) (map[string][]byte, bool) {
	if secret.Data == nil && secret.StringData == nil {
		return nil, false
	}
	desired := make(map[string][]byte, len(secret.Data)+len(secret.StringData))
	for key, value := range secret.Data {
		desired[key] = append([]byte(nil), value...)
	}
	for key, value := range secret.StringData {
		desired[key] = []byte(value)
	}
	return desired, true
}

func secretToUnstructured(secret *v1.Secret) (*unstructured.Unstructured, error) {
	payload, err := json.Marshal(secret)
	if err != nil {
		return nil, fmt.Errorf("%w: encode Secret: %v", ErrInvalid, err)
	}
	var object map[string]interface{}
	if err := json.Unmarshal(payload, &object); err != nil {
		return nil, fmt.Errorf("%w: decode Secret: %v", ErrInvalid, err)
	}
	return &unstructured.Unstructured{Object: object}, nil
}

func unstructuredToSecret(object *unstructured.Unstructured) (*v1.Secret, error) {
	if object == nil {
		return nil, fmt.Errorf("%w: Kubernetes returned an empty Secret", ErrInvalid)
	}
	payload, err := json.Marshal(object.Object)
	if err != nil {
		return nil, fmt.Errorf("%w: encode returned Secret: %v", ErrInvalid, err)
	}
	var secret v1.Secret
	if err := json.Unmarshal(payload, &secret); err != nil {
		return nil, fmt.Errorf("%w: decode returned Secret: %v", ErrInvalid, err)
	}
	return &secret, nil
}

// --- User & Auth ---

func (s *service) GetUser(ctx context.Context) (string, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("getting user identity")

	user, err := s.Client.GetUser(ctx)
	if err != nil {
		s.Logger.Error("failed to get user identity", "error", err)
		return "", TranslateK8sError(err, "user", "get")
	}

	return user, nil
}

func (s *service) IsClusterAdmin(ctx context.Context) (bool, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("checking cluster admin status")

	isAdmin, err := s.Client.IsClusterAdmin(ctx)
	if err != nil {
		s.Logger.Error("failed to check cluster admin status", "error", err)
		return false, TranslateK8sError(err, "user", "check admin status")
	}

	return isAdmin, nil
}

// GetUserInfo retrieves user identity and admin status in a single call.
// For service accounts, returns just the SA name (not the full system:serviceaccount:namespace:name format).
func (s *service) GetUserInfo(ctx context.Context) (*UserInfo, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("getting user info")

	username, err := s.Client.GetUser(ctx)
	if err != nil {
		s.Logger.Error("failed to get user identity", "error", err)
		return nil, TranslateK8sError(err, "user", "get")
	}

	isAdmin, err := s.Client.IsClusterAdmin(ctx)
	if err != nil {
		s.Logger.Error("failed to check cluster admin status", "error", err)
		return nil, TranslateK8sError(err, "user", "check admin status")
	}

	return &UserInfo{
		UserID:       extractServiceAccountName(username),
		ClusterAdmin: isAdmin,
	}, nil
}

func (s *service) CanAccessResource(ctx context.Context, namespace, verb, group, resource, name string) (bool, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Debug("checking resource access", "namespace", namespace, "verb", verb, "resource", resource)

	if namespace != "" {
		if err := ValidateNamespaceName(namespace); err != nil {
			s.Logger.Error("invalid namespace name", "error", err)
			return false, err
		}
	}

	canAccess, err := s.Client.CanAccessResource(ctx, namespace, verb, group, resource, name)
	if err != nil {
		s.Logger.Error("failed to check resource access", "namespace", namespace, "verb", verb, "resource", resource, "error", err)
		return false, TranslateK8sError(err, resource, verb)
	}

	return canAccess, nil
}

// --- Generic Resources ---

func (s *service) ListResources(ctx context.Context, gvr schema.GroupVersionResource, namespace string) (*unstructured.UnstructuredList, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("listing resources", "gvr", gvr, "namespace", namespace)

	if namespace != "" {
		if err := ValidateNamespaceName(namespace); err != nil {
			s.Logger.Error("invalid namespace name", "error", err)
			return nil, err
		}
	}

	resources, err := s.Client.ListResources(ctx, gvr, namespace)
	if err != nil {
		s.Logger.Error("failed to list resources", "gvr", gvr, "namespace", namespace, "error", err)
		return nil, TranslateK8sError(err, gvr.Resource, "list")
	}

	return resources, nil
}

func (s *service) GetResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) (*unstructured.Unstructured, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("getting resource", "gvr", gvr, "namespace", namespace, "name", name)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}
	if err := ValidateResourceName(gvr.Resource, name); err != nil {
		s.Logger.Error("invalid resource name", "error", err)
		return nil, err
	}

	resource, err := s.Client.GetResource(ctx, gvr, namespace, name)
	if err != nil {
		s.Logger.Error("failed to get resource", "gvr", gvr, "namespace", namespace, "name", name, "error", err)
		return nil, TranslateK8sError(err, gvr.Resource, "get")
	}

	return resource, nil
}

func (s *service) CreateResource(ctx context.Context, gvr schema.GroupVersionResource, namespace string, obj *unstructured.Unstructured) (*unstructured.Unstructured, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("creating resource", "gvr", gvr, "namespace", namespace, "name", obj.GetName())

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}
	if err := ValidateResourceName(gvr.Resource, obj.GetName()); err != nil {
		s.Logger.Error("invalid resource name", "error", err)
		return nil, err
	}

	resource, err := s.Client.CreateResource(ctx, gvr, namespace, obj)
	if err != nil {
		s.Logger.Error("failed to create resource", "gvr", gvr, "namespace", namespace, "name", obj.GetName(), "error", err)
		return nil, TranslateK8sError(err, gvr.Resource, "create")
	}

	return resource, nil
}

func (s *service) PatchResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string, patchType types.PatchType, patchData []byte) (*unstructured.Unstructured, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("patching resource", "gvr", gvr, "namespace", namespace, "name", name)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return nil, err
	}
	if err := ValidateResourceName(gvr.Resource, name); err != nil {
		s.Logger.Error("invalid resource name", "error", err)
		return nil, err
	}

	resource, err := s.Client.PatchResource(ctx, gvr, namespace, name, patchType, patchData)
	if err != nil {
		s.Logger.Error("failed to patch resource", "gvr", gvr, "namespace", namespace, "name", name, "error", err)
		return nil, TranslateK8sError(err, gvr.Resource, "patch")
	}

	return resource, nil
}

// ResourceDeleter is the optional generic delete capability. It is kept
// separate from Service/Client so adding delete support does not break
// downstream interface implementations.
type ResourceDeleter interface {
	DeleteResource(context.Context, schema.GroupVersionResource, string, string) error
}

func (s *service) DeleteResource(ctx context.Context, gvr schema.GroupVersionResource, namespace, name string) error {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("deleting resource", "gvr", gvr, "namespace", namespace, "name", name)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return err
	}
	if err := ValidateResourceName(gvr.Resource, name); err != nil {
		s.Logger.Error("invalid resource name", "error", err)
		return err
	}

	deleter, ok := s.Client.(ResourceDeleter)
	if !ok {
		return fmt.Errorf("%w: Kubernetes client does not support resource deletion", ErrInvalid)
	}
	if err := deleter.DeleteResource(ctx, gvr, namespace, name); err != nil {
		s.Logger.Error("failed to delete resource", "gvr", gvr, "namespace", namespace, "name", name, "error", err)
		return TranslateK8sError(err, gvr.Resource, "delete")
	}

	return nil
}

// DeleteResourceWithResourceVersion uses a Kubernetes precondition when the
// underlying client supports it, preventing a stale rollback from deleting a
// newer resource. Refuse to fall back to an unguarded delete when the caller
// explicitly requested the precondition.
func (s *service) DeleteResourceWithResourceVersion(
	ctx context.Context,
	gvr schema.GroupVersionResource,
	namespace,
	name,
	resourceVersion string,
) error {
	if err := ValidateNamespaceName(namespace); err != nil {
		return err
	}
	if err := ValidateResourceName(gvr.Resource, name); err != nil {
		return err
	}
	if deleter, ok := s.Client.(interface {
		DeleteResourceWithResourceVersion(context.Context, schema.GroupVersionResource, string, string, string) error
	}); ok {
		return TranslateK8sError(
			deleter.DeleteResourceWithResourceVersion(ctx, gvr, namespace, name, resourceVersion),
			gvr.Resource,
			"delete",
		)
	}
	return fmt.Errorf("%w: Kubernetes client does not support resource-version guarded deletion", ErrInvalid)
}

// DeleteResourceWithResourceVersion exposes the optional precondition-aware
// operation without expanding the shared Service interface used by consumers.
func DeleteResourceWithResourceVersion(
	ctx context.Context,
	service Service,
	gvr schema.GroupVersionResource,
	namespace,
	name,
	resourceVersion string,
) error {
	if deleter, ok := service.(interface {
		DeleteResourceWithResourceVersion(context.Context, schema.GroupVersionResource, string, string, string) error
	}); ok {
		return deleter.DeleteResourceWithResourceVersion(ctx, gvr, namespace, name, resourceVersion)
	}
	return fmt.Errorf("%w: Kubernetes service does not support resource-version guarded deletion", ErrInvalid)
}

// DeleteResource invokes the optional generic delete capability.
func DeleteResource(
	ctx context.Context,
	service Service,
	gvr schema.GroupVersionResource,
	namespace,
	name string,
) error {
	if deleter, ok := service.(ResourceDeleter); ok {
		return deleter.DeleteResource(ctx, gvr, namespace, name)
	}
	return fmt.Errorf("%w: Kubernetes service does not support resource deletion", ErrInvalid)
}

func (s *service) PatchDeployment(ctx context.Context, namespace, name string, patchType types.PatchType, patchData []byte) error {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("patching deployment", "namespace", namespace, "name", name)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return err
	}
	if err := ValidateResourceName("deployment", name); err != nil {
		s.Logger.Error("invalid deployment name", "error", err)
		return err
	}

	if err := s.Client.PatchDeployment(ctx, namespace, name, patchType, patchData); err != nil {
		s.Logger.Error("failed to patch deployment", "namespace", namespace, "name", name, "error", err)
		return TranslateK8sError(err, "deployment", "patch")
	}

	return nil
}

// --- Discovery ---

// DiscoverResourceGVR discovers the preferred API version for a custom resource
// by trying known versions in preference order (newer to older).
func (s *service) DiscoverResourceGVR(
	ctx context.Context,
	group, resource, namespace string,
	knownVersions []string,
) (schema.GroupVersionResource, error) {
	logger := s.loggerWithIdentity(ctx)
	logger.Info("discovering resource GVR",
		"group", group,
		"resource", resource,
		"namespace", namespace,
		"versions", knownVersions)

	if err := ValidateNamespaceName(namespace); err != nil {
		s.Logger.Error("invalid namespace name", "error", err)
		return schema.GroupVersionResource{}, err
	}

	if group == "" {
		s.Logger.Error("group cannot be empty")
		return schema.GroupVersionResource{}, &ValidationError{Field: "group", Message: "group cannot be empty"}
	}
	if resource == "" {
		s.Logger.Error("resource cannot be empty")
		return schema.GroupVersionResource{}, &ValidationError{Field: "resource", Message: "resource cannot be empty"}
	}
	if len(knownVersions) == 0 {
		s.Logger.Error("knownVersions cannot be empty")
		return schema.GroupVersionResource{}, &ValidationError{Field: "knownVersions", Message: "at least one version must be specified"}
	}

	gvr, err := s.Client.DiscoverResourceGVR(ctx, group, resource, namespace, knownVersions)
	if err != nil {
		s.Logger.Error("failed to discover GVR",
			"group", group,
			"resource", resource,
			"namespace", namespace,
			"error", err)
		return schema.GroupVersionResource{}, TranslateK8sError(err, resource, "discover")
	}

	s.Logger.Debug("discovered GVR",
		"group", group,
		"resource", resource,
		"version", gvr.Version,
		"namespace", namespace)

	return gvr, nil
}

// --- Internal ---

func (s *service) loggerWithIdentity(ctx context.Context) *slog.Logger {
	return LoggerWithIdentity(ctx, s.Logger)
}

// LoggerWithIdentity returns logger enriched with the user from context.
// In user_token auth mode, UserID is empty so a short token hash is used as
// a correlation ID instead (deterministic, non-reversible, safe to log).
// Falls back to the base logger silently if identity is not in context
// (expected on paths that skip identity injection, e.g. healthcheck).
func LoggerWithIdentity(ctx context.Context, logger *slog.Logger) *slog.Logger {
	identity, err := IdentityFromContext(ctx)
	if err != nil {
		return logger
	}
	if identity.UserID != "" {
		return logger.With("user", identity.UserID)
	}
	if identity.Token != "" {
		sum := sha256.Sum256([]byte(identity.Token))
		return logger.With("user", fmt.Sprintf("token:%x", sum[:4]))
	}
	return logger
}
