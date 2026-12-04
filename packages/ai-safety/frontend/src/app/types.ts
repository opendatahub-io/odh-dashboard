export type DisplayNameAnnotations = Partial<{
  'openshift.io/description': string;
  'openshift.io/display-name': string;
}>;

export type K8sCondition = {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastProbeTime?: string | null;
  lastTransitionTime?: string;
  lastHeartbeatTime?: string;
};

export type ListConfigSecretsResponse = {
  secrets: { name: string; keys: string[] }[];
  configMaps: { name: string; keys: string[] }[];
};

export type ConfigSecretItem = {
  name: string;
  keys: string[];
};

export type NamespaceKind = {
  name: string;
  displayName?: string;
};

export type GuardrailRailFlow = {
  category: string;
  flow: string;
};

export type GuardrailConfigSummary = {
  modelCount: number;
  models: string[];
  railFlows: GuardrailRailFlow[];
  promptCount: number;
  passthrough: boolean;
};

export type GuardrailTemplate = {
  name: string;
  namespace: string;
  keys: string[];
  createdAt: string;
  summary: GuardrailConfigSummary;
  description?: string;
  actions?: string[];
  locations?: string[];
  tags?: string[];
  source: 'platform' | 'user';
};

export type GuardrailConfiguration = {
  name: string;
  namespace: string;
  keys?: string[];
  createdAt: string;
  summary: GuardrailConfigSummary;
  description?: string;
  actions?: string[];
  locations?: string[];
  tags?: string[];
  templateName?: string;
  templateNamespace?: string;
  attachedServers?: string[];
  // The server-reference lookup was denied (the user may not list
  // guardrails servers); the empty attachedServers must not be read as
  // "not attached".
  attachmentsUnavailable?: boolean;
};

export type GuardrailConfigurationDetail = GuardrailConfiguration & {
  files: GuardrailConfigFile[];
};

export type GuardrailConfigurationUpsertRequest = {
  name: string;
  namespace: string;
  description?: string;
  /** Hand-authored config.yaml; mutually exclusive with templateName unless overriding the template's. */
  configYAML?: string;
  /** Clone this template's full file set into the namespace. */
  templateName?: string;
  templateNamespace?: string;
  /** Optional model wiring recorded in the cloned config.yaml. */
  model?: GuardrailModelWiring;
};

export type GuardrailConfigFile = {
  key: string;
  content: string;
};

export type GuardrailTemplateDetail = GuardrailTemplate & {
  files: GuardrailConfigFile[];
};

export type GuardrailCondition = {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
};

export type GuardrailConfigSource = {
  name: string;
  found: boolean;
  keys?: string[];
  hasModelSpec?: boolean;
  isOperatorTemplate?: boolean;
  isDashboardManaged?: boolean;
  templateName?: string;
  templateNamespace?: string;
  mainModel?: string;
};

export type GuardrailServerConfig = {
  configId: string;
  configMaps: string[];
  default?: boolean;
  found: boolean;
  keys?: string[];
  templateName?: string;
  templateNamespace?: string;
  modelWired: boolean;
  mainModel?: string;
  checksOnly?: boolean;
  railFlows?: GuardrailRailFlow[];
};

export type GuardrailConfigSpec = {
  configurationName: string;
  default?: boolean;
};

export type GuardrailServerApplyRequest = {
  /** Only used when the request creates the server. */
  integrationMode?: 'gateway' | 'direct';
  /** The complete desired state of the server's hosted configurations. */
  configurations: GuardrailConfigSpec[];
  /**
   * Merge the named configurations into the server's current hosted set
   * instead of replacing it — used by the attach flow so configurations
   * added after the editor loaded are never dropped. Ignored when the
   * request creates the server.
   */
  attachOnly?: boolean;
  /** Only used when the request creates the server. */
  model?: GuardrailModelWiring;
};

export type GuardrailServer = {
  name: string;
  namespace: string;
  phase: string;
  ready: boolean;
  endpoint?: string;
  replicas?: number;
  createdAt: string;
  dashboardManaged: boolean;
  /** The official spec.aiGatewayMode field: workloads run in the AI Gateway infra namespace. */
  aiGatewayMode?: boolean;
  /** How the server is consumed: 'gateway' (checks only) or 'direct' (forwards to a model). */
  integrationMode?: 'gateway' | 'direct';
  /** Whether MAIN_MODEL_BASE_URL is set: model-less configurations resolve through it. */
  modelEnvWired?: boolean;
  /** Configuration details could not be resolved (no ConfigMap read permission): unknown, not missing. */
  configSourcesUnavailable?: boolean;
  conditions: GuardrailCondition[];
  configs: GuardrailServerConfig[];
};

/** The attributes of a permission being reviewed. */
export type AccessReviewAttributes = {
  verb: string;
  group?: string;
  resource: string;
  namespace?: string;
  name?: string;
};

export type GuardrailServerDetail = GuardrailServer & {
  exposeRoute?: boolean;
  envVarNames?: string[];
};

export type GuardrailModelWiring = {
  name: string;
  endpoint: string;
};

export type GuardrailConfigurationFromTemplateRequest = {
  name: string;
  namespace: string;
  templateName: string;
  templateNamespace?: string;
  model?: GuardrailModelWiring;
};

export type GuardrailConfigAttachRequest = {
  configId: string;
  configurationName: string;
  /** Only used when the attach creates the server: 'gateway' (default) or 'direct'. */
  integrationMode?: 'gateway' | 'direct';
  /** Only used when the attach creates the server: the server-wide model (MAIN_MODEL_BASE_URL). */
  model?: GuardrailModelWiring;
};

export type ServingModel = {
  name: string;
  resourceName: string;
  kind: 'InferenceService' | 'LLMInferenceService';
  namespace: string;
  endpoint?: string;
  ready: boolean;
};

export type GuardrailTestRequest = {
  message: string;
  model?: string;
};

export type GuardrailTestResult = {
  status: 'passed' | 'blocked' | 'unknown' | string;
  rail?: string;
  content?: string;
  modelResponse?: string;
  configId?: string;
};
