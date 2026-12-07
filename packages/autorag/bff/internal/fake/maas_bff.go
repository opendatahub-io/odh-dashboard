package fake

import (
	"context"
	"fmt"
	"sync/atomic"
	"time"

	"github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
)

type MaaSBFFClient struct {
	keyCounter atomic.Int64
}

func (c *MaaSBFFClient) ListSubscriptions(context.Context) ([]models.MaaSSubscription, error) {
	return []models.MaaSSubscription{
		{
			Name:        "default-subscription",
			DisplayName: "Default subscription",
			Priority:    1,
		},
	}, nil
}

func (c *MaaSBFFClient) ListModels(context.Context) ([]models.MaaSNativeModel, error) {
	return []models.MaaSNativeModel{
		{
			ID:      "granite-3-8b-instruct",
			OwnedBy: "maas-models",
			Ready:   true,
			Subscriptions: []models.MaaSSubscriptionRef{
				{Name: "default-subscription"},
			},
			ModelDetails: &models.MaaSModelDetails{
				DisplayName: "Granite 3 8B Instruct",
				Description: "IBM Granite 3 8B instruction-tuned language model.",
			},
		},
		{
			ID:      "embedding-model",
			OwnedBy: "maas-models",
			Ready:   true,
			Subscriptions: []models.MaaSSubscriptionRef{
				{Name: "default-subscription"},
			},
		},
		{
			ID:      "other-subscription-model",
			OwnedBy: "maas-models",
			Ready:   true,
			Subscriptions: []models.MaaSSubscriptionRef{
				{Name: "other-subscription"},
			},
		},
	}, nil
}

func (c *MaaSBFFClient) CreateAPIKey(
	_ context.Context,
	request models.MaaSAPIKeyCreateRequest,
) (models.MaaSAPIKeyCreateResponse, error) {
	id := c.keyCounter.Add(1)
	return models.MaaSAPIKeyCreateResponse{
		ID:        fmt.Sprintf("fake-key-%d", id),
		Key:       fmt.Sprintf("fake-api-key-%d", id),
		Name:      request.Name,
		ExpiresAt: func() *time.Time { value := time.Now().Add(24 * time.Hour); return &value }(),
	}, nil
}

func (c *MaaSBFFClient) SearchAPIKeys(
	context.Context,
	models.MaaSAPIKeySearchRequest,
) ([]models.MaaSAPIKeyMetadata, error) {
	return []models.MaaSAPIKeyMetadata{}, nil
}

func (c *MaaSBFFClient) RevokeAPIKey(context.Context, string) error {
	return nil
}

var _ maas.MaaSBFFClientInterface = (*MaaSBFFClient)(nil)
