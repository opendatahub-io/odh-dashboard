package handlers

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

func TestMcpDeployPrerequisites(t *testing.T) {
	found := func(names ...string) []models.McpPrerequisiteStatus {
		statuses := make([]models.McpPrerequisiteStatus, 0, len(names))
		for _, name := range names {
			statuses = append(statuses, models.McpPrerequisiteStatus{Name: name, State: models.McpPrerequisiteFound})
		}
		return statuses
	}
	unknown := func(name string) models.McpPrerequisiteStatus {
		return models.McpPrerequisiteStatus{Name: name, State: models.McpPrerequisiteUnknown}
	}
	tests := []struct {
		name    string
		query   string
		repoErr error
		status  int
		// The names the repository is asked about; nil when it must not be called.
		wantLookup  *models.McpPrerequisiteNames
		want        models.McpDeployPrerequisitesStatus
		wantMessage string
	}{
		{
			name:   "reports each name",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer&configMap=openshift-mcp-server-config&secret=mariadb-credentials",
			status: http.StatusOK,
			wantLookup: &models.McpPrerequisiteNames{
				ServiceAccounts: []string{"mcp-viewer"}, ConfigMaps: []string{"openshift-mcp-server-config"}, Secrets: []string{"mariadb-credentials"},
			},
			want: models.McpDeployPrerequisitesStatus{
				ServiceAccounts: found("mcp-viewer"), ConfigMaps: found("openshift-mcp-server-config"), Secrets: found("mariadb-credentials"),
				ConfigMapCreateAccess: models.McpAccessAllowed,
			},
		},
		{
			name:   "a name that is not an object name is unknown and the others are still looked up",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer&secret=my_api_key,mariadb-credentials",
			status: http.StatusOK,
			wantLookup: &models.McpPrerequisiteNames{
				ServiceAccounts: []string{"mcp-viewer"}, ConfigMaps: []string{}, Secrets: []string{"mariadb-credentials"},
			},
			want: models.McpDeployPrerequisitesStatus{
				ServiceAccounts:       found("mcp-viewer"),
				ConfigMaps:            []models.McpPrerequisiteStatus{},
				Secrets:               append([]models.McpPrerequisiteStatus{unknown("my_api_key")}, found("mariadb-credentials")...),
				ConfigMapCreateAccess: models.McpAccessUnknown,
			},
		},
		{
			name:   "a name repeated in the list is checked once",
			query:  "namespace=team-ns&serviceAccount=mcp-viewer,mcp-viewer",
			status: http.StatusOK,
			wantLookup: &models.McpPrerequisiteNames{
				ServiceAccounts: []string{"mcp-viewer"}, ConfigMaps: []string{}, Secrets: []string{},
			},
			want: models.McpDeployPrerequisitesStatus{
				ServiceAccounts: found("mcp-viewer"), ConfigMaps: []models.McpPrerequisiteStatus{}, Secrets: []models.McpPrerequisiteStatus{},
				ConfigMapCreateAccess: models.McpAccessUnknown,
			},
		},
		{
			name:    "an invalid token is rejected",
			query:   "namespace=team-ns&serviceAccount=mcp-viewer",
			repoErr: apierrors.NewUnauthorized("invalid token"),
			status:  http.StatusForbidden,
			wantLookup: &models.McpPrerequisiteNames{
				ServiceAccounts: []string{"mcp-viewer"}, ConfigMaps: []string{}, Secrets: []string{},
			},
		},
		{
			name:   "more than ten values of one parameter are rejected",
			query:  "namespace=team-ns&configMap=a,b,c,d,e,f,g,h,i,j,k",
			status: http.StatusBadRequest,
		},
		{
			name:   "repeats count toward the ten, as the API document's maxItems does",
			query:  "namespace=team-ns&configMap=a,b,c,d,e,a,b,c,d,e,a",
			status: http.StatusBadRequest,
		},
		{
			name:        "a serviceAccount parameter given more than once is rejected",
			query:       "namespace=team-ns&serviceAccount=mcp-viewer&serviceAccount=mcp-viewer",
			status:      http.StatusBadRequest,
			wantMessage: "the serviceAccount parameter was given more than once: give the names in one comma-separated value",
		},
		{
			name:        "a configMap parameter given more than once is rejected, with a comma list in it or not",
			query:       "namespace=team-ns&configMap=a,b&configMap=c",
			status:      http.StatusBadRequest,
			wantMessage: "the configMap parameter was given more than once: give the names in one comma-separated value",
		},
		{
			name:        "a secret parameter given more than once is rejected",
			query:       "namespace=team-ns&secret=a&secret=b",
			status:      http.StatusBadRequest,
			wantMessage: "the secret parameter was given more than once: give the names in one comma-separated value",
		},
		{
			name:   "ten values of each parameter are allowed",
			query:  "namespace=team-ns&configMap=a,b,c,d,e,f,g,h,i,j&secret=a,a,b,b,c,c,d,d,e,e",
			status: http.StatusOK,
			wantLookup: &models.McpPrerequisiteNames{
				ServiceAccounts: []string{}, ConfigMaps: []string{"a", "b", "c", "d", "e", "f", "g", "h", "i", "j"}, Secrets: []string{"a", "b", "c", "d", "e"},
			},
			want: models.McpDeployPrerequisitesStatus{
				ServiceAccounts:       []models.McpPrerequisiteStatus{},
				ConfigMaps:            found("a", "b", "c", "d", "e", "f", "g", "h", "i", "j"),
				Secrets:               found("a", "b", "c", "d", "e"),
				ConfigMapCreateAccess: models.McpAccessAllowed,
			},
		},
		{
			name:   "namespace is required",
			query:  "serviceAccount=mcp-viewer",
			status: http.StatusBadRequest,
		},
		{
			name:   "a namespace that would change the path of the lookup is rejected",
			query:  "namespace=" + url.QueryEscape("x/../../nodes/worker-1/proxy") + "&secret=db-creds",
			status: http.StatusBadRequest,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var got *models.McpPrerequisiteNames
			withConfigMapsAccessChecker(t, &fakeConfigMapsAccessChecker{allowed: true})
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(_ context.Context, namespace string, names models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					assert.Equal(t, "team-ns", namespace)
					got = &names
					if tt.repoErr != nil {
						return models.McpDeployPrerequisitesStatus{}, tt.repoErr
					}
					return models.McpDeployPrerequisitesStatus{
						ServiceAccounts: found(names.ServiceAccounts...),
						ConfigMaps:      found(names.ConfigMaps...),
						Secrets:         found(names.Secrets...),
					}, nil
				},
			})
			handler := overrideMcpDeployPrerequisites(newRedHatTestApp(&fakeKubeFactory{}), failDefault(t))

			req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+"?"+tt.query, nil)
			rr := httptest.NewRecorder()
			handler(rr, req, httprouter.Params{})

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, tt.wantLookup, got)
			if tt.status == http.StatusOK {
				var envelope McpDeployPrerequisitesStatusEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, tt.want, envelope.Data)
			}
			if tt.wantMessage != "" {
				var envelope api.ErrorEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, tt.wantMessage, envelope.Error.Message)
			}
		})
	}
}

