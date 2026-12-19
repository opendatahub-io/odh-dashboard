package repositories

import (
	"context"
	"log/slog"
)

// MockAccessReviewRepository returns canned results for development and tests.
type MockAccessReviewRepository struct {
	logger  *slog.Logger
	Allowed bool
	Err     error
	// Hook allows per-call customization; if set it is used instead of Allowed/Err.
	Hook func(ctx context.Context, group, resource, verb, namespace, name string) (bool, error)
}

// NewMockAccessReviewRepository creates a mock that always allows.
func NewMockAccessReviewRepository(logger *slog.Logger) *MockAccessReviewRepository {
	return &MockAccessReviewRepository{logger: logger, Allowed: true}
}

func (m *MockAccessReviewRepository) CheckAccess(ctx context.Context, group, resource, verb, namespace, name string) (bool, error) {
	if m.Hook != nil {
		return m.Hook(ctx, group, resource, verb, namespace, name)
	}
	if m.Err != nil {
		return false, m.Err
	}
	m.logger.Debug("Mock access review", slog.String("group", group), slog.String("resource", resource), slog.String("verb", verb), slog.String("namespace", namespace), slog.String("name", name), slog.Bool("allowed", m.Allowed))
	return m.Allowed, nil
}
