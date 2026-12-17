package api

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	rbacv1 "k8s.io/api/rbac/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"k8s.io/client-go/kubernetes"

	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/branding"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/models"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
)

// metadataResponses records the kind of object in every response to a request that asks for
// metadata only.
type metadataResponses struct {
	mu    sync.Mutex
	kinds []string
}

type metadataRecorder struct {
	next http.RoundTripper
	log  *metadataResponses
}

func (m *metadataRecorder) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := m.next.RoundTrip(req)
	if err == nil && strings.Contains(req.Header.Get("Accept"), "as=PartialObjectMetadata") {
		m.log.mu.Lock()
		body, readErr := io.ReadAll(resp.Body)
		_ = resp.Body.Close()
		resp.Body = io.NopCloser(bytes.NewReader(body))
		var obj metav1.TypeMeta
		if readErr == nil && json.Unmarshal(body, &obj) == nil {
			m.log.kinds = append(m.log.kinds, obj.Kind)
		}
		m.log.mu.Unlock()
	}
	return resp, err
}

// The brand read works for a service account whose Role grants only get on the brand ConfigMap by
// name, as the portal's Role will, and the version check comes back as metadata, not the ConfigMap.
func TestBrandReadWithANameScopedRole(t *testing.T) {
	ctx := context.Background()
	_, namespace := serviceAccountDynamicClient(t, []rbacv1.PolicyRule{{
		APIGroups:     []string{""},
		Resources:     []string{"configmaps"},
		ResourceNames: []string{branding.ConfigMapName},
		Verbs:         []string{"get"},
	}})
	admin, err := kubernetes.NewForConfig(testEnvInstance.Config)
	require.NoError(t, err)
	cms := admin.CoreV1().ConfigMaps(namespace)
	_, err = cms.Create(ctx, brandCM(""), metav1.CreateOptions{})
	require.NoError(t, err)
	_, err = cms.Create(ctx, &corev1.ConfigMap{ObjectMeta: metav1.ObjectMeta{Name: "other"}}, metav1.CreateOptions{})
	require.NoError(t, err)

	log := &metadataResponses{}
	cfg := impersonateServiceAccount(namespace, "rhaii-dashboard")
	cfg.Wrap(func(rt http.RoundTripper) http.RoundTripper { return &metadataRecorder{next: rt, log: log} })
	sa, err := kubernetes.NewForConfig(cfg)
	require.NoError(t, err)
	_, err = sa.CoreV1().ConfigMaps(namespace).Get(ctx, "other", metav1.GetOptions{})
	require.True(t, k8serrors.IsForbidden(err), "the Role covers the brand ConfigMap only: %v", err)

	app := newTestApp(func(a *App) {
		a.config.BrandingUI = string(branding.UIPortal)
		a.repositories = repositories.NewRepositories(repositories.RepositoriesConfig{
			Platform: config.PlatformXKS, PlatformConfirmed: true, SAClientset: sa, Namespace: namespace,
		})
	})
	app.initBrand()
	t.Cleanup(func() { _ = app.Shutdown() })
	s := app.brand.current()
	assert.Equal(t, models.BrandingStateLive, s.status().State)
	require.NotNil(t, s.brand)
	assert.Equal(t, "Acme Model Portal", s.brand.Name)

	log.mu.Lock()
	defer log.mu.Unlock()
	require.Len(t, log.kinds, 1, "one version check")
	assert.Equal(t, "PartialObjectMetadata", log.kinds[0], "the API server sent metadata, not the ConfigMap")
}
