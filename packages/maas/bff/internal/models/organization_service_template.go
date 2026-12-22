package models

import "time"

// ServiceTemplateStatus is the state of a service template for the caller's organization.
type ServiceTemplateStatus string

const (
	// ServiceTemplateEnabled means that the groups can call the model.
	ServiceTemplateEnabled ServiceTemplateStatus = "Enabled"
	// ServiceTemplatePending means that access is being set up or removed.
	ServiceTemplatePending ServiceTemplateStatus = "Pending"
	// ServiceTemplateDisabled also covers a template that was never enabled.
	ServiceTemplateDisabled ServiceTemplateStatus = "Disabled"
	// ServiceTemplateFailed means that access does not work and someone has to act.
	ServiceTemplateFailed ServiceTemplateStatus = "Failed"
)

// OrganizationServiceTemplate is a service template as the organization admin sees it.
type OrganizationServiceTemplate struct {
	ID          string `json:"id"`
	DisplayName string `json:"displayName"`
	Description string `json:"description,omitempty"`
	// Models always has exactly one entry.
	Models            []ServiceTemplateModel `json:"models"`
	InferencePriority *int32                 `json:"inferencePriority,omitempty"`
	CreatedAt         time.Time              `json:"createdAt"`
	UpdatedAt         time.Time              `json:"updatedAt"`
	OrganizationServiceTemplateAccess
	// HasOtherSubscription is true when the organization has another subscription for the same model.
	HasOtherSubscription bool `json:"hasOtherSubscription"`
}

// OrganizationServiceTemplateAccess is what an organization has for one service template.
type OrganizationServiceTemplateAccess struct {
	Status ServiceTemplateStatus `json:"status"`
	// StatusReason is set for Pending and Failed, and for Enabled when access works but something is wrong.
	StatusReason string   `json:"statusReason,omitempty"`
	Groups       []string `json:"groups"`
	// SubscriptionName is empty when the status is Disabled.
	SubscriptionName string `json:"subscriptionName,omitempty"`
}

// ServiceTemplateGroupsRequest is the request body for enabling a service template and for changing its groups.
type ServiceTemplateGroupsRequest struct {
	// Groups is the full list of plain group names.
	Groups []string `json:"groups"`
}
