package fake

import (
	"context"
	"fmt"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	corek8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
)

type MaaSBFFClient struct {
	keyCounter atomic.Int64
	keys       []models.MaaSAPIKeyMetadata
	keysMu     sync.Mutex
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
	ctx context.Context,
	request models.MaaSAPIKeyCreateRequest,
) (models.MaaSAPIKeyCreateResponse, error) {
	id := c.keyCounter.Add(1)
	expiresAt := time.Now().Add(24 * time.Hour)
	metadata := models.MaaSAPIKeyMetadata{
		ID:               fmt.Sprintf("fake-key-%d", id),
		Name:             request.Name,
		SubscriptionName: request.Subscription,
		Status:           "active",
		ExpirationDate:   &expiresAt,
	}
	if identity, err := corek8s.IdentityFromContext(ctx); err == nil && identity != nil {
		metadata.Username = identity.UserID
	}
	c.keysMu.Lock()
	c.keys = append(c.keys, metadata)
	c.keysMu.Unlock()
	return models.MaaSAPIKeyCreateResponse{
		ID:        metadata.ID,
		Key:       fmt.Sprintf("fake-api-key-%d", id),
		Name:      request.Name,
		ExpiresAt: &expiresAt,
	}, nil
}

func (c *MaaSBFFClient) SearchAPIKeys(
	_ context.Context,
	request models.MaaSAPIKeySearchRequest,
) (models.MaaSAPIKeySearchResult, error) {
	c.keysMu.Lock()
	keys := append([]models.MaaSAPIKeyMetadata(nil), c.keys...)
	c.keysMu.Unlock()

	var filtered []models.MaaSAPIKeyMetadata
	for _, key := range keys {
		if key.ExpirationDate != nil && !key.ExpirationDate.After(time.Now()) {
			continue
		}
		if request.Filters != nil {
			if request.Filters.Username != "" && key.Username != request.Filters.Username {
				continue
			}
			if request.Filters.Subscription != "" &&
				key.SubscriptionName != request.Filters.Subscription {
				continue
			}
			if len(request.Filters.Status) > 0 {
				matchesStatus := false
				for _, status := range request.Filters.Status {
					if strings.EqualFold(status, key.Status) {
						matchesStatus = true
						break
					}
				}
				if !matchesStatus {
					continue
				}
			}
		}
		filtered = append(filtered, key)
	}

	limit, offset := len(filtered), 0
	if request.Pagination != nil {
		if request.Pagination.Limit > 0 {
			limit = request.Pagination.Limit
		}
		offset = request.Pagination.Offset
	}
	if offset >= len(filtered) {
		return models.MaaSAPIKeySearchResult{Keys: []models.MaaSAPIKeyMetadata{}}, nil
	}
	end := offset + limit
	if end > len(filtered) {
		end = len(filtered)
	}
	return models.MaaSAPIKeySearchResult{
		Keys:    filtered[offset:end],
		HasMore: end < len(filtered),
	}, nil
}

var _ maas.MaaSBFFClientInterface = (*MaaSBFFClient)(nil)