func TestMcpDeployPrerequisitesWritesAndLogsNothingForACancelledRequest(t *testing.T) {
	withConfigMapsAccessChecker(t, contextConfigMapsAccessChecker{})
	withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
		prerequisitesStatusFn: func(ctx context.Context, _ string, _ models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
			return models.McpDeployPrerequisitesStatus{}, ctx.Err()
		},
	})
	var logs bytes.Buffer
	app := api.NewTestApp(
		config.EnvConfig{AuthMethod: config.AuthMethodUser},
		slog.New(slog.NewTextHandler(&logs, &slog.HandlerOptions{Level: slog.LevelDebug})),
		&fakeKubeFactory{},
		nil,
	)
	handler := overrideMcpDeployPrerequisites(app, failDefault(t))

	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+"?namespace=team-ns&secret=s&configMap=c", nil).WithContext(ctx)
	rr := httptest.NewRecorder()
	handler(rr, req, httprouter.Params{})

	assert.Empty(t, rr.Body.String())
	assert.Empty(t, logs.String())
}

func TestMcpDeployPrerequisitesInternalAuthReadsNothing(t *testing.T) {
	tests := []struct {
		name   string
		allow  bool
		status int
	}{
		{name: "caller who can create MCPServers gets unknown for every name", allow: true, status: http.StatusOK},
		{name: "caller without create access is rejected", status: http.StatusForbidden},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(context.Context, string, models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					t.Fatal("prerequisites must not be looked up with the BFF's credentials")
					return models.McpDeployPrerequisitesStatus{}, nil
				},
			})
			client := &mcpServersAccessKubeClient{allow: tt.allow}
			routes := newMcpDeployGateTestAppWithAccess(t, config.AuthMethodInternal, nil, client, &fakeConfigMapsAccessChecker{allowed: true})

			req := httptest.NewRequest(http.MethodGet,
				api.McpDeployPrerequisitesPath+"?namespace=team-ns&serviceAccount=mcp-viewer&configMap=a,b&secret=s", nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			routes.ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, []string{"create team-ns"}, client.recordedChecks())
			if tt.status == http.StatusOK {
				var envelope McpDeployPrerequisitesStatusEnvelope
				require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
				assert.Equal(t, models.McpDeployPrerequisitesStatus{
					ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: models.McpPrerequisiteUnknown}},
					ConfigMaps: []models.McpPrerequisiteStatus{
						{Name: "a", State: models.McpPrerequisiteUnknown},
						{Name: "b", State: models.McpPrerequisiteUnknown},
					},
					Secrets: []models.McpPrerequisiteStatus{{Name: "s", State: models.McpPrerequisiteUnknown}},
					// The access check asks about the user, so it is safe to make as the BFF.
					ConfigMapCreateAccess: models.McpAccessAllowed,
				}, envelope.Data)
			}
		})
	}
}

