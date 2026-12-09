package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"slices"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

// newMcpDeployGateTestAppWithAccess serves the real routes with fake answers for the access checks on MCP servers and ConfigMaps.
func newMcpDeployGateTestAppWithAccess(
	t *testing.T,
	authMethod string,
	reader redhatrepos.MCPLifecycleOperatorReader,
	client *mcpServersAccessKubeClient,
	checker *fakeConfigMapsAccessChecker,
) http.Handler {
	t.Helper()
	originalReader := newMcpLifecycleOperatorReader
	newMcpLifecycleOperatorReader = func(*api.App) redhatrepos.MCPLifecycleOperatorReader { return reader }
	originalChecker := newConfigMapsAccessChecker
	newConfigMapsAccessChecker = func(*api.App) configMapsAccessChecker { return checker }
	t.Cleanup(func() {
		newMcpLifecycleOperatorReader = originalReader
		newConfigMapsAccessChecker = originalChecker
	})

	app := api.NewTestApp(
		config.EnvConfig{AuthMethod: authMethod, DeploymentMode: config.DeploymentModeFederated},
		noopLogger(),
		&mcpServersAccessKubeFactory{client: client},
		nil,
	)
	return app.Routes()
}

// fakeConfigMapsAccessChecker answers ConfigMap access checks and records what each asked, and about whom.
type fakeConfigMapsAccessChecker struct {
	allowed bool
	// denied are the verbs that are refused although allowed is true.
	denied []string
	// allowFirst is the number of checks that pass before allowed and denied apply.
	allowFirst int
	checkErr   error

	mu     sync.Mutex
	checks []string
}

func (c *fakeConfigMapsAccessChecker) UserCanVerbConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace, verb string) (bool, error) {
	return c.record("user "+identity.UserID+" "+namespace, verb)
}

func (c *fakeConfigMapsAccessChecker) CallerCanVerbConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, namespace, verb string) (bool, error) {
	return c.record("caller "+namespace, verb)
}

func (c *fakeConfigMapsAccessChecker) record(subject, verb string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checks = append(c.checks, subject+" "+verb)
	if len(c.checks) <= c.allowFirst {
		return true, nil
	}
	return c.allowed && !slices.Contains(c.denied, verb), c.checkErr
}

func (c *fakeConfigMapsAccessChecker) recordedChecks() []string {
	c.mu.Lock()
	defer c.mu.Unlock()
	return append([]string(nil), c.checks...)
}

func decodeMcpForbidden(t *testing.T, body []byte) mcpForbiddenError {
	t.Helper()
	var envelope mcpForbiddenEnvelope
	require.NoError(t, json.Unmarshal(body, &envelope))
	return envelope.Error
}
