package handlers

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/stretchr/testify/assert"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/runtime/schema"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/constants"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

const (
	testSettingsKind redhatrepos.McpDeployConfigMapKind = "settings"
	testCacheKind    redhatrepos.McpDeployConfigMapKind = "cache"
)

var testConfigMapTexts = mcpDeployConfigMapTexts{
	kind:       testSettingsKind,
	reason:     "This MCP server keeps its settings in a ConfigMap.",
	nameTaken:  "The name of the settings ConfigMap is taken.",
	notCreated: "The settings ConfigMap could not be created.",
	serverKept: "Delete the MCP server before you deploy again.",
}

var testCacheTexts = mcpDeployConfigMapTexts{
	kind:       testCacheKind,
	reason:     "This MCP server keeps its cache in a ConfigMap.",
	notCreated: `The cache ConfigMap "{name}" could not be created.`,
	serverKept: `Delete the MCP server and look at the ConfigMap "{name}" before you deploy again.`,
}

const testSettingsForbidden = "You don't have permission to create ConfigMaps in this project. This MCP server keeps its settings in a ConfigMap."

func testConfigMapError(kind redhatrepos.McpDeployConfigMapKind, cause error) error {
	return &redhatrepos.McpDeployConfigMapError{Kind: kind, Name: "weather-" + string(kind), Cause: cause}
}

func TestMcpDeployConfigMapKindsForbidden(t *testing.T) {
	assert.Equal(t, testSettingsForbidden, mcpDeployConfigMapKinds{testConfigMapTexts}.forbidden())
	assert.Equal(t,
		"You don't have permission to create ConfigMaps in this project. This MCP server keeps its cache in a ConfigMap. This MCP server keeps its settings in a ConfigMap.",
		mcpDeployConfigMapKinds{testCacheTexts, testConfigMapTexts}.forbidden(),
		"one reason for each kind, in the order of the list")
}

func TestMcpDeployConfigMapKindsFor(t *testing.T) {
	refused := errors.New("refused")
	both := mcpDeployConfigMapKinds{testConfigMapTexts, testCacheTexts}
	cache := testCacheTexts
	cache.nameTaken = mcpDeployConfigMapNameTaken
	cache.notCreated = `The cache ConfigMap "weather-cache" could not be created.`
	cache.serverKept = `Delete the MCP server and look at the ConfigMap "weather-cache" before you deploy again.`

	tests := []struct {
		name  string
		kinds mcpDeployConfigMapKinds
		err   error
		want  *mcpDeployConfigMapTexts
	}{
		{name: "a deploy that creates no ConfigMap", err: testConfigMapError(testSettingsKind, refused)},
		{name: "one kind", kinds: mcpDeployConfigMapKinds{testConfigMapTexts}, err: testConfigMapError(testSettingsKind, refused), want: &testConfigMapTexts},
		{name: "two kinds, the first failed", kinds: both, err: testConfigMapError(testSettingsKind, refused), want: &testConfigMapTexts},
		{name: "two kinds, the second failed: its name is filled in and its 409 is the general one", kinds: both, err: fmt.Errorf("create: %w", testConfigMapError(testCacheKind, refused)), want: &cache},
		{name: "a kind that the deploy does not create: the first", kinds: both, err: testConfigMapError("other", refused), want: &testConfigMapTexts},
		{name: "an error that is not about a ConfigMap: the first", kinds: both, err: refused, want: &testConfigMapTexts},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, tt.kinds.For(tt.err))
		})
	}
	assert.Equal(t, `The cache ConfigMap "{name}" could not be created.`, both[1].notCreated, "the list keeps its texts")
}

func newMcpDeployConfigMapTest(authMethod string, mcpServers *mcpServersAccessKubeClient) (*api.App, *httptest.ResponseRecorder, *http.Request) {
	app := api.NewTestApp(config.EnvConfig{AuthMethod: authMethod}, nil, &mcpServersAccessKubeFactory{client: mcpServers}, nil)
	r := httptest.NewRequest(http.MethodPost, "/", nil)
	r = r.WithContext(context.WithValue(r.Context(), constants.RequestIdentityKey, &k8s.RequestIdentity{UserID: "test-user"}))
	return app, httptest.NewRecorder(), r
}