func TestMcpDeployPrerequisitesInMockMode(t *testing.T) {
	routes, client := newMcpMockModeTestApp(t, true)

	rr := serveMcpMockMode(routes, http.MethodGet, api.McpDeployPrerequisitesPath+
		"?namespace="+redhatrepos.MockMcpNamespace+
		"&serviceAccount=mock-service-account&configMap=mock-config,other-config&secret="+redhatrepos.MockMcpUnreadableName, "")

	require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
	var resp McpDeployPrerequisitesStatusEnvelope
	decodeResponse(t, rr, &resp)
	assert.Equal(t, models.McpDeployPrerequisitesStatus{
		ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mock-service-account", State: models.McpPrerequisiteFound}},
		ConfigMaps: []models.McpPrerequisiteStatus{
			{Name: "mock-config", State: models.McpPrerequisiteFound},
			{Name: "other-config", State: models.McpPrerequisiteMissing},
		},
		Secrets:               []models.McpPrerequisiteStatus{{Name: redhatrepos.MockMcpUnreadableName, State: models.McpPrerequisiteUnknown}},
		ConfigMapCreateAccess: models.McpAccessAllowed,
	}, resp.Data)
	assert.Equal(t, []string{"create " + redhatrepos.MockMcpNamespace}, client.recordedChecks())
}

func withConfigMapsAccessChecker(t *testing.T, checker configMapsAccessChecker) {
	t.Helper()
	original := newConfigMapsAccessChecker
	newConfigMapsAccessChecker = func(*api.App) configMapsAccessChecker { return checker }
	t.Cleanup(func() { newConfigMapsAccessChecker = original })
}

// contextConfigMapsAccessChecker allows, unless its context has ended; with wait it answers only then.
type contextConfigMapsAccessChecker struct {
	wait bool
}

func (c contextConfigMapsAccessChecker) UserCanVerbConfigMaps(ctx context.Context, _ k8s.KubernetesClientInterface, _ *k8s.RequestIdentity, _, _ string) (bool, error) {
	return c.CallerCanVerbConfigMaps(ctx, nil, "", "")
}

func (c contextConfigMapsAccessChecker) CallerCanVerbConfigMaps(ctx context.Context, _ k8s.KubernetesClientInterface, _, _ string) (bool, error) {
	if c.wait {
		<-ctx.Done()
	}
	return ctx.Err() == nil, ctx.Err()
}

type panickingConfigMapsAccessChecker struct{ configMapsAccessChecker }

func (panickingConfigMapsAccessChecker) CallerCanVerbConfigMaps(context.Context, k8s.KubernetesClientInterface, string, string) (bool, error) {
	panic("access check broke")
}

// noClientForTheCheckKubeFactory fails only the access check, the one caller with a deadline.
type noClientForTheCheckKubeFactory struct{ mcpServersAccessKubeFactory }

func (f *noClientForTheCheckKubeFactory) GetClient(ctx context.Context) (k8s.KubernetesClientInterface, error) {
	if _, ok := ctx.Deadline(); ok {
		return nil, errors.New("no client")
	}
	return f.mcpServersAccessKubeFactory.GetClient(ctx)
}

