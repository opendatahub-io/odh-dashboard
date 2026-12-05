import { APIOptions } from 'mod-arch-core';
import { MCPToolsStatus } from './types';
import { MCPConnectionStatus, MCPServersResponse } from './types/mcp';

export type LlamaModelType = 'llm' | 'embedding' | 'transcription';

export type LlamaModelResponse = {
  id: string;
  object: string;
  created: number;
  owned_by: string;
};

export type LlamaModel = LlamaModelResponse & {
  modelId: string;
};

export type LSDInstallModel = {
  model_name: string;
  model_source_type: 'namespace' | 'custom_endpoint' | 'maas'; // Source type of the model (required)
  model_type?: LlamaModelType; // Optional model type
  embedding_dimension?: number; // Optional embedding vector size (128-3072000), only for embedding
};

export type FileCounts = {
  /** Number of cancelled file operations */
  cancelled: number;
  /** Number of successfully processed files */
  completed: number;
  /** Number of files that failed processing */
  failed: number;
  /** Number of files currently being processed */
  in_progress: number;
  /** Total number of files in vector store */
  total: number;
};

export type VectorStore = {
  /** Unix timestamp when vector store was created */
  created_at: number;
  /** File processing counts */
  file_counts: FileCounts;
  /** Unique vector store identifier */
  id: string;
  /** Unix timestamp of last activity */
  last_active_at: number;
  /** Key-value metadata (max 16 pairs, keys ≤64 chars, values ≤512 chars) */
  metadata: {
    description?: string;
    provider_id: string;
    [key: string]: string | undefined;
  };
  /** Human-readable name (max 256 characters) */
  name: string;
  /** Object type (always "vector_store") */
  object: string;
  /** Vector store processing status */
  status: 'pending' | 'completed' | 'failed';
  /** Storage usage in bytes */
  usage_bytes: number;
};

export type ChatbotSourceSettings = {
  embeddingModel: string;
  vectorStore: string;
  delimiter?: string;
  maxChunkLength?: number;
  chunkOverlap?: number;
};

export type Source = {
  file: File;
};

export enum ChatMessageRole {
  USER = 'user',
  ASSISTANT = 'assistant',
}

export type InputContentPart =
  { type: 'input_text'; text: string } | { type: 'input_image'; file_id: string };

export type ChatContextMessage = {
  role: ChatMessageRole;
  content: string | InputContentPart[];
};

export type MCPServerConfig = {
  server_label: string;
  server_url: string;
  authorization?: string;
  allowed_tools?: string[]; // Backend rules: undefined=all, []=none, ["x"]=specific
};

export type GuardrailInlineConfig = {
  guardrail_model: string;
  guardrail_model_source_type?: 'namespace' | 'custom_endpoint' | 'maas';
  guardrail_subscription?: string;
  input_prompt?: string;
  output_prompt?: string;
};

export type CreateResponseRequest = {
  input: string | InputContentPart[];
  model: string;
  vector_store_ids?: string[];
  chat_context?: ChatContextMessage[];
  temperature?: number;
  instructions?: string;
  stream?: boolean;
  mcp_servers?: MCPServerConfig[];
  guardrail_config?: GuardrailInlineConfig;
  model_source_type?: string;
  subscription?: string;
  attachments?: DocumentAttachmentPayload[];
};

export type DocumentAttachmentPayload = {
  file_id: string;
  filename: string;
  text: string;
};

export type DocumentAttachment = DocumentAttachmentPayload & {
  content_type: string;
  size: number;
};

export type DocumentUploadResponse = {
  id: string;
  filename: string;
  content_type: string;
  text: string;
};

export type SimplifiedUsage = {
  input_tokens: number;
  output_tokens: number;
  total_tokens: number;
};