func TestRequireConfigMapsCreateAccess(t *testing.T) {
	user := []string{"user test-user team-ns create"}
	caller := []string{"caller team-ns create"}
	denied := `{"error":{"code":"403","message":"` + testSettingsForbidden + `","missingPermission":{"verb":"create","resource":"configmaps"}}}`
	tests := []struct {
		name       string
		authMethod string
		checker    *fakeConfigMapsAccessChecker
		want       bool
		status     int
		wantBody   string
		wantAsks   []string
	}{
		{name: "internal auth, allowed", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{allowed: true}, want: true, status: http.StatusOK, wantAsks: user},
		{name: "internal auth, denied", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{}, status: http.StatusForbidden, wantBody: denied, wantAsks: user},
		{name: "internal auth, check fails", authMethod: config.AuthMethodInternal, checker: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")}, status: http.StatusInternalServerError, wantAsks: user},
		{name: "user token, allowed", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: true}, want: true, status: http.StatusOK, wantAsks: caller},
		{name: "user token, denied", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{}, status: http.StatusForbidden, wantBody: denied, wantAsks: caller},
		{name: "user token, a role that can create ConfigMaps but not patch or delete them", authMethod: config.AuthMethodUser, checker: &fakeConfigMapsAccessChecker{allowed: true, denied: []string{"patch", "delete"}}, want: true, status: http.StatusOK, wantAsks: caller},
		{
			name:       "user token, the token is no longer accepted",
			authMethod: config.AuthMethodUser,
			checker:    &fakeConfigMapsAccessChecker{checkErr: apierrors.NewUnauthorized("token expired")},
			status:     http.StatusForbidden,
			wantBody:   `{"error":{"code":"403","message":"Access forbidden"}}`,
			wantAsks:   caller,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			app, rr, r := newMcpDeployConfigMapTest(tt.authMethod, &mcpServersAccessKubeClient{allow: true})

			got := requireConfigMapsCreateAccess(app, rr, r, tt.checker, "team-ns", mcpDeployConfigMapKinds{testConfigMapTexts})

			assert.Equal(t, tt.want, got)
			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantAsks, tt.checker.recordedChecks())
			if tt.wantBody != "" {
				assert.JSONEq(t, tt.wantBody, rr.Body.String())
			}
		})
	}
}

func TestRequireConfigMapsCreateAccessNeedsAnIdentityWithInternalAuth(t *testing.T) {
	app, rr, r := newMcpDeployConfigMapTest(config.AuthMethodInternal, &mcpServersAccessKubeClient{allow: true})
	checker := &fakeConfigMapsAccessChecker{allowed: true}

	got := requireConfigMapsCreateAccess(app, rr, r.WithContext(context.Background()), checker, "team-ns", mcpDeployConfigMapKinds{testConfigMapTexts})

	assert.False(t, got)
	assert.Equal(t, http.StatusBadRequest, rr.Code, rr.Body.String())
	assert.Empty(t, checker.recordedChecks())
}