func TestMcpDeployPrerequisitesConfigMapCreateAccess(t *testing.T) {
	const query = "?namespace=team-ns&serviceAccount=mcp-viewer&configMap=tool-config"
	tests := []struct {
		name       string
		authMethod string
		query      string
		checker    *fakeConfigMapsAccessChecker
		want       models.McpAccessState
		// Who the check asked about; nil when it must not be made.
		wantChecks []string
	}{
		{
			name:       "user token: the caller may create ConfigMaps",
			authMethod: config.AuthMethodUser,
			checker:    &fakeConfigMapsAccessChecker{allowed: true},
			want:       models.McpAccessAllowed,
			wantChecks: []string{"caller team-ns create"},
		},
		{
			name:       "user token: the caller may not create ConfigMaps",
			authMethod: config.AuthMethodUser,
			checker:    &fakeConfigMapsAccessChecker{},
			want:       models.McpAccessDenied,
			wantChecks: []string{"caller team-ns create"},
		},
		{
			name:       "user token: a check that fails is unknown and the names are still answered",
			authMethod: config.AuthMethodUser,
			checker:    &fakeConfigMapsAccessChecker{allowed: true, checkErr: errors.New("api server unavailable")},
			want:       models.McpAccessUnknown,
			wantChecks: []string{"caller team-ns create"},
		},
		{
			name:       "internal: the user may create ConfigMaps",
			authMethod: config.AuthMethodInternal,
			checker:    &fakeConfigMapsAccessChecker{allowed: true},
			want:       models.McpAccessAllowed,
			wantChecks: []string{"user test-user team-ns create"},
		},
		{
			name:       "internal: the user may not create ConfigMaps",
			authMethod: config.AuthMethodInternal,
			checker:    &fakeConfigMapsAccessChecker{},
			want:       models.McpAccessDenied,
			wantChecks: []string{"user test-user team-ns create"},
		},
		{
			name:       "internal: a check that fails is unknown",
			authMethod: config.AuthMethodInternal,
			checker:    &fakeConfigMapsAccessChecker{checkErr: errors.New("api server unavailable")},
			want:       models.McpAccessUnknown,
			wantChecks: []string{"user test-user team-ns create"},
		},
		{
			name:       "no check when no ConfigMap is named",
			authMethod: config.AuthMethodUser,
			query:      "?namespace=team-ns&serviceAccount=mcp-viewer&secret=s",
			checker:    &fakeConfigMapsAccessChecker{allowed: true},
			want:       models.McpAccessUnknown,
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(context.Context, string, models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					return models.McpDeployPrerequisitesStatus{
						ServiceAccounts: []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: models.McpPrerequisiteFound}},
					}, nil
				},
			})
			routes := newMcpDeployGateTestAppWithAccess(t, tt.authMethod, nil, &mcpServersAccessKubeClient{allow: true}, tt.checker)

			path := query
			if tt.query != "" {
				path = tt.query
			}
			req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+path, nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			routes.ServeHTTP(rr, req)

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpDeployPrerequisitesStatusEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.want, envelope.Data.ConfigMapCreateAccess)
			assert.Equal(t, tt.wantChecks, tt.checker.recordedChecks())
			wantServiceAccount := models.McpPrerequisiteFound
			if tt.authMethod == config.AuthMethodInternal {
				wantServiceAccount = models.McpPrerequisiteUnknown
			}
			assert.Equal(t, []models.McpPrerequisiteStatus{{Name: "mcp-viewer", State: wantServiceAccount}}, envelope.Data.ServiceAccounts)
		})
	}
}

func TestMcpDeployPrerequisitesConfigMapCreateAccessNeverFailsTheCheck(t *testing.T) {
	tests := []struct {
		name    string
		checker configMapsAccessChecker
		factory k8s.KubernetesClientFactory
	}{
		{name: "a check that gets no answer in time", checker: contextConfigMapsAccessChecker{wait: true}},
		{name: "a check that panics", checker: panickingConfigMapsAccessChecker{}},
		{
			name:    "no client for the check",
			checker: &fakeConfigMapsAccessChecker{allowed: true},
			factory: &noClientForTheCheckKubeFactory{},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			original := mcpConfigMapsAccessTimeout
			mcpConfigMapsAccessTimeout = 20 * time.Millisecond
			t.Cleanup(func() { mcpConfigMapsAccessTimeout = original })
			withConfigMapsAccessChecker(t, tt.checker)
			withMcpDeploymentRepo(t, &mockMcpDeploymentRepo{
				prerequisitesStatusFn: func(context.Context, string, models.McpPrerequisiteNames) (models.McpDeployPrerequisitesStatus, error) {
					return models.McpDeployPrerequisitesStatus{
						ConfigMaps: []models.McpPrerequisiteStatus{{Name: "tool-config", State: models.McpPrerequisiteMissing}},
					}, nil
				},
			})
			factory := tt.factory
			if factory == nil {
				factory = &fakeKubeFactory{}
			}
			handler := overrideMcpDeployPrerequisites(newRedHatTestApp(factory), failDefault(t))

			req := httptest.NewRequest(http.MethodGet, api.McpDeployPrerequisitesPath+"?namespace=team-ns&configMap=tool-config", nil)
			rr := httptest.NewRecorder()
			handler(rr, req, httprouter.Params{})

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpDeployPrerequisitesStatusEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, models.McpDeployPrerequisitesStatus{
				ServiceAccounts:       []models.McpPrerequisiteStatus{},
				ConfigMaps:            []models.McpPrerequisiteStatus{{Name: "tool-config", State: models.McpPrerequisiteMissing}},
				Secrets:               []models.McpPrerequisiteStatus{},
				ConfigMapCreateAccess: models.McpAccessUnknown,
			}, envelope.Data)
		})
	}
}
