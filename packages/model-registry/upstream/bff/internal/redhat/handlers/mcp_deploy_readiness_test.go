package handlers

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"net/url"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

func deployReadinessPath(query url.Values) string {
	return api.McpDeployReadinessPath + "?" + query.Encode()
}

func TestIsOpenShiftMcpServerImage(t *testing.T) {
	tests := []struct {
		ref  string
		want bool
	}{
		{openShiftMcpServerTestImage, true},
		{"oci://registry.redhat.io/openshift-mcp-tech-preview/openshift-mcp-server-rhel9:0.4", true},
		{"mirror.example.com:5000/ocp/openshift-mcp-server-rhel9@sha256:0123abcd", true},
		{"localhost:5000/openshift-mcp-server-rhel9", true},
		{"openshift-mcp-server-rhel9:1.0", true},
		{"quay.io/example/openshift-mcp-server:latest", true},
		{"  REGISTRY.REDHAT.IO/OPENSHIFT-MCP/OPENSHIFT-MCP-SERVER-RHEL9:1.0  ", true},
		{"quay.io/containers/kubernetes_mcp_server:latest", false},
		{"quay.io/example/openshift-mcp-server-proxy:1.0", false},
		{"quay.io/openshift-mcp-server-rhel9/other-server:1.0", false},
		{"", false},
	}
	for _, tt := range tests {
		t.Run(tt.ref, func(t *testing.T) {
			assert.Equal(t, tt.want, isOpenShiftMcpServerImage(tt.ref))
		})
	}
}

func TestMcpImageRequiresGateway(t *testing.T) {
	assert.True(t, mcpImageRequiresGateway(openShiftMcpServerTestImage), "OpenShift image") //nolint:staticcheck
	assert.False(t, mcpImageRequiresGateway("quay.io/example/other:1.0"), "other image")    //nolint:staticcheck
	assert.False(t, mcpImageRequiresGateway(""), "no image")                                //nolint:staticcheck
}

func TestMcpDeployReadiness(t *testing.T) {
	tests := []struct {
		name            string
		query           url.Values
		reader          *countingOperatorReader
		gatewayRequired bool
		deployable      bool
		reason          models.McpDeployReadinessReason
		wantReads       int32
		wantChecks      []string
	}{
		{
			name:            "OpenShift image with a usable gateway",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()},
			gatewayRequired: true, deployable: true, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "mirrored OpenShift image without a gateway",
			query:           url.Values{"image": {"mirror.example.com:5000/ocp/openshift-mcp-server-rhel9@sha256:0123abcd"}, "registryServer": {"io.example/renamed-copy"}},
			reader:          &countingOperatorReader{obj: operatorWithoutGateways(t)},
			gatewayRequired: true, reason: models.McpDeployReadinessNoGatewayAvailable, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "OpenShift image with a gateway that has no wildcard listener",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{obj: operatorWithoutWildcardListener(t)},
			gatewayRequired: true, reason: models.McpDeployReadinessNoWildcardListener, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "OpenShift image with the operator not ready",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{obj: operatorNotReady(t)},
			gatewayRequired: true, reason: models.McpDeployReadinessOperatorNotReady, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:            "OpenShift image when the CR cannot be read",
			query:           url.Values{"image": {openShiftMcpServerTestImage}},
			reader:          &countingOperatorReader{err: errors.New("forbidden")},
			gatewayRequired: true, reason: models.McpDeployReadinessGatewayStatusUnavailable, wantReads: 1, wantChecks: []string{"create team-ns"},
		},
		{
			name:       "other image registered under the OpenShift server name is not gated",
			query:      url.Values{"image": {"quay.io/example/other:1.0"}, "registryServer": {openShiftMcpServerCatalogName}},
			reader:     &countingOperatorReader{err: errors.New("must not be called")},
			deployable: true, wantReads: 0,
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			handler, client := newMcpDeployGateTestApp(t, tt.reader, true)
			tt.query.Set("namespace", "team-ns")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(tt.query), nil))

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpServerDeployReadinessEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, tt.gatewayRequired, envelope.Data.GatewayRequired)
			assert.Equal(t, tt.deployable, envelope.Data.Deployable)
			assert.Equal(t, tt.reason, envelope.Data.Reason)
			assert.Equal(t, tt.wantReads, tt.reader.calls.Load())
			assert.Equal(t, tt.wantChecks, client.recordedChecks())
			assert.NotContains(t, rr.Body.String(), `"message"`, "the deploy modal owns the text for each reason")
			if tt.deployable && tt.gatewayRequired {
				require.Len(t, envelope.Data.Gateways, 1)
				assert.Equal(t, "mcp-gateway-extension", envelope.Data.Gateways[0].ExtensionName)
				assert.Equal(t, "mcp-system", envelope.Data.Gateways[0].ExtensionNamespace)
				assert.Contains(t, rr.Body.String(), `"extensionName": "mcp-gateway-extension"`)
				assert.Contains(t, rr.Body.String(), `"extensionNamespace": "mcp-system"`)
				assert.Equal(t, []models.McpGatewayListener{{Name: "mcps", Hostname: "*.mcp.example.com"}}, envelope.Data.Gateways[0].Gateway.Listeners)
			} else {
				assert.Empty(t, envelope.Data.Gateways)
			}
		})
	}
}

