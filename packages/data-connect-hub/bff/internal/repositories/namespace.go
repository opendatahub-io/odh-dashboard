package repositories

import (
	"context"
	"fmt"
	"log/slog"
	"sort"
	"sync"
	"time"

	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
)

type NamespaceRepository struct{}

// NamespaceAccessCheck describes one authorization check that a namespace must satisfy.
type NamespaceAccessCheck struct {
	Verb     string
	Group    string
	Resource string
}

const (
	namespaceAccessWorkers = 16
	namespaceAccessTimeout = 30 * time.Second
)

func NewNamespaceRepository() *NamespaceRepository {
	return &NamespaceRepository{}
}

func (r *NamespaceRepository) GetNamespaces(client k8s.KubernetesClientInterface, ctx context.Context, identity *k8s.RequestIdentity) ([]models.NamespaceModel, error) {

	namespaces, err := client.GetNamespaces(ctx, identity)
	if err != nil {
		return nil, fmt.Errorf("error fetching namespaces: %w", err)
	}

	var namespaceModels = []models.NamespaceModel{}
	for _, ns := range namespaces {
		namespaceModels = append(namespaceModels, models.NewNamespaceModelFromNamespace(ns.Name))
	}

	return namespaceModels, nil
}

// GetNamespacesWithAccess returns the visible namespaces where the caller has every requested
// access. Cluster administrators receive all visible namespaces without per-namespace reviews.
func (r *NamespaceRepository) GetNamespacesWithAccess(
	ctx context.Context,
	client k8s.KubernetesClientInterface,
	identity *k8s.RequestIdentity,
	checks []NamespaceAccessCheck,
) ([]models.NamespaceModel, error) {
	if len(checks) == 0 {
		return nil, fmt.Errorf("at least one access check is required")
	}

	namespaces, err := client.GetNamespaces(ctx, identity)
	if err != nil {
		return nil, fmt.Errorf("error fetching namespaces: %w", err)
	}

	isAdmin, adminErr := client.IsClusterAdmin(identity)
	if adminErr != nil {
		slog.Default().Warn("failed to determine cluster admin status for namespace access", "error", adminErr)
	} else if isAdmin {
		result := make([]models.NamespaceModel, 0, len(namespaces))
		for _, namespace := range namespaces {
			result = append(result, models.NewNamespaceModelFromNamespace(namespace.Name))
		}
		return result, nil
	}

	ctx, cancel := context.WithTimeout(ctx, namespaceAccessTimeout)
	defer cancel()

	allowed := make([]string, 0, len(namespaces))
	var mu sync.Mutex
	var wg sync.WaitGroup
	sem := make(chan struct{}, namespaceAccessWorkers)

	for _, namespace := range namespaces {
		wg.Add(1)
		go func(name string) {
			defer wg.Done()

			select {
			case <-ctx.Done():
				return
			case sem <- struct{}{}:
			}
			defer func() { <-sem }()

			for _, check := range checks {
				allowedCheck, err := client.CanAccessResource(
					ctx, identity, name, check.Verb, check.Group, check.Resource,
				)
				if err != nil {
					slog.Default().Warn(
						"namespace access check failed",
						"namespace", name,
						"verb", check.Verb,
						"group", check.Group,
						"resource", check.Resource,
						"error", err,
					)
					return
				}
				if !allowedCheck {
					return
				}
			}

			mu.Lock()
			allowed = append(allowed, name)
			mu.Unlock()
		}(namespace.Name)
	}
	wg.Wait()

	sort.Strings(allowed)
	result := make([]models.NamespaceModel, 0, len(allowed))
	for _, name := range allowed {
		result = append(result, models.NewNamespaceModelFromNamespace(name))
	}
	return result, nil
}
