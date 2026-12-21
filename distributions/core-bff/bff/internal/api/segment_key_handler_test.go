package api

import (
	"bytes"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	k8s "github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/integrations/kubernetes/k8mocks"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	k8serrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/kubernetes/fake"
	k8stesting "k8s.io/client-go/testing"
)

func TestGetSegmentKey(t *testing.T) {
	const namespace = "dashboard-workload"
	const key = "example-browser-write-key"
	const configMap = "odh-segment-key-config"

	sa := fake.NewSimpleClientset()
	var logs bytes.Buffer
	app := newTestApp(func(a *App) {
		a.config.PlatformType = config.PlatformXKS
		a.config.Namespace = namespace
		a.config.WorkbenchNamespace = "workbenches"
		a.logger = slog.New(slog.NewTextHandler(&logs, nil))
		a.repositories = repositories.NewRepositories(repositories.RepositoriesConfig{
			Platform:          config.PlatformXKS,
			PlatformConfirmed: true,
			SAClientset:       sa,
		})
	})
	router := httprouter.New()
	app.registerConfigRoutes(router)
	user := k8mocks.DefaultTestUsers[1]
	request := func(authenticated bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, SegmentKeyPath, nil)
		if authenticated {
			req = reqWithIdentity(req, &k8s.RequestIdentity{
				UserID: user.UserName,
				Groups: user.Groups,
				Token:  k8s.NewBearerToken(user.Token),
			})
		}
		rr := httptest.NewRecorder()
		router.ServeHTTP(rr, req)
		return rr
	}
	assert.Equal(t, http.StatusUnauthorized, request(false).Code)
	app.config.PlatformType = config.PlatformOpenShift
	assert.Equal(t, http.StatusNotFound, request(true).Code)
	app.config.PlatformType = config.PlatformXKS
	require.Empty(t, sa.Actions())

	var data map[string]string
	var readErr error
	sa.PrependReactor("get", "configmaps", func(action k8stesting.Action) (bool, runtime.Object, error) {
		assert.Equal(t, namespace, action.GetNamespace())
		assert.Equal(t, configMap, action.(k8stesting.GetAction).GetName())
		return true, &corev1.ConfigMap{Data: data}, readErr
	})
	for _, tc := range []struct {
		name       string
		data       map[string]string
		key        string
		err        error
		wantBody   string
		diagnostic bool
	}{
		{name: "enabled", data: map[string]string{"segmentKeyEnabled": "true"}, key: key, wantBody: `{"enabled":true,"segmentKey":"` + key + `"}`},
		{name: "live flag change", data: map[string]string{"segmentKeyEnabled": "false"}, key: key},
		{name: "case sensitive", data: map[string]string{"segmentKeyEnabled": "True"}, key: key},
		{name: "missing flag", key: key},
		{name: "missing ConfigMap", key: key, err: k8serrors.NewNotFound(corev1.Resource("configmaps"), configMap)},
		{name: "missing key", data: map[string]string{"segmentKeyEnabled": "true"}},
		{name: "blank key", data: map[string]string{"segmentKeyEnabled": "true"}, key: " \t"},
		{name: "read failure", key: key, err: errors.New("sensitive upstream diagnostic"), diagnostic: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			sa.ClearActions()
			logs.Reset()
			data, readErr, app.config.SegmentKey = tc.data, tc.err, tc.key
			rr := request(true)
			require.Equal(t, http.StatusOK, rr.Code)
			wantBody := tc.wantBody
			if wantBody == "" {
				wantBody = `{"enabled":false}`
			}
			assert.JSONEq(t, wantBody, rr.Body.String())
			assert.Equal(t, "no-store", rr.Header().Get("Cache-Control"))
			require.Len(t, sa.Actions(), 1)
			assert.True(t, sa.Actions()[0].Matches("get", "configmaps"))
			assert.Equal(t, tc.diagnostic, bytes.Contains(logs.Bytes(), []byte("unable to read tracking opt-in ConfigMap")))
			assert.NotContains(t, logs.String(), key)
			assert.NotContains(t, logs.String(), "sensitive upstream diagnostic")
		})
	}
}
