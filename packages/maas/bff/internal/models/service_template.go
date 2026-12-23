package models

import "time"

// ServiceTemplateModel is the model a service template gives access to, with its token limits.
// DisplayName and Kind are read only and ignored in requests.
type ServiceTemplateModel struct {
	Name            string           `json:"name"`
	Namespace       string           `json:"namespace"`
	DisplayName     string           `json:"displayName,omitempty"`
	Kind            string           `json:"kind,omitempty"`
	Unlimited       bool             `json:"unlimited"`
	TokenRateLimits []TokenRateLimit `json:"tokenRateLimits,omitempty"`
}

// ServiceTemplate is a service template as the MaaS admin sees it.
type ServiceTemplate struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	Description string `json:"description,omitempty"`
	// Models always has exactly one entry.
	Models            []ServiceTemplateModel `json:"models"`
	InferencePriority *int32                 `json:"inferencePriority,omitempty"`
	// ResourceVersion is sent back on update, so that a change made by someone else is not overwritten.
	ResourceVersion          string    `json:"resourceVersion"`
	CreatedAt                time.Time `json:"createdAt"`
	UpdatedAt                time.Time `json:"updatedAt"`
	EnabledOrganizationCount int       `json:"enabledOrganizationCount"`
}

// CreateServiceTemplateRequest is the request body for creating a service template.
type CreateServiceTemplateRequest struct {
	DisplayName       string                 `json:"displayName"`
	Description       string                 `json:"description,omitempty"`
	Models            []ServiceTemplateModel `json:"models"`
	InferencePriority *int32                 `json:"inferencePriority,omitempty"`
}

// UpdateServiceTemplateRequest is the request body for updating a service template.
// It replaces every editable field. Models names the current model with its new limits.
type UpdateServiceTemplateRequest struct {
	DisplayName       string                 `json:"displayName"`
	Description       string                 `json:"description,omitempty"`
	Models            []ServiceTemplateModel `json:"models"`
	InferencePriority *int32                 `json:"inferencePriority,omitempty"`
	ResourceVersion   string                 `json:"resourceVersion"`
}
