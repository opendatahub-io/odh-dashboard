package repositories

import (
	"context"
	"fmt"
	"sort"
	"sync"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"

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
// Message is safe to return to API callers; Detail is for server-side logs only because client
// errors can contain internal endpoints.
type NamespaceAccessFailure struct {
	Namespace string
	Verb      string
	Group     string
	Resource  string
	Message   string
	Detail    string
}

const namespaceAccessCheckFailedMessage = "access check could not be completed"

const namespaceAccessWorkers = 16

// A variable so tests can shorten the deadline.
var namespaceAccessTimeout = config.DefaultNamespaceAccessTimeout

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
	isAdmin, adminErr := client.IsClusterAdmin(ctx, identity)
	if adminErr == nil && isAdmin {
		names := make([]string, 0, len(namespaces))
		for _, namespace := range namespaces {
			names = append(names, namespace.Name)
		}
		sort.Strings(names)
		return namespaceModelsFromNames(names), nil, nil
	}

	parentCtx := ctx
	ctx, cancel := context.WithTimeout(ctx, namespaceAccessTimeout)
	defer cancel()

	allowed := make([]string, 0, len(namespaces))
	failures := make([]NamespaceAccessFailure, 0)
	completed := make(map[string]struct{}, len(namespaces))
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
						Message:   namespaceAccessCheckFailedMessage,
						Detail:    err.Error(),
					})
					completed[name] = struct{}{}
					mu.Unlock()
					return
				}
				if !allowedCheck {
					mu.Lock()
					completed[name] = struct{}{}
					mu.Unlock()
					return
				}
			}

			mu.Lock()
			allowed = append(allowed, name)
			completed[name] = struct{}{}
			mu.Unlock()
		}(namespace.Name)
	}
	wg.Wait()

	// A canceled parent request means the caller is gone; do not synthesize a partial response.
	if parentCtx.Err() == context.Canceled {
		return nil, failures, fmt.Errorf("namespace access checks did not complete: %w", parentCtx.Err())
	}

	// A deadline (the repository's own or the handler's request budget) is different: return the
	// namespaces whose checks completed and record the ones that did not, so the caller can use the
	// partial list and warn about it before the HTTP write deadline.
	if ctx.Err() == context.DeadlineExceeded || parentCtx.Err() == context.DeadlineExceeded {
		firstCheck := checks[0]
		mu.Lock()
		for _, namespace := range namespaces {
			if _, ok := completed[namespace.Name]; ok {
				continue
			}
			failures = append(failures, NamespaceAccessFailure{
				Namespace: namespace.Name,
				Verb:      firstCheck.Verb,
				Group:     firstCheck.Group,
				Resource:  firstCheck.Resource,
				Message:   "access checks did not complete before the timeout",
			})
		}
		mu.Unlock()
	}

	sort.Strings(allowed)
	sort.Slice(failures, func(i, j int) bool {
		if failures[i].Namespace != failures[j].Namespace {
			return failures[i].Namespace < failures[j].Namespace
		}
		if failures[i].Verb != failures[j].Verb {
			return failures[i].Verb < failures[j].Verb
		}
		if failures[i].Group != failures[j].Group {
			return failures[i].Group < failures[j].Group
		}
		return failures[i].Resource < failures[j].Resource
	})
	return namespaceModelsFromNames(allowed), failures, nil
}

func namespaceModelsFromNames(names []string) []models.NamespaceModel {
	result := make([]models.NamespaceModel, 0, len(names))
	for _, name := range names {
		result = append(result, models.NewNamespaceModelFromNamespace(name))
	}
	return result
}
