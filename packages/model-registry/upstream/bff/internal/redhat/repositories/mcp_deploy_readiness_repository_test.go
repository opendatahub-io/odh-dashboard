package repositories

import (
	"context"
	"errors"
	"strings"
	"testing"

	helper "github.com/kubeflow/hub/ui/bff/internal/helpers"
	"github.com/kubeflow/hub/ui/bff/internal/models"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/client-go/rest"
)

func mcpLifecycleOperator(readyStatus string, gateways []interface{}) *unstructured.Unstructured {
	status := map[string]interface{}{}
	if readyStatus != "" {
		status["conditions"] = []interface{}{
			map[string]interface{}{"type": "ProvisioningSucceeded", "status": "True"},
			map[string]interface{}{"type": "Ready", "status": readyStatus},
		}
	}
	if gateways != nil {
		status["availableMCPGateways"] = gateways
	}
	return &unstructured.Unstructured{Object: map[string]interface{}{
		"apiVersion": "components.platform.opendatahub.io/v1alpha1",
		"kind":       "MCPLifecycleOperator",
		"metadata":   map[string]interface{}{"name": "default"},
		"status":     status,
	}}
}

func discoveredGateway(name string, ready bool, listeners ...string) map[string]interface{} {
	gateway := map[string]interface{}{"name": "gw-" + name, "namespace": "gw-ns"}
	if len(listeners) > 0 {
		items := make([]interface{}, 0, len(listeners))
		for _, l := range listeners {
			items = append(items, map[string]interface{}{"name": l, "hostname": "*." + l + ".example.com"})
		}
		gateway["listeners"] = items
	}
	return map[string]interface{}{"name": name, "namespace": name + "-ns", "ready": ready, "gateway": gateway}
}

