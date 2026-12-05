package handlers

import (
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/kubeflow/hub/ui/bff/internal/api"
	"github.com/kubeflow/hub/ui/bff/internal/config"
	k8s "github.com/kubeflow/hub/ui/bff/internal/integrations/kubernetes"
	redhatrepos "github.com/kubeflow/hub/ui/bff/internal/redhat/repositories"
)

// newMcpDeployGateTestAppWithAccess serves the real routes with the given auth method and
// fake answers for both access checks a deploy with a gateway needs.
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

// fakeConfigMapsAccessChecker answers ConfigMap access checks and records who each one asked
// about: a named user, or the caller whose token the client carries.
type fakeConfigMapsAccessChecker struct {
	allowed  bool
	checkErr error

	mu     sync.Mutex
	checks []string
}

func (c *fakeConfigMapsAccessChecker) UserCanCreateConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, identity *k8s.RequestIdentity, namespace string) (bool, error) {
	return c.record("user " + identity.UserID + " " + namespace)
}

func (c *fakeConfigMapsAccessChecker) CallerCanCreateConfigMaps(_ context.Context, _ k8s.KubernetesClientInterface, namespace string) (bool, error) {
	return c.record("caller " + namespace)
}

func (c *fakeConfigMapsAccessChecker) record(check string) (bool, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.checks = append(c.checks, check)
	return c.allowed, c.checkErr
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
