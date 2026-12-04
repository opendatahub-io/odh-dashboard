package models

// GuardrailRailFlow is a single rail flow within a NeMo Guardrails config.
type GuardrailRailFlow struct {
	Category string `json:"category"`
	Flow     string `json:"flow"`
}

// GuardrailConfigSummary is a best-effort summary of a NeMo Guardrails config.yaml.
type GuardrailConfigSummary struct {
	ModelCount  int                 `json:"modelCount"`
	Models      []string            `json:"models"`
	RailFlows   []GuardrailRailFlow `json:"railFlows"`
	PromptCount int                 `json:"promptCount"`
	Passthrough bool                `json:"passthrough"`
}

// GuardrailTemplate is a guardrail configuration template. Templates either
// ship with the platform (Source "platform") or live in a user namespace
// (Source "user").
type GuardrailTemplate struct {
	Name        string                 `json:"name"`
	Namespace   string                 `json:"namespace"`
	Keys        []string               `json:"keys"`
	CreatedAt   string                 `json:"createdAt"`
	Summary     GuardrailConfigSummary `json:"summary"`
	Description string                 `json:"description,omitempty"`
	Actions     []string               `json:"actions,omitempty"`
	Locations   []string               `json:"locations,omitempty"`
	Tags        []string               `json:"tags,omitempty"`
	Source      string                 `json:"source"`
}

// GuardrailConfiguration is a guardrail configuration in the user's
// namespace: any ConfigMap with the guardrails label, whether created from
// a template, authored as YAML, or left behind by a detached server. A
// configuration is the user-facing asset; servers reference them through
// their nemoConfigs entries.
type GuardrailConfiguration struct {
	Name        string                 `json:"name"`
	Namespace   string                 `json:"namespace"`
	Keys        []string               `json:"keys"`
	CreatedAt   string                 `json:"createdAt"`
	Summary     GuardrailConfigSummary `json:"summary"`
	Description string                 `json:"description,omitempty"`
	Actions     []string               `json:"actions,omitempty"`
	Locations   []string               `json:"locations,omitempty"`
	Tags        []string               `json:"tags,omitempty"`
	// TemplateName and TemplateNamespace record the catalog template the
	// configuration was copied from, when the dashboard created it.
	TemplateName      string `json:"templateName,omitempty"`
	TemplateNamespace string `json:"templateNamespace,omitempty"`
	// AttachedServers lists the names of guardrails servers whose
	// nemoConfigs reference this configuration's ConfigMaps.
	AttachedServers []string `json:"attachedServers,omitempty"`
	// AttachmentsUnavailable reports that the server-reference lookup was
	// denied: the user may not list guardrails servers, so the (empty)
	// attachedServers must not be read as "not attached".
	AttachmentsUnavailable bool `json:"attachmentsUnavailable,omitempty"`
}

// GuardrailConfigurationDetail is a configuration with full file contents.
type GuardrailConfigurationDetail struct {
	GuardrailConfiguration
	Files []GuardrailConfigFile `json:"files"`
}

// GuardrailConfigFile is a single configuration file within a guardrail ConfigMap.
type GuardrailConfigFile struct {
	Key     string `json:"key"`
	Content string `json:"content"`
}

// GuardrailTemplateDetail is a guardrail configuration template with full file contents.
type GuardrailTemplateDetail struct {
	GuardrailTemplate
	Files []GuardrailConfigFile `json:"files"`
}

// GuardrailCondition is a status condition on a NemoGuardrails resource.
type GuardrailCondition struct {
	Type               string `json:"type"`
	Status             string `json:"status"`
	Reason             string `json:"reason,omitempty"`
	Message            string `json:"message,omitempty"`
	LastTransitionTime string `json:"lastTransitionTime,omitempty"`
}

