package models

import "time"

// MaaSNativeModel is the upstream OpenAI-compatible MaaS model shape.
// Optional metadata is retained only for translation into the AutoRAG contract.
type MaaSNativeModel struct {
	ID            string                `json:"id"`
	OwnedBy       string                `json:"owned_by,omitempty"`
	Ready         bool                  `json:"ready"`
	ModelDetails  *MaaSModelDetails     `json:"modelDetails,omitempty"`
	Subscriptions []MaaSSubscriptionRef `json:"subscriptions,omitempty"`
}

type MaaSModelDetails struct {
	DisplayName string `json:"displayName,omitempty"`
	Description string `json:"description,omitempty"`
}

// MaaSModel is the stable AutoRAG response model.
type MaaSModel struct {
	ID          string `json:"id"`
	DisplayName string `json:"display_name,omitempty"`
	Description string `json:"description,omitempty"`
	OwnedBy     string `json:"owned_by,omitempty"`
	Ready       bool   `json:"ready"`
}

type MaaSModelsData struct {
	Models []MaaSModel `json:"models"`
}

// MaaSSubscriptionRef is the enriched model-to-subscription metadata returned by
// the MaaS BFF. AutoRAG uses it to filter subscription-backed models because the
// MaaS BFF intentionally does not forward X-MaaS-Subscription to its upstream.
type MaaSSubscriptionRef struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName,omitempty"`
	Description string `json:"description,omitempty"`
}

// MaaSSubscription is the normalized source option exposed by AutoRAG.
// SecretName is deterministic and is never a credential; the Secret's values
// remain server-side.
type MaaSSubscription struct {
	Name        string `json:"name"`
	DisplayName string `json:"display_name"`
	Description string `json:"description,omitempty"`
	Priority    int32  `json:"priority"`
	SecretName  string `json:"secret_name"`
}

type MaaSSubscriptionsData struct {
	Subscriptions []MaaSSubscription `json:"subscriptions"`
}

type MaaSAPIKeyCreateRequest struct {
	Name         string `json:"name"`
	Description  string `json:"description,omitempty"`
	ExpiresIn    string `json:"expiresIn,omitempty"`
	Subscription string `json:"subscription"`
	Ephemeral    bool   `json:"ephemeral,omitempty"`
}

type MaaSAPIKeyCreateResponse struct {
	Key       string     `json:"key"`
	ID        string     `json:"id"`
	Name      string     `json:"name,omitempty"`
	Username  string     `json:"username,omitempty"`
	ExpiresAt *time.Time `json:"expiresAt,omitempty"`
}

type MaaSAPIKeySearchRequest struct {
	Filters    *MaaSAPIKeySearchFilters    `json:"filters,omitempty"`
	Sort       *MaaSAPIKeySearchSort       `json:"sort,omitempty"`
	Pagination *MaaSAPIKeySearchPagination `json:"pagination,omitempty"`
}

type MaaSAPIKeySearchFilters struct {
	Username     string   `json:"username,omitempty"`
	Subscription string   `json:"subscription,omitempty"`
	Status       []string `json:"status,omitempty"`
}

type MaaSAPIKeySearchSort struct {
	By    string `json:"by,omitempty"`
	Order string `json:"order,omitempty"`
}

type MaaSAPIKeySearchPagination struct {
	Limit  int `json:"limit,omitempty"`
	Offset int `json:"offset,omitempty"`
}

type MaaSAPIKeyMetadata struct {
	ID               string     `json:"id"`
	Name             string     `json:"name"`
	Username         string     `json:"username,omitempty"`
	SubscriptionName string     `json:"subscription,omitempty"`
	Status           string     `json:"status"`
	ExpirationDate   *time.Time `json:"expirationDate,omitempty"`
}

type MaaSAPIKeySearchResult struct {
	Keys    []MaaSAPIKeyMetadata
	HasMore bool
}
