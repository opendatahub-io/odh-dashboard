package repositories

import (
	"io"
	"log/slog"
	"testing"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
)

func TestNewRepositoriesUsesTheConfiguredAITenantNamespace(t *testing.T) {
	cfg := config.EnvConfig{AITenantNamespace: "other-ai-tenants", MaaSSubscriptionNamespace: "default-tenant-namespace"}
	repos, err := NewRepositories(slog.New(slog.NewTextHandler(io.Discard, nil)), nil, cfg, nil, nil, nil, nil, nil, nil, nil)
	if err != nil {
		t.Fatalf("NewRepositories: %v", err)
	}
	if repos.AITenants.namespace != cfg.AITenantNamespace {
		t.Fatalf("namespace = %q, want %q", repos.AITenants.namespace, cfg.AITenantNamespace)
	}
}