// GuardrailConfigSource describes a ConfigMap referenced by a NemoGuardrails deployment.
type GuardrailConfigSource struct {
	Name string `json:"name"`
	// Found reports whether the referenced ConfigMap exists in the
	// deployment's namespace.
	Found bool `json:"found"`
	// Keys lists the ConfigMap's data keys.
	Keys []string `json:"keys,omitempty"`
	// HasModelSpec reports whether the config.yaml declares a models section.
	HasModelSpec bool `json:"hasModelSpec,omitempty"`
	// IsOperatorTemplate reports whether the ConfigMap carries the
	// trustyai-service-operator label.
	IsOperatorTemplate bool `json:"isOperatorTemplate,omitempty"`
	// IsDashboardManaged reports whether the ConfigMap was created by the
	// dashboard (the per-deployment template copies).
	IsDashboardManaged bool `json:"isDashboardManaged,omitempty"`
	// TemplateName is the name of the template the ConfigMap was copied from,
	// when the dashboard recorded it.
	TemplateName string `json:"templateName,omitempty"`
	// TemplateNamespace is the namespace of the template the ConfigMap was
	// copied from, when the dashboard recorded it.
	TemplateNamespace string `json:"templateNamespace,omitempty"`
	// MainModel is the model name of the config.yaml main model entry.
	MainModel string `json:"mainModel,omitempty"`
	// RailFlows lists the config.yaml's rail flows with their positions.
	RailFlows []GuardrailRailFlow `json:"railFlows,omitempty"`
}

// GuardrailServer is a NemoGuardrails resource: a guardrails server
// hosting one or more guardrail configurations. The configurations are the
// unit users manage; requests select between them by config id
// (guardrails.config_id), which is also what AI gateway consumers
// (AIGuardrail checks) reference.
type GuardrailServer struct {
	Name      string `json:"name"`
	Namespace string `json:"namespace"`
	Phase     string `json:"phase"`
	Ready     bool   `json:"ready"`
	Endpoint  string `json:"endpoint,omitempty"`
	Replicas  *int64 `json:"replicas,omitempty"`
	CreatedAt string `json:"createdAt"`
	// DashboardManaged reports whether the dashboard created the server CR.
	DashboardManaged bool `json:"dashboardManaged"`
	// AiGatewayMode reports the official spec.aiGatewayMode field: when
	// true the operator runs the workloads in the AI Gateway infra
	// namespace and manages copies of the referenced ConfigMaps there.
	AiGatewayMode bool `json:"aiGatewayMode"`
	// IntegrationMode reports how the server is consumed: "gateway" (an AI
	// Gateway calls it for checks only; derived from spec.aiGatewayMode)
	// or "direct" (clients call it directly and configurations forward to
	// a model; from the dashboard annotation). Empty when the CR was not
	// created by the dashboard.
	IntegrationMode string `json:"integrationMode,omitempty"`
	// ModelEnvWired reports whether MAIN_MODEL_BASE_URL is set on the CR:
	// configurations without their own main model resolve through it.
	ModelEnvWired bool `json:"modelEnvWired"`
	// ConfigSourcesUnavailable reports that configuration details could
	// not be resolved because the requester cannot read ConfigMaps in
	// the namespace: the hosted configuration ids and ConfigMap
	// references come from the server CR, but their keys, model wiring
	// and existence are unknown rather than missing.
	ConfigSourcesUnavailable bool                    `json:"configSourcesUnavailable,omitempty"`
	Conditions               []GuardrailCondition    `json:"conditions"`
	Configs                  []GuardrailServerConfig `json:"configs"`
}