// Response metrics from BFF (latency, TTFT, usage)
export type ResponseMetrics = {
  latency_ms: number;
  time_to_first_token_ms?: number; // Only present for streaming responses
  usage?: SimplifiedUsage;
  trace_id?: string; // OTel trace ID (when tracing is enabled)
  response_size_bytes?: number; // Response payload size (client-measured from SSE)
};

// File citation annotation from RAG responses
export type FileCitationAnnotation = {
  type: 'file_citation';
  file_id: string;
  filename: string;
  start_index?: number;
  end_index?: number;
  index?: number;
  title?: string;
  url?: string;
  container_id?: string;
};

// Generic annotation type (could be file_citation or other types from API)
export type ContentAnnotation = FileCitationAnnotation | { type: string; [key: string]: unknown };

// File search result from RAG retrieval (file_search_call output)
export type FileSearchResult = {
  score: number;
  text: string;
  file_id?: string;
  filename?: string;
  attributes?: Record<string, unknown>;
};

// Extracted file search data from a file_search_call output item
export type FileSearchCallData = {
  queries: string[];
  results: FileSearchResult[];
};

export type ToolCallStatus = 'in_progress' | 'completed' | 'failed';

// A tool call as it progresses through a streamed Responses API request.
export type StreamingToolCall = {
  id: string;
  type: string;
  name: string;
  category: 'RAG' | 'MCP';
  status: ToolCallStatus;
  serverLabel?: string;
  arguments?: string;
  output?: string;
  error?: string;
  // These timestamps are available only while processing a stream. The completed
  // response payload does not include per-tool timing data.
  startedAt?: number;
  completedAt?: number;
};

// Raw tool-related event forwarded from the Responses API stream.
export type ToolCallStreamEvent = {
  type: string;
  item_id?: string;
  delta?: string;
  arguments?: string;
  item?: OutputItem;
};

// Backend response types (matches the actual API structure)
export type ContentItem = {
  type: string;
  text?: string;
  refusal?: string;
  annotations?: ContentAnnotation[];
};

export type OutputItem = {
  id?: string;
  type: string;
  role?: string;
  status?: string;
  content?: ContentItem[];
  output?: string | null;
  queries?: string[];
  results?: FileSearchResult[];
  name?: string;
  server_label?: string;
  arguments?: string;
  error?: string | null;
};

export type BackendResponseData = {
  id: string;
  model: string;
  status: string;
  created_at: number;
  output?: OutputItem[];
  usage?: SimplifiedUsage;
  metrics?: ResponseMetrics; // Response metrics from BFF (latency, TTFT, usage)
};

// MCP tool call data extracted from backend response
export type MCPToolCallData = {
  serverLabel: string;
  toolName: string;
  toolArguments?: string;
  toolOutput?: string;
};

// Source item for PatternFly Chatbot SourcesCard
export type SourceItem = {
  title: string;
  link: string;
  hasShowMore?: boolean;
};

// Frontend-friendly response type (flattened)
export type SimplifiedResponseData = {
  id: string;
  model: string;
  status: string;
  created_at: number;
  content: string;
  usage?: SimplifiedUsage; // Optional - only present when Llama Stack API returns token data
  toolCallData?: MCPToolCallData; // Optional - only present when MCP tool calls exist
  sources?: SourceItem[]; // Optional - file sources from RAG annotations
  annotations?: FileCitationAnnotation[];
  citationMap?: Map<string, number>;
  metrics?: ResponseMetrics; // Optional - response metrics (latency, TTFT, usage)
  reasoningContent?: string; // Optional - accumulated reasoning/thinking text from thinking models
  fileSearchData?: FileSearchCallData; // Optional - RAG retrieval context (queries, results with scores)
  toolCalls?: StreamingToolCall[]; // Optional - completed tool calls from a non-streaming response
};

export type FileError = {
  code: string;
  message: string;
};

export type ChunkingStrategyResult = {
  static?: {
    chunk_overlap_tokens?: number;
    max_chunk_size_tokens?: number;
  };
  type: 'auto' | 'static';
};

