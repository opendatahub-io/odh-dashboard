package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"
)

// BrandChangedAtAnnotation holds the time of the last save or reset of the brand from the settings API,
// in RFC 3339 UTC.
const BrandChangedAtAnnotation = "dashboard.opendatahub.io/branding-changed-at"

// partialMetadataAccept is the Accept value that limits the API response to object metadata, excluding data.
const partialMetadataAccept = "application/json;as=PartialObjectMetadata;g=meta.k8s.io;v=v1,application/json"

var errNoServiceAccountClient = errors.New("service account clientset not available")

// BrandRepository fetches branding.ConfigMapName—the brand ConfigMap in the dashboard namespace—using the
// service account. Lookups are direct by name; listing, watches, and caches are not used.
type BrandRepository struct {
	saClientset kubernetes.Interface
	namespace   string
}

// NewBrandRepository wires a BrandRepository to the brand ConfigMap living in namespace.
func NewBrandRepository(saClientset kubernetes.Interface, namespace string) *BrandRepository {
	return &BrandRepository{saClientset: saClientset, namespace: namespace}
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