// GuardrailServerConfig is a single guardrail configuration (a nemoConfigs
// entry) hosted by a guardrails server.
type GuardrailServerConfig struct {
	// ConfigID is the nemoConfigs entry name: the id requests select via
	// guardrails.config_id.
	ConfigID string `json:"configId"`
	// ConfigMaps lists the ConfigMaps comprising the configuration.
	ConfigMaps []string `json:"configMaps"`
	Default    bool     `json:"default,omitempty"`
	// Found reports whether all of the entry's ConfigMaps exist.
	Found bool     `json:"found"`
	Keys  []string `json:"keys,omitempty"`
	// TemplateName and TemplateNamespace record the template the dashboard
	// copied the configuration from, when it created it.
	TemplateName      string `json:"templateName,omitempty"`
	TemplateNamespace string `json:"templateNamespace,omitempty"`
	// ModelWired reports whether the configuration resolves a model: its
	// own main model entry, or the server's MAIN_MODEL_BASE_URL
	// environment variable.
	ModelWired bool `json:"modelWired"`
	// MainModel is the model name of the configuration's main model entry.
	MainModel string `json:"mainModel,omitempty"`
	// ChecksOnly reports whether the configuration's rails do not require
	// a model: no rail flow needs the main LLM (the self-check family).
	// Such guardrails are fully testable without model wiring.
	ChecksOnly bool                `json:"checksOnly,omitempty"`
	RailFlows  []GuardrailRailFlow `json:"railFlows,omitempty"`
}

// GuardrailNemoConfig is a single nemoConfigs entry of a NemoGuardrails resource.
type GuardrailNemoConfig struct {
	Name       string   `json:"name"`
	ConfigMaps []string `json:"configMaps"`
	Default    bool     `json:"default"`
}

// GuardrailServerDetail is a guardrails server with its full specification.
type GuardrailServerDetail struct {
	GuardrailServer
	ExposeRoute bool     `json:"exposeRoute,omitempty"`
	EnvVarNames []string `json:"envVarNames,omitempty"`
}

// GuardrailModelWiring captures the model a guardrail deployment is wired to:
// the served model name used in requests and the OpenAI-compatible base URL
// (including the /v1 suffix) the guardrail proxies to.
type GuardrailModelWiring struct {
	Name     string `json:"name"`
	Endpoint string `json:"endpoint"`
}

// GuardrailConfigAttachRequest is the request body for attaching an existing
// guardrail configuration to a guardrails server. This is step two of the
// two-step flow: the configuration (ConfigMap) already exists; this patches
// the server's nemoConfigs to reference it. When the server does not exist
// yet, it is created with this configuration as its first.
type GuardrailConfigAttachRequest struct {
	ConfigID          string `json:"configId"`
	ConfigurationName string `json:"configurationName"`
	// IntegrationMode is only used when the attach creates the server:
	// "gateway" (default) or "direct". See IntegrationModeAnnotation.
	IntegrationMode string `json:"integrationMode,omitempty"`
	// Model is only used when the attach creates the server: the
	// server-wide model that configurations without their own main model
	// resolve through (MAIN_MODEL_BASE_URL/MAIN_MODEL_ENGINE env).
	Model *GuardrailModelWiring `json:"model,omitempty"`
}

// GuardrailServerApplyRequest is the request body for creating or updating
// a guardrails server in one atomic operation: the complete desired state
// of its hosted configurations, the integration mode (creation only), and
// the optional server-wide model (creation only).
type GuardrailServerApplyRequest struct {
	// IntegrationMode is only used when the request creates the server:
	// "gateway" (default) or "direct".
	IntegrationMode string `json:"integrationMode,omitempty"`
	// Configurations is the complete desired state of the server's
	// nemoConfigs list — the server hosts exactly these configurations,
	// with the designated default, after the request. With AttachOnly it
	// names only the configurations to ADD.
	Configurations []GuardrailConfigSpec `json:"configurations"`
	// Model is only used when the request creates the server.
	Model *GuardrailModelWiring `json:"model,omitempty"`
	// AttachOnly merges the named configurations into the server's
	// CURRENT hosted set instead of replacing it: every entry the server
	// hosts at request time is preserved unchanged, and the request only
	// adds what is not hosted yet. Used by the attach flow, which must
	// not drop configurations added after the editor loaded. Ignored
	// when the request creates the server (the requested list is then
	// the complete set).
	AttachOnly bool `json:"attachOnly,omitempty"`
}

