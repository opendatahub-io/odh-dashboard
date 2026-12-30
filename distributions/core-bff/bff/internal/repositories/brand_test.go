package repositories

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
)

// brandAPIServer behaves as a stub API server and logs each request; tests use that
// traffic to confirm the repository issues a single get-by-name for the ConfigMap.
type brandAPIServer struct {
	mu       sync.Mutex
	requests []*http.Request
	status   int
	body     string
}

func (s *brandAPIServer) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	s.requests = append(s.requests, r)
	status, body := s.status, s.body
	s.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write([]byte(body))
}

func newBrandRepoAgainst(t *testing.T, s *brandAPIServer) *BrandRepository {
	t.Helper()
	srv := httptest.NewServer(s)
	t.Cleanup(srv.Close)
	cs, err := kubernetes.NewForConfig(&rest.Config{Host: srv.URL})
	require.NoError(t, err)
	return NewBrandRepository(cs, nil, "dashboard-ns")
}

const notFoundStatus = `{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"NotFound","code":404}`

func TestBrandRepositoryVersionIsAMetadataOnlyGetByName(t *testing.T) {
	s := &brandAPIServer{status: http.StatusOK,
		body: `{"kind":"PartialObjectMetadata","apiVersion":"meta.k8s.io/v1","metadata":{"name":"dashboard-brand-default","resourceVersion":"42"}}`}
	repo := newBrandRepoAgainst(t, s)

	version, err := repo.Version(context.Background())
	require.NoError(t, err)
	assert.Equal(t, "42", version)

	require.Len(t, s.requests, 1)
	req := s.requests[0]
	assert.Equal(t, http.MethodGet, req.Method)
	assert.Equal(t, "/api/v1/namespaces/dashboard-ns/configmaps/dashboard-brand-default", req.URL.Path)
	assert.Empty(t, req.URL.RawQuery, "no watch, list or label selector")
	assert.Contains(t, req.Header.Get("Accept"), "as=PartialObjectMetadata")
}

func TestBrandRepositoryGetReadsTheOneConfigMap(t *testing.T) {
	s := &brandAPIServer{status: http.StatusOK,
		body: `{"kind":"ConfigMap","apiVersion":"v1","metadata":{"name":"dashboard-brand-default","resourceVersion":"7"},"data":{"productName":"Acme"}}`}
	repo := newBrandRepoAgainst(t, s)

	cm, err := repo.Get(context.Background())
	require.NoError(t, err)
	require.NotNil(t, cm)
	assert.Equal(t, "7", cm.ResourceVersion)
	assert.Equal(t, "Acme", cm.Data["productName"])
	require.Len(t, s.requests, 1)
	assert.Equal(t, "/api/v1/namespaces/dashboard-ns/configmaps/dashboard-brand-default", s.requests[0].URL.Path)
}

func TestBrandRepositoryMissingConfigMap(t *testing.T) {
	s := &brandAPIServer{status: http.StatusNotFound, body: notFoundStatus}
	repo := newBrandRepoAgainst(t, s)

	version, err := repo.Version(context.Background())
	require.NoError(t, err)
	assert.Empty(t, version)
	cm, err := repo.Get(context.Background())
	require.NoError(t, err)
	assert.Nil(t, cm)
}

func TestBrandRepositoryReadErrors(t *testing.T) {
	s := &brandAPIServer{status: http.StatusForbidden,
		body: `{"kind":"Status","apiVersion":"v1","status":"Failure","reason":"Forbidden","code":403}`}
	repo := newBrandRepoAgainst(t, s)

	_, err := repo.Version(context.Background())
	assert.Error(t, err)
	_, err = repo.Get(context.Background())
	assert.Error(t, err)

	_, err = NewBrandRepository(nil, nil, "ns").Version(context.Background())
	assert.ErrorIs(t, err, errNoServiceAccountClient)
	_, err = NewBrandRepository(nil, nil, "ns").Get(context.Background())
	assert.ErrorIs(t, err, errNoServiceAccountClient)
}