func TestEvaluateMcpGatewayReadiness(t *testing.T) {
	notFound := apierrors.NewNotFound(schema.GroupResource{Group: "components.platform.opendatahub.io", Resource: "mcplifecycleoperators"}, "default")
	forbidden := apierrors.NewForbidden(schema.GroupResource{Group: "components.platform.opendatahub.io", Resource: "mcplifecycleoperators"}, "default", errors.New("no access"))

	tests := []struct {
		name       string
		obj        *unstructured.Unstructured
		getErr     error
		deployable bool
		reason     models.McpDeployReadinessReason
		wantLogErr bool
		// wantGateways lists the extension names returned for deployable results.
		wantGateways []string
	}{
		{name: "CR not found", getErr: notFound, reason: models.McpDeployReadinessOperatorNotReady},
		{name: "read forbidden", getErr: forbidden, reason: models.McpDeployReadinessGatewayStatusUnavailable, wantLogErr: true},
		{name: "other read error", getErr: errors.New("connection refused"), reason: models.McpDeployReadinessGatewayStatusUnavailable, wantLogErr: true},
		{name: "nil object", reason: models.McpDeployReadinessOperatorNotReady},
		{name: "no Ready condition", obj: mcpLifecycleOperator("", []interface{}{discoveredGateway("a", true, "mcps")}), reason: models.McpDeployReadinessOperatorNotReady},
		{name: "Ready False with gateways listed", obj: mcpLifecycleOperator("False", []interface{}{discoveredGateway("a", true, "mcps")}), reason: models.McpDeployReadinessOperatorNotReady},
		{name: "Ready but no availableMCPGateways field", obj: mcpLifecycleOperator("True", nil), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "Ready but empty gateway list", obj: mcpLifecycleOperator("True", []interface{}{}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "all gateways not ready", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", false, "mcps"), discoveredGateway("b", false, "mcp")}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "ready gateway without listeners", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", true)}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "wildcard listener only on a gateway that is not ready", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", false, "mcps"), discoveredGateway("b", true)}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "one ready gateway without listeners and one with only a direct listener", obj: mcpLifecycleOperator("True", []interface{}{
			discoveredGateway("a", true),
			map[string]interface{}{"name": "b", "namespace": "b-ns", "ready": true, "gateway": map[string]interface{}{"name": "gw", "namespace": "gw-ns", "listeners": []interface{}{map[string]interface{}{"name": "mcp", "hostname": "mcp.example.com"}}}},
		}), reason: models.McpDeployReadinessNoWildcardListener},
		{name: "ready gateway with only a direct listener", obj: mcpLifecycleOperator("True", []interface{}{
			map[string]interface{}{"name": "a", "namespace": "a-ns", "ready": true, "gateway": map[string]interface{}{"name": "gw", "namespace": "gw-ns", "listeners": []interface{}{map[string]interface{}{"name": "mcp", "hostname": "mcp.example.com"}}}},
		}), reason: models.McpDeployReadinessNoWildcardListener},
		{name: "one usable gateway", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", true, "mcps")}), deployable: true, wantGateways: []string{"a"}},
		{name: "mixed list with one usable gateway", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", false, "mcps"), discoveredGateway("b", true), discoveredGateway("c", true, "mcp-direct", "mcp-wild")}), deployable: true, wantGateways: []string{"c"}},
		{name: "several usable gateways", obj: mcpLifecycleOperator("True", []interface{}{discoveredGateway("a", true, "mcps"), discoveredGateway("b", true, "mcp", "mcps")}), deployable: true, wantGateways: []string{"a", "b"}},
		{name: "malformed gateway entry is skipped", obj: mcpLifecycleOperator("True", []interface{}{"not-an-object", discoveredGateway("a", true, "mcps")}), deployable: true, wantGateways: []string{"a"}},
		{name: "entry with a non-boolean ready is skipped", obj: mcpLifecycleOperator("True", []interface{}{
			map[string]interface{}{"name": "a", "namespace": "a-ns", "ready": "true", "gateway": map[string]interface{}{"name": "gw", "namespace": "gw-ns", "listeners": []interface{}{map[string]interface{}{"name": "mcps", "hostname": "*.mcp.local"}}}},
		}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "entry without a namespace is skipped", obj: mcpLifecycleOperator("True", []interface{}{
			map[string]interface{}{"name": "a", "ready": true, "gateway": map[string]interface{}{"name": "gw", "namespace": "gw-ns", "listeners": []interface{}{map[string]interface{}{"name": "mcps", "hostname": "*.mcp.local"}}}},
		}), reason: models.McpDeployReadinessNoGatewayAvailable},
		{name: "malformed availableMCPGateways", obj: &unstructured.Unstructured{Object: map[string]interface{}{"status": map[string]interface{}{
			"conditions":           []interface{}{map[string]interface{}{"type": "Ready", "status": "True"}},
			"availableMCPGateways": "unexpected",
		}}}, reason: models.McpDeployReadinessGatewayStatusUnavailable, wantLogErr: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := EvaluateMcpGatewayReadiness(tt.obj, tt.getErr)
			if tt.wantLogErr {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
			}
			assert.True(t, got.GatewayRequired)
			assert.Equal(t, tt.deployable, got.Deployable)
			assert.Equal(t, tt.reason, got.Reason)
			names := make([]string, 0, len(got.Gateways))
			for _, g := range got.Gateways {
				names = append(names, g.ExtensionName)
			}
			assert.Equal(t, tt.wantGateways, nilIfEmpty(names))
		})
	}
}

func nilIfEmpty(s []string) []string {
	if len(s) == 0 {
		return nil
	}
	return s
}

// The gateway list keeps the extension's own namespace apart from its Gateway's, and keeps
// only wildcard listeners: the extension's direct listener can't take per-server routes.
func TestEvaluateMcpGatewayReadinessGateways(t *testing.T) {
	got, err := EvaluateMcpGatewayReadiness(NewMockMCPLifecycleOperator(), nil)
	require.NoError(t, err)
	assert.Equal(t, []models.McpAvailableGateway{{
		ExtensionName:      "mcp-gateway-extension",
		ExtensionNamespace: "mcp-system",
		Gateway: models.McpGatewayTarget{
			Name:      "mcp-gateway",
			Namespace: "gateway-system",
			Listeners: []models.McpGatewayListener{
				{Name: "mcps", Hostname: "*.mcp.example.com"},
			},
		},
	}}, got.Gateways)

	withUnnamedListener := mcpLifecycleOperator("True", []interface{}{
		map[string]interface{}{"name": "a", "namespace": "a-ns", "ready": true, "gateway": map[string]interface{}{
			"name": "gw", "namespace": "gw-ns",
			"listeners": []interface{}{map[string]interface{}{"hostname": "*.x.local"}, map[string]interface{}{"name": "mcps", "hostname": "*.mcp.local"}},
		}},
	})
	got, err = EvaluateMcpGatewayReadiness(withUnnamedListener, nil)
	require.NoError(t, err)
	require.Len(t, got.Gateways, 1)
	assert.Equal(t, []models.McpGatewayListener{{Name: "mcps", Hostname: "*.mcp.local"}}, got.Gateways[0].Gateway.Listeners)
}