// Other images need no gateway, so a caller who cannot create MCP servers (or whose
// access check fails) still gets a normal answer instead of an error on every server.
func TestMcpDeployReadinessOtherImageSkipsAccessCheck(t *testing.T) {
	for name, client := range map[string]*mcpServersAccessKubeClient{
		"caller cannot create": {allow: false},
		"access check fails":   {checkErr: errors.New("SSAR failed")},
	} {
		t.Run(name, func(t *testing.T) {
			reader := &countingOperatorReader{err: errors.New("must not be called")}
			handler, client := newMcpDeployGateTestAppWithClient(t, reader, client)
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(url.Values{
				"namespace": {"team-ns"}, "image": {"quay.io/example/other:1.0"},
			}), nil))

			require.Equal(t, http.StatusOK, rr.Code, rr.Body.String())
			var envelope McpServerDeployReadinessEnvelope
			require.NoError(t, json.Unmarshal(rr.Body.Bytes(), &envelope))
			assert.Equal(t, models.McpServerDeployReadiness{Deployable: true}, envelope.Data)
			assert.Empty(t, client.recordedChecks())
			assert.Zero(t, reader.calls.Load())
		})
	}
}

func TestMcpDeployReadinessErrors(t *testing.T) {
	tests := []struct {
		name   string
		query  url.Values
		status int
	}{
		{name: "missing image", query: url.Values{"namespace": {"team-ns"}, "registryServer": {openShiftMcpServerCatalogName}}, status: http.StatusBadRequest},
		{name: "missing namespace", query: url.Values{"image": {openShiftMcpServerTestImage}}, status: http.StatusBadRequest},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler, _ := newMcpDeployGateTestApp(t, reader, true)
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, httptest.NewRequest(http.MethodGet, deployReadinessPath(tt.query), nil))

			assert.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
		})
	}
}

// Deploying with a gateway creates an MCPServer and a ConfigMap, so readiness answers for
// both permissions and says which one is missing.
func TestMcpDeployReadinessChecksBothCreatePermissions(t *testing.T) {
	tests := []struct {
		name              string
		authMethod        string
		mcpServers        *mcpServersAccessKubeClient
		configMaps        *fakeConfigMapsAccessChecker
		status            int
		wantMissing       *models.McpMissingPermission
		wantMessage       string
		wantConfigMapAsks []string
	}{
		{
			name:              "both allowed with a user token: the review is about the token's owner",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"caller team-ns"},
		},
		{
			name:              "both allowed with internal auth: the review is about the named user",
			authMethod:        config.AuthMethodInternal,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: true},
			status:            http.StatusOK,
			wantConfigMapAsks: []string{"user test-user team-ns"},
		},
		{
			name:        "cannot create MCP servers: ConfigMaps are not asked about",
			authMethod:  config.AuthMethodUser,
			mcpServers:  &mcpServersAccessKubeClient{allow: false},
			configMaps:  &fakeConfigMapsAccessChecker{allowed: true},
			status:      http.StatusForbidden,
			wantMissing: &models.McpMissingPermission{Verb: "create", Resource: "mcpservers"},
			wantMessage: "You don't have permission to create MCP servers in this project.",
		},
		{
			name:              "cannot create ConfigMaps",
			authMethod:        config.AuthMethodUser,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{allowed: false},
			status:            http.StatusForbidden,
			wantMissing:       &models.McpMissingPermission{Verb: "create", Resource: "configmaps"},
			wantMessage:       "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway or for the catalog's default settings.",
			wantConfigMapAsks: []string{"caller team-ns"},
		},
		{
			name:              "the ConfigMap check fails: not a denial",
			authMethod:        config.AuthMethodInternal,
			mcpServers:        &mcpServersAccessKubeClient{allow: true},
			configMaps:        &fakeConfigMapsAccessChecker{checkErr: errors.New("SAR failed")},
			status:            http.StatusInternalServerError,
			wantConfigMapAsks: []string{"user test-user team-ns"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			reader := &countingOperatorReader{obj: redhatrepos.NewMockMCPLifecycleOperator()}
			handler := newMcpDeployGateTestAppWithAccess(t, tt.authMethod, reader, tt.mcpServers, tt.configMaps)
			req := httptest.NewRequest(http.MethodGet, deployReadinessPath(url.Values{
				"namespace": {"team-ns"}, "image": {openShiftMcpServerTestImage},
			}), nil)
			req.Header.Set("kubeflow-userid", "test-user")
			rr := httptest.NewRecorder()
			handler.ServeHTTP(rr, req)

			require.Equal(t, tt.status, rr.Code, rr.Body.String())
			assert.Equal(t, []string{"create team-ns"}, tt.mcpServers.recordedChecks())
			assert.Equal(t, tt.wantConfigMapAsks, tt.configMaps.recordedChecks())
			if tt.status == http.StatusOK {
				assert.EqualValues(t, 1, reader.calls.Load())
				return
			}
			assert.Zero(t, reader.calls.Load(), "the gateway status must not be read")
			if tt.status == http.StatusForbidden {
				forbidden := decodeMcpForbidden(t, rr.Body.Bytes())
				assert.Equal(t, "403", forbidden.Code)
				assert.Equal(t, tt.wantMessage, forbidden.Message)
				assert.Equal(t, tt.wantMissing, forbidden.MissingPermission)
			}
		})
	}
}
