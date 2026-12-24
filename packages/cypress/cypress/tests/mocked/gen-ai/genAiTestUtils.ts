/* eslint-disable camelcase */
/**
 * Gen AI Studio is federated and its BFF calls (/gen-ai/api/v1/...) are not covered by the
 * dashboard intercepts, so a mocked spec has to stub them explicitly. Only the endpoints the
 * AI asset endpoints page and the playground need to render are mocked here.
 */

export const genAiProjectA = 'gen-ai-project-a';
export const genAiProjectB = 'gen-ai-project-b';

export const genAiAgentProfileId = 'project-a-profile';
export const genAiAgentProfileDisplayName = 'Project A agent profile';

export const genAiVectorStoreId = 'vs-gen-ai-shared';
export const genAiVectorStoreName = 'Shared vector store';

export const GEN_AI_MODEL_INDEXES = [1, 2];

/**
 * Runtime and catalog model id shared by both projects. This is the default for the mocked
 * endpoints so specs that do not care about project scoping keep seeing the same ids in every
 * project.
 *
 * The playground resolves its selected model against the AI assets of the current project by
 * exact `model_id` (isLlamaModelEnabled in
 * packages/gen-ai/frontend/src/app/utilities/utils.ts). Because the shared id exists in both
 * projects, a selection made in one project still resolves after a project switch, which hides
 * bugs in the reset to the destination project's default model. Use genAiModelIdForProject to
 * cover ids that only resolve in the project that reported them.
 */
export const genAiModelId = (index = 1): string => `gen-ai-model-${index}-id`;

/**
 * Runtime and catalog model id that only exists in `namespace`. The playground resolves a
 * selection against the current project's AI assets, so a model picked in one project is not
 * valid in another one with these ids.
 */
export const genAiModelIdForProject = (namespace: string, index = 1): string =>
  `${namespace}-model-${index}-id`;

export type GenAiModelIdFactory = (namespace: string, index: number) => string;

const sharedGenAiModelId: GenAiModelIdFactory = (_namespace, index) => genAiModelId(index);

/**
 * Name a project reports for one of its models. It stays namespace-specific so a spec can tell
 * which project an endpoint list came from.
 */
export const genAiModelDisplayNameForProject = (namespace: string, index = 1): string =>
  `${namespace} model ${index}`;

/** Custom endpoint model that only the first project reports. */
export const genAiCustomEndpointModelName = 'custom-endpoint-model';
export const genAiCustomEndpointModelId = 'custom-endpoint-model-id';

export const genAiAssetsPath = (namespace: string, tab?: string): string =>
  tab ? `/gen-ai-studio/assets/${namespace}/${tab}` : `/gen-ai-studio/assets/${namespace}`;

export const genAiPlaygroundPath = (namespace: string): string =>
  `/gen-ai-studio/playground/${namespace}`;

const genAiApiPath = (path: string): string => `/gen-ai/api/v1${path}`;

const lsdStatus = {
  name: 'ogx-distribution',
  phase: 'Ready',
  version: '0.1.0',
  distributionConfig: {
    activeDistribution: 'ogx',
    providers: [],
    availableDistributions: { ogx: 'ogx' },
  },
};

/**
 * Single collection served for every namespace. It is deliberately shared: the vector store reset
 * spec selects it in one project and checks the selection does not survive a project switch, which
 * only holds while both projects offer the same collection.
 */
const externalVectorStore = {
  id: genAiVectorStoreId,
  name: genAiVectorStoreName,
  object: 'vector_store',
  status: 'completed',
  created_at: 1735689600,
  last_active_at: 1735689600,
  usage_bytes: 0,
  file_counts: { cancelled: 0, completed: 0, failed: 0, in_progress: 0, total: 0 },
  metadata: { provider_id: 'ogx', description: 'Collection shared by both projects' },
};

const requestNamespace = (url: string): string | null =>
  new URL(url, 'http://localhost').searchParams.get('namespace');

/** Namespace carried by a Gen AI Studio API request, for asserting which project it asked for. */
export const genAiRequestNamespace = (url: string): string | null => requestNamespace(url);

