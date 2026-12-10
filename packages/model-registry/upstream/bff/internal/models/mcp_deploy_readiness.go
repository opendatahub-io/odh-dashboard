package models

// McpDeployReadinessReason explains why a catalog MCP server cannot be deployed.
// The frontend owns the user-facing text for each reason.
type McpDeployReadinessReason string

const (
	// McpDeployReadinessOperatorNotReady means the MCPLifecycleOperator CR is missing
	// or its Ready condition is not True.
	McpDeployReadinessOperatorNotReady McpDeployReadinessReason = "OPERATOR_NOT_READY"
	// McpDeployReadinessGatewayStatusUnavailable means gateway availability could not be
	// determined (for example the MCPLifecycleOperator CR could not be read).
	McpDeployReadinessGatewayStatusUnavailable McpDeployReadinessReason = "GATEWAY_STATUS_UNAVAILABLE"
	// McpDeployReadinessNoGatewayAvailable means no ready MCP gateway with a usable
	// listener is available on the cluster.
	McpDeployReadinessNoGatewayAvailable McpDeployReadinessReason = "NO_GATEWAY_AVAILABLE"
)

// McpServerDeployReadiness reports whether a catalog MCP server can be deployed.
type McpServerDeployReadiness struct {
	// GatewayRequired is true when the server can only be deployed with an MCP gateway.
	GatewayRequired bool `json:"gatewayRequired"`
	// Deployable is false when a deployment prerequisite is missing.
	Deployable bool `json:"deployable"`
	// Reason and Message are set only when Deployable is false.
	Reason  McpDeployReadinessReason `json:"reason,omitempty"`
	Message string                   `json:"message,omitempty"`
}

// McpPrerequisiteState says whether a prerequisite exists in the namespace.
type McpPrerequisiteState string

const (
	McpPrerequisiteFound   McpPrerequisiteState = "found"
	McpPrerequisiteMissing McpPrerequisiteState = "missing"
	// McpPrerequisiteUnknown is reported when the object could not be read.
	McpPrerequisiteUnknown McpPrerequisiteState = "unknown"
)

type McpPrerequisiteStatus struct {
	Name  string               `json:"name"`
	State McpPrerequisiteState `json:"state"`
}

// McpAccessState says whether the caller may do something in the namespace.
type McpAccessState string

const (
	McpAccessAllowed McpAccessState = "allowed"
	McpAccessDenied  McpAccessState = "denied"
	// McpAccessUnknown is reported when the access was not checked or the check got no answer.
	McpAccessUnknown McpAccessState = "unknown"
)

// McpPrerequisiteNames are the objects an MCP server needs in a namespace, by kind.
type McpPrerequisiteNames struct {
	ServiceAccounts []string
	ConfigMaps      []string
	Secrets         []string
}

// McpDeployPrerequisitesStatus says which of an MCP server's prerequisites exist in a namespace.
type McpDeployPrerequisitesStatus struct {
	ServiceAccounts []McpPrerequisiteStatus `json:"serviceAccounts"`
	ConfigMaps      []McpPrerequisiteStatus `json:"configMaps"`
	Secrets         []McpPrerequisiteStatus `json:"secrets"`
	// ConfigMapCreateAccess is checked only when the request names a ConfigMap.
	ConfigMapCreateAccess McpAccessState `json:"configMapCreateAccess"`
}