export type VectorStoreFile = {
  attributes: {
    description?: string;
  };
  bytes?: number;
  chunking_strategy: ChunkingStrategyResult;
  created_at: number;
  filename?: string;
  id: string;
  last_error?: FileError;
  object: string;
  purpose?: string;
  status: 'pending' | 'completed' | 'failed';
  usage_bytes: number;
  vector_store_id: string;
};

export type FileUploadResult = {
  file_id: string;
  vector_store_file: VectorStoreFile;
};

export type FileUploadJobResponse = {
  job_id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
};

export type FileUploadStatusResponse = {
  job_id: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  result?: FileUploadResult;
  error?: string;
  created_at: string;
  updated_at: string;
};

export type FileModel = {
  id: string;
  object: string;
  bytes: number;
  created_at: number;
  filename: string;
  purpose: string;
  status: string;
  expires_at: number;
  status_details: string;
};

// Roles must be 'user' and 'assistant' according to the Llama Stack API
export type ChatMessage = {
  role: 'user' | 'assistant';
  content: string;
  stop_reason?: string;
};

export type Metric = {
  /** Name of the metric
   * @example "completion_tokens"
   */
  metric: string;

  /** Value of the metric */
  value: unknown;

  /** Unit of the metric */
  unit?: unknown;
};

export type CompletionMessage = {
  role: string;
  content: string;
  stop_reason: string;
  tool_calls?: unknown[];
};

export type CodeExportTool = {
  type: string;
  vector_store_ids: string[];
};

export type CodeExportGuardrailConfig = {
  guardrail_model: string;
  input_prompt?: string;
  output_prompt?: string;
};

export type CodeExportRequest = {
  input: string;
  instructions?: string;
  model: string;
  model_source_type?: 'namespace' | 'custom_endpoint' | 'maas';
  subscription?: string;
  stream?: boolean;
  temperature?: number;
  tools?: CodeExportTool[];
  mcp_servers?: MCPServerConfig[];
  vector_store?: {
    /** Set for external vector stores — skips creation and references by ID instead */
    id?: string;
    name: string;
    embedding_model?: string;
    embedding_dimension?: number;
    provider_id: string;
  };
  files?: { file: string; purpose: string }[];
  prompt?: {
    name: string;
    version: number;
  };
  prompt_variable_values?: Record<string, string>;
  guardrail_config?: CodeExportGuardrailConfig;
  asr_model?: string;
  vision_image?: boolean;
};

export type CodeExportData = {
  code: string;
};

export type LlamaStackDistributionModel = {
  name: string;
  phase: 'Initializing' | 'Ready' | 'Failed' | 'Terminating' | 'Pending';
  version: string;
  distributionConfig: {
    activeDistribution: string;
    providers: Array<{
      provider_id?: string;
      provider_type?: string;
      api: string;
      config?: Record<string, unknown> | null;
      health: {
        status: string;
        message: string;
      };
    }>;
    availableDistributions: Record<string, string>;
  };
  tracingEnabled?: boolean;
};

export type BFFConfig = {
  isCustomLSD: boolean;
  sandboxesAvailable: boolean;
};

/** Status of the NemoGuardrails CR */
export type NemoGuardrailsStatus = {
  name: string;
  phase: string;
  isReady: boolean;
};

export interface AAModelResponse {
  model_name: string;
  model_id: string;
  serving_runtime: string;
  api_protocol: string;
  version: string;
  usecase: string;
  description: string;
  endpoints: string[];
  status: string; // Kubernetes resource status - can be 'Running', 'Stop', or other values
  display_name: string;
  model_source_type: 'namespace' | 'custom_endpoint' | 'maas';
  model_type?: LlamaModelType;
  embedding_dimension?: number;
  capabilities?: string[];
  subscriptions?: SubscriptionInfo[];
}

