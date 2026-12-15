import type {
  GuardrailConfiguration,
  GuardrailServer,
  GuardrailServerConfig,
  GuardrailServerDetail,
  GuardrailTemplate,
  GuardrailTemplateDetail,
  ServingModel,
} from '~/app/types';

export const mockGuardrailTemplate = (options?: Partial<GuardrailTemplate>): GuardrailTemplate => ({
  name: 'trustyai-service-operator-nemo-guardrails-default-pii',
  namespace: 'redhat-ods-applications',
  keys: ['config.yaml', 'rails.co'],
  createdAt: '2026-01-15T10:30:00Z',
  summary: {
    modelCount: 0,
    models: [],
    railFlows: [{ category: 'input', flow: 'mask pii on input' }],
    promptCount: 0,
    passthrough: true,
  },
  description: 'A guardrail that masks personally identifiable information.',
  actions: ['mask'],
  locations: ['input', 'output'],
  tags: ['pii', 'personal-information'],
  source: 'platform',
  ...options,
});

export const mockGuardrailTemplateDetail = (
  options?: Partial<GuardrailTemplateDetail>,
): GuardrailTemplateDetail => ({
  ...mockGuardrailTemplate(),
  files: [
    {
      key: 'config.yaml',
      content: 'passthrough: true\nrails:\n  input:\n    flows:\n      - mask pii on input\n',
    },
    { key: 'rails.co', content: 'define user ask pii\n  "blocked"' },
  ],
  ...options,
});

export const mockGuardrailServerConfig = (
  options?: Partial<GuardrailServerConfig>,
): GuardrailServerConfig => ({
  configId: 'main-config',
  configMaps: ['guardrail-my-guardrails'],
  default: true,
  found: true,
  keys: ['config.yaml', 'prompts.yml'],
  templateName: 'trustyai-service-operator-nemo-guardrails-default-pii',
  templateNamespace: 'redhat-ods-applications',
  modelWired: true,
  mainModel: 'openai/placeholder',
  checksOnly: false,
  railFlows: [
    { category: 'input', flow: 'hf classifier check input $classifier="prompt-injection"' },
  ],
  ...options,
});

export const mockGuardrailServer = (options?: Partial<GuardrailServer>): GuardrailServer => ({
  name: 'my-guardrails',
  namespace: 'test-namespace',
  phase: 'Ready',
  ready: true,
  endpoint: 'https://my-guardrails.test-namespace.svc.cluster.local',
  replicas: 1,
  createdAt: '2026-01-15T10:30:00Z',
  dashboardManaged: true,
  integrationMode: 'gateway',
  aiGatewayMode: true,
  modelEnvWired: false,
  conditions: [
    {
      type: 'DeploymentReady',
      status: 'True',
      reason: 'DeploymentReady',
      message: 'Deployment is ready',
      lastTransitionTime: '2026-01-15T10:31:00Z',
    },
  ],
  configs: [mockGuardrailServerConfig({})],
  ...options,
});

export const mockGuardrailServerDetail = (
  options?: Partial<GuardrailServerDetail>,
): GuardrailServerDetail => ({
  ...mockGuardrailServer(),
  exposeRoute: true,
  envVarNames: ['OPENAI_API_KEY'],
  ...options,
});

export const mockGuardrailConfiguration = (
  options?: Partial<GuardrailConfiguration>,
): GuardrailConfiguration => ({
  name: 'guardrail-placeholder',
  namespace: 'test-namespace',
  keys: ['config.yaml', 'prompts.yml'],
  createdAt: '2026-01-15T10:30:00Z',
  summary: {
    modelCount: 0,
    models: [],
    railFlows: [{ category: 'input', flow: 'hf classifier check input' }],
    promptCount: 0,
    passthrough: false,
  },
  description: 'A guardrail that masks personally identifiable information.',
  actions: ['mask'],
  locations: ['input', 'output'],
  tags: ['pii'],
  templateName: 'trustyai-service-operator-nemo-guardrails-default-pii',
  templateNamespace: 'redhat-ods-applications',
  attachedServers: ['my-guardrails'],
  ...options,
});

export const mockServingModel = (options?: Partial<ServingModel>): ServingModel => ({
  name: 'my-model',
  resourceName: 'my-model',
  kind: 'InferenceService',
  namespace: 'test-namespace',
  endpoint: 'https://my-model-predictor.test-namespace.svc.cluster.local:8080/v1',
  ready: true,
  ...options,
});
