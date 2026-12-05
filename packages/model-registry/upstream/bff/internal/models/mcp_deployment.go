package models

type McpDeploymentCondition struct {
	Type               string `json:"type"`
	Status             string `json:"status"`
	LastTransitionTime string `json:"lastTransitionTime,omitempty"`
	Reason             string `json:"reason,omitempty"`
	Message            string `json:"message,omitempty"`
}

type McpDeploymentAddress struct {
	URL string `json:"url"`
}

// McpDeploymentGateway is the gateway integration set on a deployed MCPServer.
type McpDeploymentGateway struct {
	Provider  string `json:"provider"`
	ConfigRef string `json:"configRef,omitempty"`
}

// McpDeploymentGatewayRef selects the MCP gateway and listener for a new deployment.
// The values must match an entry of the deploy readiness gateways.
type McpDeploymentGatewayRef struct {
	ExtensionName      string `json:"extensionName"`
	ExtensionNamespace string `json:"extensionNamespace"`
	Listener           string `json:"listener"`
}

// McpDeployment represents a deployed MCPServer instance, flattened from the
// mcp.x-k8s.io/v1beta1 MCPServer CRD for API consumption.
type McpDeployment struct {
	Name        string `json:"name"`
	DisplayName string `json:"displayName,omitempty"`
	ServerName  string `json:"serverName,omitempty"`
	// RegistryServer and RegistryVersion trace deployments from MCP Registry; ServerName traces catalog.
	RegistryServer  string `json:"registryServer,omitempty"`
	RegistryVersion string `json:"registryVersion,omitempty"`
	// RegistryServerDisplayName is resolved via an inter-BFF call to the MLflow BFF
	// (see docs/inter-bff-communication.md) when RegistryServer is set. It's best-effort:
	// left empty if the MLflow BFF is unreachable, not configured, or the server
	// can no longer be found, so consumers should fall back to RegistryServer.
	RegistryServerDisplayName string `json:"registryServerDisplayName,omitempty"`
	Namespace                 string `json:"namespace"`
	UID                       string `json:"uid"`
	CreationTimestamp         string `json:"creationTimestamp"`
	Image                     string `json:"image"`
	// Port and Path are from spec.config; consumers can build an access endpoint
	// URL without guessing the deployed container's listen address.
	Port       int32                    `json:"port"`
	Path       string                   `json:"path,omitempty"`
	YAML       string                   `json:"yaml,omitempty"`
	Conditions []McpDeploymentCondition `json:"conditions"`
	Address    *McpDeploymentAddress    `json:"address,omitempty"`
	Gateway    *McpDeploymentGateway    `json:"gateway,omitempty"`
	// ConfigMaps is set only in the create response: what became of each ConfigMap the
	// request asked for.
	ConfigMaps []McpDeploymentConfigMapResult `json:"configMaps,omitempty"`
}

// McpDeploymentConfigMapResult says whether a requested ConfigMap was created or was
// already in the namespace.
type McpDeploymentConfigMapResult struct {
	Name    string `json:"name"`
	Created bool   `json:"created"`
}

// McpProgressState is how far one part of a deployment's startup has got.
type McpProgressState string

const (
	McpProgressDone    McpProgressState = "done"
	McpProgressPending McpProgressState = "pending"
	McpProgressFailed  McpProgressState = "failed"
	// McpProgressUnknown is reported when the object could not be read.
	McpProgressUnknown McpProgressState = "unknown"
)

type McpProgressItem struct {
	State   McpProgressState `json:"state"`
	Message string           `json:"message,omitempty"`
}

// McpDeploymentGatewayProgress is the state of the objects that put a server behind its
// MCP gateway: the HTTPRoute on the listener and the gateway's registration of the server.
type McpDeploymentGatewayProgress struct {
	Route        McpProgressItem `json:"route"`
	Registration McpProgressItem `json:"registration"`
}

// McpDeploymentEvent is a Kubernetes event about the server's workload.
type McpDeploymentEvent struct {
	// Type is Normal or Warning.
	Type    string `json:"type"`
	Reason  string `json:"reason"`
	Message string `json:"message,omitempty"`
	// Timestamp is when the event was last seen. Kubernetes records a repeated event as one
	// object whose last time moves, so FirstTimestamp says how long it has been going on.
	Timestamp      string `json:"timestamp,omitempty"`
	FirstTimestamp string `json:"firstTimestamp,omitempty"`
	// Kind and Name identify the object the event is about (Deployment, ReplicaSet or Pod).
	Kind string `json:"kind"`
	Name string `json:"name"`
}

// McpDeploymentProgress adds what the MCPServer's own conditions don't say about a
// deployment that is starting.
type McpDeploymentProgress struct {
	// Gateway is set only for a server deployed with an MCP gateway.
	Gateway *McpDeploymentGatewayProgress `json:"gateway,omitempty"`
	// EventsReadable is false when the workload or its events could not be read, so an
	// empty Events does not mean nothing has happened yet.
	EventsReadable bool `json:"eventsReadable"`
	// Events are the workload's events, oldest first.
	Events []McpDeploymentEvent `json:"events"`
	// CheckedAt is when this was read, by the BFF's clock, for telling how long ago an
	// event happened without relying on the browser's clock.
	CheckedAt string `json:"checkedAt"`
}

type McpDeploymentList struct {
	Items []McpDeployment `json:"items"`
	Size  int32           `json:"size"`
}

type McpDeploymentCreateRequest struct {
	Name            string                   `json:"name,omitempty"`
	DisplayName     string                   `json:"displayName,omitempty"`
	ServerName      string                   `json:"serverName,omitempty"`
	RegistryServer  string                   `json:"registryServer,omitempty"`
	RegistryVersion string                   `json:"registryVersion,omitempty"`
	Image           string                   `json:"image"`
	YAML            string                   `json:"yaml,omitempty"`
	GatewayRef      *McpDeploymentGatewayRef `json:"gatewayRef,omitempty"`
	ConfigMaps      []McpDeploymentConfigMap `json:"configMaps,omitempty"`
}

// McpDeploymentConfigMap is a ConfigMap the MCP server mounts, created with this data only
// when the namespace has no ConfigMap by that name. An existing one is never changed.
type McpDeploymentConfigMap struct {
	Name string            `json:"name"`
	Data map[string]string `json:"data"`
}

type McpDeploymentUpdateRequest struct {
	DisplayName     *string `json:"displayName,omitempty"`
	ServerName      *string `json:"serverName,omitempty"`
	RegistryServer  *string `json:"registryServer,omitempty"`
	RegistryVersion *string `json:"registryVersion,omitempty"`
	Image           *string `json:"image,omitempty"`
	YAML            *string `json:"yaml,omitempty"`
}

// McpSpecBody holds the config and runtime sections parsed from YAML.
type McpSpecBody struct {
	Config  *MCPConfigSpec  `json:"config,omitempty" yaml:"config,omitempty"`
	Runtime *MCPRuntimeSpec `json:"runtime,omitempty" yaml:"runtime,omitempty"`
}