export interface AIModel extends AAModelResponse {
  // Parse endpoints into usable format
  internalEndpoint?: string;
  externalEndpoint?: string;
  /** Raw MaaS model identifier. For MaaS models, this equals model_id. Present when the
   * context has enriched the AIModel from a raw MaaS source. */
  id?: string;
}

export type ExternalModelRequest = {
  model_id: string;
  model_display_name: string;
  base_url: string;
  secret_value: string;
  model_type: LlamaModelType;
  use_cases?: string;
  embedding_dimension?: number;
  capabilities?: string[];
};

export type ExternalModelResponse = AAModelResponse;

/** Single external vector store summary returned by the BFF (secrets and connection config not included). */
export type ExternalVectorStoreSummary = {
  vector_store_id: string;
  vector_store_name: string;
  provider_id: string;
  provider_type: string;
  embedding_model: string;
  embedding_dimension: number;
  description?: string;
};

/** ConfigMap metadata included in the detailed vector stores list response. */
export type VectorStoreConfigMapInfo = {
  name: string;
  namespace: string;
  last_updated: string;
};

/** Response body from GET /gen-ai/api/v1/vectorstores/external (includes ConfigMap metadata). */
export type ExternalVectorStoresListData = {
  vector_stores: ExternalVectorStoreSummary[];
  total_count: number;
  config_map_info: VectorStoreConfigMapInfo;
};

export type VerifyExternalModelRequest = {
  model_id: string;
  base_url: string;
  secret_value: string;
  model_type: ExternalModelRequest['model_type'];
  embedding_dimension?: number;
};

export type VerifyExternalModelResponse = {
  success: boolean;
  message: string;
  response_time_ms?: number;
};

// Error response structure (matches BFF)
export type ExternalModelVerificationError = {
  code: 'CONNECTION_FAILED' | 'TIMEOUT' | 'UNAUTHORIZED' | 'NOT_OPENAI_COMPATIBLE';
  message: string;
  base_url?: string;
  model_id?: string;
};

export type {
  MCPServerFromAPI,
  MCPConfigMapInfo,
  MCPServersResponse,
  MCPErrorResponse,
  TokenInfo,
  MCPToolFromAPI,
  MCPToolsStatus,
  MCPToolsResponse,
  MCPTool,
  MCPToolSummary,
  MCPServer,
  MCPTransportType,
  MCPServerStatus,
  MCPConnectionStatus,
  MCPServerInfo,
  MCPErrorDetails,
  MCPServerUIStatus,
} from './types/mcp';

export type IconType = React.ComponentType<{ style?: React.CSSProperties }>;

/** MLflow Prompt Registry Types */
export type MLflowPromptModelConfig = {
  provider?: string;
  model_name?: string;
};

export type MLflowPrompt = {
  name: string;
  description: string;
  latest_version: number;
  model_config?: MLflowPromptModelConfig;
  tags?: Record<string, string>;
  creation_timestamp: string;
  scope?: {
    type: 'project' | 'global';
    namespace: string;
    read_only?: boolean;
  };
};

export type MLflowPromptsResponse = {
  prompts: MLflowPrompt[];
  next_page_token?: string;
  total_count: number;
  failed_namespaces?: string[];
};

export type MLflowMessage = {
  role: string;
  content: string;
};

export type MLflowRegisterPromptRequest = {
  name: string;
  messages?: MLflowMessage[];
  template?: string;
  commit_message?: string;
  tags?: Record<string, string>;
  create_only?: boolean;
};

export type MLflowPromptVersion = {
  name: string;
  version: number;
  template?: string;
  messages?: MLflowMessage[];
  commit_message?: string;
  aliases?: string[];
  tags?: Record<string, string>;
  created_at: string;
  updated_at: string;
  scope?: {
    type: 'project' | 'global';
    namespace: string;
    read_only?: boolean;
  };
};

export type MLflowPromptVersionMeta = {
  version: number;
  commit_message?: string;
  aliases?: string[];
  tags?: Record<string, string>;
  created_at: string;
  updated_at: string;
};