// The deploy modal offers every listener it is given, so the answer must hold wildcard
// listeners only and no gateway without one.
func TestEvaluateMcpGatewayReadinessListsOnlyWildcardListeners(t *testing.T) {
	listener := func(name, hostname string) interface{} {
		return map[string]interface{}{"name": name, "hostname": hostname}
	}
	gateway := func(name string, listeners ...interface{}) interface{} {
		return map[string]interface{}{"name": name, "namespace": name + "-ns", "ready": true, "gateway": map[string]interface{}{
			"name": "gw-" + name, "namespace": "gw-ns", "listeners": listeners,
		}}
	}
	got, err := EvaluateMcpGatewayReadiness(mcpLifecycleOperator("True", []interface{}{
		gateway("direct-only", listener("mcp", "mcp.example.com")),
		gateway("mixed", listener("mcp", "mcp.example.com"), listener("mcps", "*.mcp.example.com"), listener("bare", ""), listener("star", "*example.com")),
		gateway("no-listeners"),
		gateway("wildcards", listener("a", "*.a.example.com"), listener("b", "*.b.example.com")),
	}), nil)
	require.NoError(t, err)

	listed := map[string][]string{}
	for _, g := range got.Gateways {
		require.NotEmpty(t, g.Gateway.Listeners, "gateway %q is listed without a listener", g.ExtensionName)
		for _, l := range g.Gateway.Listeners {
			assert.Truef(t, strings.HasPrefix(l.Hostname, "*."), "listener %q of %q is not a wildcard one", l.Name, g.ExtensionName)
			listed[g.ExtensionName] = append(listed[g.ExtensionName], l.Name)
		}
	}
	assert.Equal(t, map[string][]string{"mixed": {"mcps"}, "wildcards": {"a", "b"}}, listed)
}

func TestStaticMCPLifecycleOperatorReader(t *testing.T) {
	obj := NewMockMCPLifecycleOperator()
	got, err := StaticMCPLifecycleOperatorReader{Object: obj}.Get(context.Background())
	require.NoError(t, err)
	got.SetName("changed")
	assert.Equal(t, "default", obj.GetName(), "reader must return a copy")

	readiness, err := EvaluateMcpGatewayReadiness(NewMockMCPLifecycleOperator(), nil)
	require.NoError(t, err)
	assert.True(t, readiness.Deployable, "mock-mode operator should allow deploys")

	_, err = StaticMCPLifecycleOperatorReader{Err: errors.New("boom")}.Get(context.Background())
	require.Error(t, err)
}

func TestServiceAccountRESTConfig(t *testing.T) {
	restore := func() {
		inClusterConfig = rest.InClusterConfig
		localKubeconfig = helper.GetKubeconfig
	}
	t.Cleanup(restore)

	t.Run("prefers in-cluster config and keeps the rotating token file", func(t *testing.T) {
		inClusterConfig = func() (*rest.Config, error) {
			return &rest.Config{Host: "https://in-cluster", BearerTokenFile: "/var/run/secrets/kubernetes.io/serviceaccount/token"}, nil
		}
		localKubeconfig = func() (*rest.Config, error) {
			t.Fatal("kubeconfig must not be used in cluster")
			return nil, nil
		}
		cfg, err := serviceAccountRESTConfig()
		require.NoError(t, err)
		assert.Equal(t, "https://in-cluster", cfg.Host)
		assert.Equal(t, "/var/run/secrets/kubernetes.io/serviceaccount/token", cfg.BearerTokenFile)
	})

	t.Run("falls back to kubeconfig outside a cluster", func(t *testing.T) {
		inClusterConfig = func() (*rest.Config, error) { return nil, rest.ErrNotInCluster }
		localKubeconfig = func() (*rest.Config, error) { return &rest.Config{Host: "https://local"}, nil }
		cfg, err := serviceAccountRESTConfig()
		require.NoError(t, err)
		assert.Equal(t, "https://local", cfg.Host)
	})

	t.Run("does not fall back when the in-cluster config is broken", func(t *testing.T) {
		inClusterConfig = func() (*rest.Config, error) { return nil, errors.New("token file unreadable") }
		localKubeconfig = func() (*rest.Config, error) {
			t.Fatal("kubeconfig must not be used when in-cluster config fails")
			return nil, nil
		}
		_, err := serviceAccountRESTConfig()
		require.Error(t, err)
	})
}
