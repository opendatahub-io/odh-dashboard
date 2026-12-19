package api

import (
	"fmt"
	"io"
	"log/slog"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	k8sclient "k8s.io/client-go/kubernetes"
	k8sfake "k8s.io/client-go/kubernetes/fake"
	"k8s.io/client-go/rest"
)

// TestInitPortForwardManagerIsDevOnly verifies the maas-api discovery
// port-forward manager is only created in DevMode with a real Kubernetes
// client: production and mock deployments must never instantiate it.
func TestInitPortForwardManagerIsDevOnly(t *testing.T) {
	oldGetKubeconfig := getKubeconfig
	oldNewK8sClientset := newK8sClientset
	oldNewPortForwardManager := newPortForwardManager
	t.Cleanup(func() {
		getKubeconfig = oldGetKubeconfig
		newK8sClientset = oldNewK8sClientset
		newPortForwardManager = oldNewPortForwardManager
	})

	getKubeconfig = func() (*rest.Config, error) { return &rest.Config{}, nil }
	newK8sClientset = func(*rest.Config) (k8sclient.Interface, error) { return k8sfake.NewSimpleClientset(), nil }
	newPortForwardManager = func(*rest.Config, k8sclient.Interface, *slog.Logger) *k8s.PortForwardManager {
		return &k8s.PortForwardManager{}
	}
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	if initPortForwardManager(config.EnvConfig{DevMode: true}, logger) == nil {
		t.Fatal("expected manager in DevMode")
	}
	if initPortForwardManager(config.EnvConfig{}, logger) != nil {
		t.Fatal("expected no manager outside DevMode")
	}
	if initPortForwardManager(config.EnvConfig{DevMode: true, MockK8Client: true}, logger) != nil {
		t.Fatal("expected no manager with a mock Kubernetes client")
	}
}

// TestInitPortForwardManagerToleratesMissingKubeconfig verifies the BFF still
// starts (without port-forwarding) when DevMode is on but no kubeconfig is
// available — e.g. a developer running fully mocked.
func TestInitPortForwardManagerToleratesMissingKubeconfig(t *testing.T) {
	oldGetKubeconfig := getKubeconfig
	t.Cleanup(func() { getKubeconfig = oldGetKubeconfig })

	getKubeconfig = func() (*rest.Config, error) { return nil, fmt.Errorf("no kubeconfig") }
	logger := slog.New(slog.NewTextHandler(io.Discard, nil))

	if initPortForwardManager(config.EnvConfig{DevMode: true}, logger) != nil {
		t.Fatal("expected no manager when kubeconfig is unavailable")
	}
}