export type MLflowPromptVersionsResponse = {
  versions: MLflowPromptVersionMeta[] | null;
  next_page_token?: string;
};

export type InstallLSDRequest = {
  models: LSDInstallModel[];
  enable_guardrails?: boolean; // If true, adds safety configuration with guardrail shields for all selected models
  enable_tracing?: boolean; // If true, enables OTel tracing for the playground session
  vector_stores?: { vector_store_id: string }[]; // Optional vector stores to register; embedding models must be in models
};

export type DeleteLSDRequest = {
  name: string;
  preserve_vector_store?: boolean;
};

export type CreateVectorStoreRequest = {
  name: string;
};

export type GenAiAPIs = {
  listVectorStores: ListVectorStores;
  listVectorStoreFiles: ListVectorStoreFiles;
  deleteVectorStoreFile: DeleteVectorStoreFile;
  createVectorStore: CreateVectorStore;
  uploadSource: UploadSource;
  uploadDocument: UploadDocument;
  getFileUploadStatus: GetFileUploadStatus;
  createResponse: CreateResponse;
  getLSDModels: GetLSDModels;
  exportCode: ExportCode;
  getLSDStatus: GetLSDStatus;
  installLSD: InstallLSD;
  deleteLSD: DeleteLSD;
  getAAModels: GetAAModels;
  getAAVectorStores: GetAAVectorStores;
  generateMaaSToken: GenerateMaaSToken;
  getMCPServerTools: GetMCPServerTools;
  getMCPServers: GetMCPServers;
  getMCPServerStatus: GetMCPServerStatus;
  getBFFConfig: GetBFFConfig;
  getNemoGuardrailsStatus: GetNemoGuardrailsStatus;
  initNemoGuardrails: InitNemoGuardrails;
  listMLflowPrompts: ListMLflowPrompts;
  registerMLflowPrompt: RegisterMLflowPrompt;
  getMLflowPrompt: GetMLflowPrompt;
  listMLflowPromptVersions: ListMLflowPromptVersions;
  createExternalModel: CreateExternalModel;
  verifyExternalModel: VerifyExternalModel;
  deleteExternalModel: DeleteExternalModel;
  listAgentProfiles: ListAgentProfiles;
  getAgentProfile: GetAgentProfile;
  updateAgentProfile: UpdateAgentProfile;
  deleteAgentProfile: DeleteAgentProfile;
  createAgentProfile: CreateAgentProfile;
  listAgentDeployments: ListAgentDeployments;
  createAgentDeployment: CreateAgentDeployment;
  getAgentDeployment: GetAgentDeployment;
  deleteAgentDeployment: DeleteAgentDeployment;
};

export interface SubscriptionInfo {
  name: string;
  displayName?: string;
  description?: string;
}

/** Raw MaaS model as returned by the MaaS API (before conversion to AIModel). */
export interface MaaSModel {
  id: string;
  object: string;
  created: number;
  owned_by: string;
  ready: boolean;
  display_name?: string;
  usecase?: string;
  description?: string;
  url?: string;
  capabilities?: string[];
  model_type?: LlamaModelType;
  subscriptions?: SubscriptionInfo[];
}

export type MaaSTokenRequest = {
  name?: string;
  description?: string;
  expiresIn?: string;
  ephemeral?: boolean;
  subscription?: string;
};
export interface MaaSTokenResponse {
  key: string;
  expiresAt?: string;
}

export type ModArchRestGET<T> = (
  queryParams?: Record<string, unknown>,
  opts?: APIOptions,
) => Promise<T>;

export type ModArchRestCREATE<T, D> = (data: D, opts?: APIOptions) => Promise<T>;

export type ModArchRestDELETE<T, D> = (
  data: D,
  queryParams?: Record<string, unknown>,
  opts?: APIOptions,
) => Promise<T>;