func TestWriteMcpCreateError(t *testing.T) {
	const kept = " Delete the MCP server before you deploy again."
	const serverError = `{"error":{"code":"500","message":"the server encountered a problem and could not process your request"}}`
	quota := fmt.Errorf("failed to create ConfigMap: %w", apierrors.NewForbidden(
		schema.GroupResource{Resource: "configmaps"}, "settings", errors.New("exceeded quota: team-quota")))
	serviceAccount := fmt.Errorf("failed to create ConfigMap: %w", apierrors.NewForbidden(
		schema.GroupResource{Resource: "configmaps"}, "", errors.New(`User "system:serviceaccount:opendatahub:model-registry-ui" cannot create resource "configmaps" in API group "" in the namespace "team-ns"`)))
	nameTaken := fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeployConfigMapExists, "settings", "team-ns")
	message := func(status int, text string) string {
		return fmt.Sprintf(`{"error":{"code":"%d","message":%q}}`, status, text)
	}

	tests := []struct {
		name               string
		authMethod         string
		noConfigMap        bool
		kinds              mcpDeployConfigMapKinds
		err                error
		mcpServers         *mcpServersAccessKubeClient
		configMaps         *fakeConfigMapsAccessChecker
		status             int
		wantBody           string
		wantNoConfigMapAsk bool
	}{
		{
			name:     "the ConfigMap was refused with 403 and the MCPServer was kept",
			err:      &redhatrepos.McpServerKeptError{Cause: quota},
			status:   http.StatusForbidden,
			wantBody: message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota.`+kept),
		},
		{
			name:       "internal auth, the BFF service account was refused and the MCPServer was kept: the API server's message is not passed on",
			authMethod: config.AuthMethodInternal,
			err:        &redhatrepos.McpServerKeptError{Cause: serviceAccount},
			status:     http.StatusForbidden,
			wantBody:   message(403, "The settings ConfigMap could not be created."+kept),
		},
		{
			name:       "internal auth, the ConfigMap was refused with 403 by a quota and the MCPServer was kept: the API server's message is passed on",
			authMethod: config.AuthMethodInternal,
			err:        &redhatrepos.McpServerKeptError{Cause: quota},
			status:     http.StatusForbidden,
			wantBody:   message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota.`+kept),
		},
		{
			name:     "the ConfigMap name was taken and the MCPServer was kept",
			err:      &redhatrepos.McpServerKeptError{Cause: nameTaken},
			status:   http.StatusConflict,
			wantBody: message(409, "The name of the settings ConfigMap is taken."+kept),
		},
		{
			name:     "the ConfigMap was refused as a bad request and the MCPServer was kept",
			err:      &redhatrepos.McpServerKeptError{Cause: fmt.Errorf("failed to create ConfigMap: %w", apierrors.NewBadRequest("admission webhook denied the request: label is reserved"))},
			status:   http.StatusBadRequest,
			wantBody: message(400, "admission webhook denied the request: label is reserved."+kept),
		},
		{
			name:     "the ConfigMap create got no answer and the MCPServer was kept: the cause stays in the log",
			err:      &redhatrepos.McpServerKeptError{Cause: errors.New("failed to create ConfigMap: connection reset by 10.0.0.1")},
			status:   http.StatusInternalServerError,
			wantBody: message(500, "The settings ConfigMap could not be created."+kept),
		},
		{
			name:       "refused with 403: the caller may not create ConfigMaps",
			err:        quota,
			configMaps: &fakeConfigMapsAccessChecker{},
			status:     http.StatusForbidden,
			wantBody:   `{"error":{"code":"403","message":"` + testSettingsForbidden + `","missingPermission":{"verb":"create","resource":"configmaps"}}}`,
		},
		{
			name:               "refused with 403: the caller may not create MCP servers",
			err:                quota,
			mcpServers:         &mcpServersAccessKubeClient{},
			status:             http.StatusForbidden,
			wantBody:           `{"error":{"code":"403","message":"You don't have permission to create MCP servers in this project.","missingPermission":{"verb":"create","resource":"mcpservers"}}}`,
			wantNoConfigMapAsk: true,
		},
		{
			name:     "refused with 403 by a quota: no permission is missing, so the API server's message is passed on",
			err:      quota,
			status:   http.StatusForbidden,
			wantBody: message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota`),
		},
		{
			name:               "refused with 403 in a deploy that creates no ConfigMap: ConfigMaps are not asked about",
			noConfigMap:        true,
			err:                quota,
			configMaps:         &fakeConfigMapsAccessChecker{},
			status:             http.StatusForbidden,
			wantBody:           message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota`),
			wantNoConfigMapAsk: true,
		},
		{
			name:       "refused with 403 and the access check fails: nothing is claimed about permissions",
			err:        quota,
			configMaps: &fakeConfigMapsAccessChecker{checkErr: errors.New("SSAR failed")},
			status:     http.StatusForbidden,
			wantBody:   message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota`),
		},
		{
			name:       "internal auth, the BFF service account was refused and the access check fails: the API server's message is not passed on",
			authMethod: config.AuthMethodInternal,
			err:        serviceAccount,
			configMaps: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")},
			status:     http.StatusForbidden,
			wantBody:   message(403, "Access forbidden"),
		},
		{
			name:       "internal auth, the BFF service account was refused and no permission is missing: the API server's message is not passed on",
			authMethod: config.AuthMethodInternal,
			err:        serviceAccount,
			status:     http.StatusForbidden,
			wantBody:   message(403, "Access forbidden"),
		},
		{
			name:       "internal auth, the BFF service account was refused: the caller may not create ConfigMaps",
			authMethod: config.AuthMethodInternal,
			err:        serviceAccount,
			configMaps: &fakeConfigMapsAccessChecker{},
			status:     http.StatusForbidden,
			wantBody:   `{"error":{"code":"403","message":"` + testSettingsForbidden + `","missingPermission":{"verb":"create","resource":"configmaps"}}}`,
		},
		{
			name:       "internal auth, refused with 403 by a quota: the API server's message is passed on",
			authMethod: config.AuthMethodInternal,
			err:        quota,
			status:     http.StatusForbidden,
			wantBody:   message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota`),
		},
		{
			name:       "internal auth, refused with 403 by a quota and the access check fails: the API server's message is passed on",
			authMethod: config.AuthMethodInternal,
			err:        quota,
			configMaps: &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")},
			status:     http.StatusForbidden,
			wantBody:   message(403, `configmaps "settings" is forbidden: exceeded quota: team-quota`),
		},
		{
			name:     "two kinds, the second was refused and the MCPServer was kept: its texts name the ConfigMap",
			kinds:    mcpDeployConfigMapKinds{testConfigMapTexts, testCacheTexts},
			err:      testConfigMapError(testCacheKind, &redhatrepos.McpServerKeptError{Cause: errors.New("failed to create ConfigMap: connection reset")}),
			status:   http.StatusInternalServerError,
			wantBody: message(500, `The cache ConfigMap "weather-cache" could not be created. Delete the MCP server and look at the ConfigMap "weather-cache" before you deploy again.`),
		},
		{
			name:       "two kinds, refused with 403: the caller may not create ConfigMaps",
			kinds:      mcpDeployConfigMapKinds{testConfigMapTexts, testCacheTexts},
			err:        testConfigMapError(testCacheKind, quota),
			configMaps: &fakeConfigMapsAccessChecker{},
			status:     http.StatusForbidden,
			wantBody:   `{"error":{"code":"403","message":"You don't have permission to create ConfigMaps in this project. This MCP server keeps its settings in a ConfigMap. This MCP server keeps its cache in a ConfigMap.","missingPermission":{"verb":"create","resource":"configmaps"}}}`,
		},
		{
			name:     "the name of a kind without a text for that was taken: never an empty 409",
			kinds:    mcpDeployConfigMapKinds{testCacheTexts},
			err:      testConfigMapError(testCacheKind, nameTaken),
			status:   http.StatusConflict,
			wantBody: message(409, "A ConfigMap that deploying this MCP server creates already exists in this project."),
		},
		{
			name:     "the name of a kind without a text for that was taken and the MCPServer was kept",
			kinds:    mcpDeployConfigMapKinds{testCacheTexts},
			err:      testConfigMapError(testCacheKind, &redhatrepos.McpServerKeptError{Cause: nameTaken}),
			status:   http.StatusConflict,
			wantBody: message(409, `A ConfigMap that deploying this MCP server creates already exists in this project. Delete the MCP server and look at the ConfigMap "weather-cache" before you deploy again.`),
		},
		{
			name:     "the ConfigMap name was taken",
			err:      nameTaken,
			status:   http.StatusConflict,
			wantBody: message(409, "The name of the settings ConfigMap is taken."),
		},
		{
			name:     "any other error is answered as on the other MCP deployment endpoints",
			err:      fmt.Errorf("%w: %q in namespace %q", redhatrepos.ErrMcpDeploymentConflict, "weather", "team-ns"),
			status:   http.StatusConflict,
			wantBody: message(409, `MCP deployment already exists: "weather" in namespace "team-ns"`),
		},
		{
			name:     "an error without a status of its own",
			err:      errors.New("connection reset"),
			status:   http.StatusInternalServerError,
			wantBody: serverError,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			mcpServers := cmp.Or(tt.mcpServers, &mcpServersAccessKubeClient{allow: true})
			configMaps := cmp.Or(tt.configMaps, &fakeConfigMapsAccessChecker{allowed: true})
			app, rr, r := newMcpDeployConfigMapTest(cmp.Or(tt.authMethod, config.AuthMethodUser), mcpServers)
			kinds := tt.kinds
			if len(kinds) == 0 && !tt.noConfigMap {
				kinds = mcpDeployConfigMapKinds{testConfigMapTexts}
			}

			writeMcpCreateError(app, rr, r, mcpServers, configMaps, "team-ns", kinds, tt.err)

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.JSONEq(t, tt.wantBody, rr.Body.String())
			if tt.wantNoConfigMapAsk {
				assert.Empty(t, configMaps.recordedChecks())
			}
		})
	}
}