const aaModelsForRequest = (
  url: string,
  modelIdFactory: GenAiModelIdFactory,
): Record<string, unknown>[] => {
  // The list is namespaced, so an unexpected namespace still yields identifiable models instead of
  // silently reusing another project's models.
  const namespace = requestNamespace(url) ?? 'unknown-namespace';

  const models: Record<string, unknown>[] = GEN_AI_MODEL_INDEXES.map((index) => ({
    model_name: genAiModelDisplayNameForProject(namespace, index),
    model_id: modelIdFactory(namespace, index),
    display_name: genAiModelDisplayNameForProject(namespace, index),
    serving_runtime: 'vllm',
    api_protocol: 'REST',
    version: 'v1',
    usecase: 'Chat',
    description: `Model ${index} of ${namespace}`,
    status: 'Running',
    model_source_type: 'namespace',
    endpoints: [],
  }));

  // Only the first project reports a custom endpoint asset, which makes its presence in a list a
  // reliable signal of the namespace that list was requested for.
  if (namespace === genAiProjectA) {
    models.push({
      model_name: genAiCustomEndpointModelName,
      model_id: genAiCustomEndpointModelId,
      display_name: genAiCustomEndpointModelName,
      serving_runtime: 'vllm',
      api_protocol: 'REST',
      version: 'v1',
      usecase: 'Chat',
      description: `Custom endpoint model of ${namespace}`,
      status: 'Running',
      model_source_type: 'custom_endpoint',
      endpoints: [],
    });
  }

  return models;
};

const llamaModelsForRequest = (
  url: string,
  modelIdFactory: GenAiModelIdFactory,
): Record<string, unknown>[] => {
  const namespace = requestNamespace(url) ?? 'unknown-namespace';

  return GEN_AI_MODEL_INDEXES.map((index) => ({
    id: modelIdFactory(namespace, index),
    object: 'model',
    created: 1735689600,
    owned_by: 'ogx',
  }));
};

export const initGenAiModelIntercepts = (
  modelIdFactory: GenAiModelIdFactory = sharedGenAiModelId,
): void => {
  // Kept as plain intercepts instead of interceptOdh because the response depends on the request.
  cy.intercept({ method: 'GET', pathname: genAiApiPath('/aaa/models') }, (req) => {
    req.reply({ data: aaModelsForRequest(req.url, modelIdFactory) });
  }).as('genAiAaModels');
  cy.intercept({ method: 'GET', pathname: genAiApiPath('/lsd/models') }, (req) => {
    req.reply({ data: llamaModelsForRequest(req.url, modelIdFactory) });
  }).as('genAiLsdModels');
};

export const initGenAiIntercepts = (): void => {
  cy.interceptOdh('GET /gen-ai/api/v1/user', { data: { userId: 'test-user' } });
  // Gen AI Studio resolves the projects of its own selector and the namespace it sends on API
  // calls from this list rather than from the dashboard projects.
  cy.interceptOdh('GET /gen-ai/api/v1/namespaces', {
    data: [{ name: genAiProjectA }, { name: genAiProjectB }],
  });
  cy.interceptOdh('GET /gen-ai/api/v1/lsd/status', { data: lsdStatus });
  cy.interceptOdh('GET /gen-ai/api/v1/lsd/vectorstores', { data: [externalVectorStore] });
  cy.interceptOdh('GET /gen-ai/api/v1/aaa/vectorstores', { data: [] });
  initGenAiModelIntercepts();
};

export const initGenAiAgentProfileIntercepts = (): void => {
  cy.intercept(
    {
      method: 'GET',
      pathname: genAiApiPath(`/agent-profiles/${genAiAgentProfileId}`),
    },
    {
      data: {
        apiVersion: 'genai.redhat.com/v1alpha1',
        kind: 'AgentProfile',
        metadata: {
          name: `agent-profile-${genAiAgentProfileId}`,
          resourceVersion: '1',
        },
        // This spec must mirror serializeToAgentProfileSpec(config): uri '', sourceType 'namespace',
        // temperature 0.1, stream true, and no prompt/vectorStores/mcpServers/asr/guardrails.
        // Any drift makes useIsProfileDirty return true and arms the SafeNavigationBlocker.
        spec: {
          displayName: genAiAgentProfileDisplayName,
          description: 'Agent profile loaded from project A',
          model: { id: genAiModelId(2), uri: '', sourceType: 'namespace' },
          temperature: 0.1,
          stream: true,
        },
      },
    },
  ).as('getAgentProfile');
  cy.intercept(
    { method: 'GET', pathname: genAiApiPath('/aaa/mcps') },
    { data: { servers: [], config_map_info: null, total_count: 0 } },
  );
};