type ListVectorStores = ModArchRestGET<VectorStore[]>;
type ListVectorStoreFiles = ModArchRestGET<VectorStoreFile[]>;
type CreateVectorStore = ModArchRestCREATE<VectorStore, CreateVectorStoreRequest>;
type DeleteVectorStoreFile = ModArchRestDELETE<string, Record<string, never>>;
type GetLSDModels = ModArchRestGET<LlamaModel[]>;
type UploadSource = ModArchRestCREATE<FileUploadJobResponse, FormData>;
type UploadDocument = ModArchRestCREATE<DocumentUploadResponse, FormData>;
type GetFileUploadStatus = ModArchRestGET<FileUploadStatusResponse>;
type CreateResponse = (
  data: CreateResponseRequest,
  opts?: APIOptions & {
    onStreamData?: (chunk: string, clearPrevious?: boolean, isReasoning?: boolean) => void;
    onToolCall?: (event: ToolCallStreamEvent) => void;
    abortSignal?: AbortSignal;
  },
) => Promise<SimplifiedResponseData>;
type ExportCode = ModArchRestCREATE<CodeExportData, CodeExportRequest>;
type GetLSDStatus = ModArchRestGET<LlamaStackDistributionModel>;
type InstallLSD = ModArchRestCREATE<LlamaStackDistributionModel, InstallLSDRequest>;
type DeleteLSD = ModArchRestDELETE<string, DeleteLSDRequest>;
type GetAAModels = ModArchRestGET<AAModelResponse[]>;
type GetAAVectorStores = ModArchRestGET<ExternalVectorStoreSummary[]>;
type GenerateMaaSToken = ModArchRestCREATE<MaaSTokenResponse, MaaSTokenRequest>;
type GetMCPServerTools = ModArchRestGET<MCPToolsStatus>;
type GetMCPServers = ModArchRestGET<MCPServersResponse>;
type GetMCPServerStatus = ModArchRestGET<MCPConnectionStatus>;
type GetBFFConfig = ModArchRestGET<BFFConfig>;
type GetNemoGuardrailsStatus = ModArchRestGET<NemoGuardrailsStatus>;
type InitNemoGuardrails = (
  _data: Record<string, never>,
  opts?: APIOptions,
) => Promise<{ name: string }>;
type ListMLflowPrompts = ModArchRestGET<MLflowPromptsResponse>;
type RegisterMLflowPrompt = ModArchRestCREATE<MLflowPromptVersion, MLflowRegisterPromptRequest>;
type GetMLflowPrompt = ModArchRestGET<MLflowPromptVersion>;
type ListMLflowPromptVersions = ModArchRestGET<MLflowPromptVersionsResponse>;
type CreateExternalModel = ModArchRestCREATE<ExternalModelResponse, ExternalModelRequest>;
type VerifyExternalModel = ModArchRestCREATE<
  VerifyExternalModelResponse,
  VerifyExternalModelRequest
>;
type DeleteExternalModel = ModArchRestDELETE<string, Record<string, never>>;
type ListAgentProfiles = ModArchRestGET<import('./agentProfile/types').AgentProfileListResponse>;
type GetAgentProfile = ModArchRestGET<import('./agentProfile/types').AgentProfile>;
type DeleteAgentProfile = ModArchRestDELETE<void, { id: string }>;
type UpdateAgentProfile = (
  data: import('./agentProfile/types').AgentProfileUpdateRequest & { id: string },
  opts?: APIOptions,
) => Promise<import('./agentProfile/types').AgentProfileUpdateResponse>;
type CreateAgentProfile = ModArchRestCREATE<
  import('./agentProfile/types').AgentProfileCreateResponse,
  import('./agentProfile/types').AgentProfileCreateRequest
>;
type ListAgentDeployments = ModArchRestGET<
  import('./agentProfile/types').AgentDeploymentListResponse
