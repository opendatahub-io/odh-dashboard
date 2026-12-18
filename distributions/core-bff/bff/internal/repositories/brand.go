package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	authv1 "k8s.io/api/authorization/v1"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

// BrandChangedAtAnnotation holds the time of the last save or reset of the brand from the settings API,
// in RFC 3339 UTC.
const BrandChangedAtAnnotation = "dashboard.opendatahub.io/branding-changed-at"

// BrandFieldManager is the field manager of the settings API's writes to the brand ConfigMap.
const BrandFieldManager = "odh-dashboard"

// partialMetadataAccept is the Accept value that limits the API response to object metadata, excluding data.
const partialMetadataAccept = "application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1,application/json"

var errNoServiceAccountClient = errors.New("service account clientset not available")

// BrandRepository fetches branding.ConfigMapName—the brand ConfigMap in the dashboard namespace—using the
// service account. Lookups are direct by name; listing, watches, and caches are not used. The service
// account also creates the ConfigMap empty when a save finds it missing (CreateEmpty), after the
// caller's access review (CallerMayUpdate); brand content is written only by Update, with the
// caller's credentials.
type BrandRepository struct {
	saClientset kubernetes.Interface
	caller      clientSource
	namespace   string
	now         func() time.Time
}

// NewBrandRepository wires a BrandRepository to the brand ConfigMap living in namespace. caller
// resolves the clients of the request's caller for writes; without it every write fails.
func NewBrandRepository(saClientset kubernetes.Interface, caller CallerClientsFunc, namespace string) *BrandRepository {
	return &BrandRepository{
		saClientset: saClientset,
		caller:      clientSource{policy: CredentialPolicyCaller, caller: caller},
		namespace:   namespace,
		now:         time.Now,
	}
}

// Version issues a metadata-only GET against the brand ConfigMap and yields its resourceVersion, or ""
// if that ConfigMap is missing.
func (r *BrandRepository) Version(ctx context.Context) (string, error) {
	if r.saClientset == nil {
		return "", errNoServiceAccountClient
	}
	raw, err := r.saClientset.CoreV1().RESTClient().Get().
		Namespace(r.namespace).Resource("configmaps").Name(branding.ConfigMapName).
		SetHeader("Accept", partialMetadataAccept).
		Do(ctx).Raw()
	if k8serrors.IsNotFound(err) {
		return "", nil
	}
	if err != nil {
		return "", fmt.Errorf("get ConfigMap %s metadata: %w", branding.ConfigMapName, err)
	}
	var meta metav1.PartialObjectMetadata
	if err := json.Unmarshal(raw, &meta); err != nil {
		return "", fmt.Errorf("decode ConfigMap %s metadata: %w", branding.ConfigMapName, err)
	}
	return meta.ResourceVersion, nil
}

// Get loads the brand ConfigMap and yields nil when no such object is present.
func (r *BrandRepository) Get(ctx context.Context) (*corev1.ConfigMap, error) {
	if r.saClientset == nil {
		return nil, errNoServiceAccountClient
	}
	cm, err := getConfigMap(ctx, r.saClientset, r.namespace, branding.ConfigMapName)
	if err != nil {
		return nil, fmt.Errorf("get ConfigMap %s: %w", branding.ConfigMapName, err)
	}
	return cm, nil
}

// CallerMayUpdate asks the API server, with the caller's credentials, whether the caller may
// update the brand ConfigMap: one SelfSubjectAccessReview for update on configmaps, with the brand
// ConfigMap's name, in its namespace. A save to a missing ConfigMap asks it before CreateEmpty,
// because RBAC cannot limit create to one name and the brand content then comes with the caller's
// update. The answer is status.allowed, also when evaluationError is set, as for every access
// review in core-bff (cluster_settings_authz.go). An error means there is no answer: the caller's
// clients are unavailable or the review call failed.
func (r *BrandRepository) CallerMayUpdate(ctx context.Context) (bool, error) {
	typed, err := r.caller.typed(ctx)
	if err != nil {
		return false, err
	}
	ctx, cancel := context.WithTimeout(ctx, accessReviewTimeout)
	defer cancel()
	review := &authv1.SelfSubjectAccessReview{
		Spec: authv1.SelfSubjectAccessReviewSpec{
			ResourceAttributes: &authv1.ResourceAttributes{
				Namespace: r.namespace,
				Resource:  "configmaps",
				Verb:      "update",
				Name:      branding.ConfigMapName,
			},
		},
	}
	resp, err := typed.AuthorizationV1().SelfSubjectAccessReviews().Create(ctx, review, metav1.CreateOptions{})
	if err != nil {
		return false, fmt.Errorf("access review for update of ConfigMap %s: %w", branding.ConfigMapName, err)
	}
	return resp.Status.Allowed, nil
}

// CreateEmpty creates the brand ConfigMap with the service account, with only its name and
// namespace: no labels, annotations, owner reference, data or binaryData. The name and namespace
// are this repository's constants; nothing from a request reaches the create. The API server
// answers AlreadyExists when the ConfigMap exists, which the caller reports as a conflict.
func (r *BrandRepository) CreateEmpty(ctx context.Context) (*corev1.ConfigMap, error) {
	if r.saClientset == nil {
		return nil, errNoServiceAccountClient
	}
	empty := &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: branding.ConfigMapName, Namespace: r.namespace}}
	created, err := r.saClientset.CoreV1().ConfigMaps(r.namespace).Create(ctx, empty, metav1.CreateOptions{})
	if err != nil {
		return nil, fmt.Errorf("create ConfigMap %s: %w", branding.ConfigMapName, err)
	}
	return created, nil
}

// Update writes cm, the brand ConfigMap as read with its resourceVersion and with new data and
// binaryData, with the caller's credentials only: there is no service-account fallback, and it
// never creates the ConfigMap. The API server refuses the write with Conflict when the stored
// resourceVersion moved, NotFound when the ConfigMap is gone, and Forbidden when the caller may
// not update it. It sets BrandChangedAtAnnotation to the write time in RFC 3339 UTC; labels and
// other annotations stay as read.
func (r *BrandRepository) Update(ctx context.Context, cm *corev1.ConfigMap) (*corev1.ConfigMap, error) {
	typed, err := r.caller.typed(ctx)
	if err != nil {
		return nil, err
	}
	out := cm.DeepCopy()
	out.Name, out.Namespace = branding.ConfigMapName, r.namespace
	if out.Annotations == nil {
		out.Annotations = map[string]string{}
	}
	out.Annotations[BrandChangedAtAnnotation] = r.now().UTC().Format(time.RFC3339)
	saved, err := typed.CoreV1().ConfigMaps(r.namespace).Update(ctx, out, metav1.UpdateOptions{FieldManager: BrandFieldManager})
	if err != nil {
		return nil, fmt.Errorf("update ConfigMap %s: %w", branding.ConfigMapName, err)
	}
	return saved, nil
}
