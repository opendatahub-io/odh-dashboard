package repositories

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"

	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime"
	"k8s.io/client-go/dynamic"
	dynamicfake "k8s.io/client-go/dynamic/fake"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/models"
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

func newFakeAITenantClient() dynamic.Interface {
	return dynamicfake.NewSimpleDynamicClient(runtime.NewScheme(), &unstructured.Unstructured{Object: map[string]any{
		"apiVersion": "maas.opendatahub.io/v1alpha1",
		"kind":       "AITenant",
		"metadata":   map[string]any{"name": "research", "namespace": config.DefaultAITenantNamespace},
		"status":     map[string]any{"tenantNamespace": "ai-tenant-research"},
	}})
}

func TestAITenantClientReuse(t *testing.T) {
	client := newFakeAITenantClient()
	creations := 0
	repo := NewAITenantsRepository(config.DefaultAITenantNamespace, func() (dynamic.Interface, error) {
		creations++
		return client, nil
	})

	// Requests run at the same time, so the race detector checks the lock too.
	var lookups sync.WaitGroup
	for range 2 {
		lookups.Add(1)
		go func() {
			defer lookups.Done()
			namespace, err := repo.TenantNamespace(context.Background(), models.TenantInfo{Name: "research"})
			if err != nil || namespace != "ai-tenant-research" {
				t.Errorf("TenantNamespace = %q, %v", namespace, err)
			}
		}()
	}
	lookups.Wait()
	if creations != 1 {
		t.Fatalf("client created %d times, want 1", creations)
	}
}

func TestAITenantClientInitializationRetry(t *testing.T) {
	client := newFakeAITenantClient()
	setupErr := errors.New("temporary credentials failure")
	creations := 0
	repo := NewAITenantsRepository(config.DefaultAITenantNamespace, func() (dynamic.Interface, error) {
		creations++
		if creations == 1 {
			return nil, setupErr
		}
		return client, nil
	})

	tenant := models.TenantInfo{Name: "research"}
	if _, err := repo.TenantNamespace(context.Background(), tenant); !errors.Is(err, setupErr) {
		t.Fatalf("first lookup error = %v, want %v", err, setupErr)
	}
	if _, err := repo.TenantNamespace(context.Background(), tenant); err != nil {
		t.Fatal(err)
	}
	if creations != 2 {
		t.Fatalf("client created %d times, want 2", creations)
	}
}