>;
type CreateAgentDeployment = ModArchRestCREATE<
  import('./agentProfile/types').AgentDeploymentCreateResponse,
  import('./agentProfile/types').AgentDeploymentCreateRequest
>;
type GetAgentDeployment = ModArchRestGET<import('./agentProfile/types').AgentDeploymentSummary>;
type DeleteAgentDeployment = ModArchRestDELETE<void, { id: string }>;

export type ErrorPattern = 'full-failure' | 'partial-failure' | 'streaming-interruption';
export type ErrorVariant = 'danger' | 'warning';

/**
 * Error component identifiers - single source of truth for error attribution.
 * Maps to Component* constants in packages/gen-ai/bff/internal/integrations/llamastack/errors.go
 */
export const ERROR_COMPONENTS = {
  GUARDRAILS: 'guardrails',
  RAG: 'rag',
  MCP: 'mcp',
  MODEL: 'model',
  OGX: 'ogx',
  BFF: 'bff',
  ASR: 'asr',
} as const;

export type ErrorComponent = (typeof ERROR_COMPONENTS)[keyof typeof ERROR_COMPONENTS];

/**
 * Components that represent partial failures (warning state).
 * Full failures from these components still render as danger alerts.
 */
export const PARTIAL_FAILURE_COMPONENTS: ReadonlySet<ErrorComponent> = new Set([
  ERROR_COMPONENTS.GUARDRAILS,
  ERROR_COMPONENTS.RAG,
  ERROR_COMPONENTS.MCP,
]);

/**
 * Display names for error components shown in the UI.
 */
export const ERROR_COMPONENT_DISPLAY_NAMES: Readonly<Record<string, string>> = {
  [ERROR_COMPONENTS.GUARDRAILS]: 'Guardrails',
  [ERROR_COMPONENTS.RAG]: 'RAG',
  [ERROR_COMPONENTS.MCP]: 'MCP',
  [ERROR_COMPONENTS.MODEL]: 'Model',
  [ERROR_COMPONENTS.OGX]: 'OGX',
  [ERROR_COMPONENTS.BFF]: 'BFF',
  [ERROR_COMPONENTS.ASR]: 'Audio Transcription',
};

export interface ErrorDetails {
  component: string;
  errorCode: string;
  rawMessage: string;
}

export interface ClassifiedError {
  pattern: ErrorPattern;
  variant: ErrorVariant;
  title: string;
  description: string;
  details: ErrorDetails;
  isRetriable: boolean;
  traceId?: string;
}

export interface ApiError {
  error: {
    component: ErrorComponent;
    code: string;
    message: string;
    tool_name?: string;
    retriable: boolean;
  };
  trace_id?: string;
}

/**
 * Custom error class that extends Error and carries structured API error payload.
 * Preserves stack traces and works with instanceof checks while maintaining
 * the ApiError structure for error handling logic.
 */
export class ApiErrorClass extends Error implements ApiError {
  error: ApiError['error'];

  // eslint-disable-next-line camelcase
  trace_id?: string;

  constructor(error: ApiError['error'], traceId?: string) {
    super(error.message);
    this.name = 'ApiError';
    this.error = error;
    // eslint-disable-next-line camelcase
    this.trace_id = traceId;
    // Maintains proper prototype chain for instanceof checks
    Object.setPrototypeOf(this, ApiErrorClass.prototype);
  }
}

/**
 * Type guard to check if an error is an ApiError (class instance or plain object).
 * Works with both ApiErrorClass instances and legacy plain object throws.
 */
export function isApiError(error: unknown): error is ApiError {
  if (typeof error !== 'object' || error === null || !('error' in error)) {
    return false;
  }

  const errorObj = error.error;
  if (typeof errorObj !== 'object' || errorObj === null) {
    return false;
  }

  return (
    'component' in errorObj &&
    'code' in errorObj &&
    'message' in errorObj &&
    'retriable' in errorObj
  );
}