// GuardrailConfigSpec names one configuration to host, with its default
// designation.
type GuardrailConfigSpec struct {
	ConfigurationName string `json:"configurationName"`
	Default           bool   `json:"default,omitempty"`
}

// GuardrailSetDefaultRequest is the request body for changing a guardrails
// server's default configuration.
type GuardrailSetDefaultRequest struct {
	ConfigID string `json:"configId"`
}

// GuardrailConfigurationUpsertRequest is the request body for creating a
// guardrail configuration. Provide either ConfigYAML (hand-authored) or
// TemplateName (clone from a catalog template); the optional Model wires
// a serving model into the cloned config.yaml.
type GuardrailConfigurationUpsertRequest struct {
	Name              string                `json:"name"`
	Namespace         string                `json:"namespace"`
	Description       string                `json:"description,omitempty"`
	ConfigYAML        string                `json:"configYAML,omitempty"`
	TemplateName      string                `json:"templateName,omitempty"`
	TemplateNamespace string                `json:"templateNamespace,omitempty"`
	Model             *GuardrailModelWiring `json:"model,omitempty"`
}

// ServingModel is a model served in a namespace that a guardrail deployment
// can be wired to.
type ServingModel struct {
	// Name is the model name to send in the request "model" field.
	Name string `json:"name"`
	// ResourceName is the name of the serving kubernetes resource.
	ResourceName string `json:"resourceName"`
	// Kind is the serving resource kind (InferenceService or LLMInferenceService).
	Kind string `json:"kind"`
	// Namespace is the namespace the serving resource lives in.
	Namespace string `json:"namespace"`
	// Endpoint is the in-cluster OpenAI-compatible base URL (including /v1).
	Endpoint string `json:"endpoint,omitempty"`
	// Ready reports whether the serving resource reports a Ready condition.
	Ready bool `json:"ready"`
}

// GuardrailTestRequest is the request body for testing a guardrail deployment.
// AccessReviewRequest is the request body for the generic access review:
// the attributes of the permission being asked about.
type AccessReviewRequest struct {
	// Verb is the Kubernetes verb being reviewed (get, list, create,
	// update, delete).
	Verb string `json:"verb"`
	// Group is the API group of the resource (empty for the core group).
	Group string `json:"group,omitempty"`
	// Resource is the plural resource name.
	Resource string `json:"resource"`
	// Namespace is the namespace of the resource, when scoped.
	Namespace string `json:"namespace,omitempty"`
	// Name is the resource name, when the review is name-aware.
	Name string `json:"name,omitempty"`
}

// AccessReviewResponse reports the review's outcome for the requester.
type AccessReviewResponse struct {
	// Allowed reports whether the requester may perform the operation.
	Allowed bool `json:"allowed"`
}

type GuardrailTestRequest struct {
	// Message is the user message to run through the guardrails.
	Message string `json:"message"`
	// Model optionally overrides the model name; defaults to the deployment's
	// configured main model.
	Model string `json:"model,omitempty"`
}

// GuardrailTestResult is the outcome of running a test message through a
// guardrail deployment.
type GuardrailTestResult struct {
	// Status is the guardrail verdict: "passed", "blocked", or "unknown" when
	// the deployment's configuration does not support check requests.
	Status string `json:"status"`
	// Rail names the rail that produced the verdict, when the guardrail reports it.
	Rail string `json:"rail,omitempty"`
	// Content is the guardrail's response content (the block message when blocked).
	Content string `json:"content,omitempty"`
	// ModelResponse is the model's answer for a message that passed the rails.
	ModelResponse string `json:"modelResponse,omitempty"`
	// ConfigID is the guardrails configuration id the server reports.
	ConfigID string `json:"configId,omitempty"`
}
