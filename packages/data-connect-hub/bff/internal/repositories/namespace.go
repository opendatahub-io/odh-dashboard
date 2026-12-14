package repositories

import (
	"context"
	"fmt"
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

// NamespaceAccessFailure records an access check that could not be completed. The namespace is
// excluded from the result, and the caller can surface that the list may be incomplete.
type NamespaceAccessFailure struct {
	Namespace string
	Verb      string
	Group     string
	Resource  string
	Message   string
}

const namespaceAccessWorkers = 16

// A variable so tests can shorten the deadline.
var namespaceAccessTimeout = 60 * time.Second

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
) ([]models.NamespaceModel, []NamespaceAccessFailure, error) {
	if len(checks) == 0 {
		return nil, nil, fmt.Errorf("at least one access check is required")
	}

	namespaces, err := client.GetNamespaces(ctx, identity)
	if err != nil {
		return nil, nil, fmt.Errorf("error fetching namespaces: %w", err)
	}

	// A cluster admin has every permission; skip per-namespace reviews. If the admin check fails,
	// fall through to the explicit checks rather than granting access.
	isAdmin, adminErr := client.IsClusterAdmin(identity)
	if adminErr == nil && isAdmin {
		names := make([]string, 0, len(namespaces))
		for _, namespace := range namespaces {
			names = append(names, namespace.Name)
		}
		sort.Strings(names)
		return namespaceModelsFromNames(names), nil, nil
	}

	ctx, cancel := context.WithTimeout(ctx, namespaceAccessTimeout)
	defer cancel()

	allowed := make([]string, 0, len(namespaces))
	failures := make([]NamespaceAccessFailure, 0)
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
					mu.Lock()
					failures = append(failures, NamespaceAccessFailure{
						Namespace: name,
						Verb:      check.Verb,
						Group:     check.Group,
						Resource:  check.Resource,
						Message:   err.Error(),
					})
					mu.Unlock()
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

	if ctx.Err() != nil {
		return nil, failures, fmt.Errorf("namespace access checks did not complete: %w", ctx.Err())
	}

	sort.Strings(allowed)
	return namespaceModelsFromNames(allowed), failures, nil
}

func namespaceModelsFromNames(names []string) []models.NamespaceModel {
	result := make([]models.NamespaceModel, 0, len(names))
	for _, name := range names {
		result = append(result, models.NewNamespaceModelFromNamespace(name))
	}
	return result
}
