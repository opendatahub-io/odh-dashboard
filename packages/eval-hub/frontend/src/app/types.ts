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

// ---------------------------------------------------------------------------
// EvalHub health response type matching the BFF response shape
// ---------------------------------------------------------------------------

/**
 * The three states the /evalhub/health endpoint can report.
 *
 * - "healthy"             — CR found in dashboard namespace, service responded.
 * - "service-unreachable" — CR found (URL known) but service did not respond.
 * - "cr-not-found"        — No EvalHub CR in the dashboard namespace; operator not configured.
 */
export type EvalHubHealthStatus = 'healthy' | 'service-unreachable' | 'cr-not-found';

export type EvalHubHealthResponse = {
  status: EvalHubHealthStatus;
  available: boolean;
};

export type QueueAvailability = {
  status: 'active' | 'inactive' | 'unknown';
  reason?: string;
  message?: string;
};

export type HardwareProfileIdentifier = {
  identifier: string;
  display_name?: string;
  resource_type?: string;
  min_count?: string;
  default_count?: string;
  max_count?: string;
};

export type HardwareProfileInfo = {
  name: string;
  display_name?: string;
  description?: string;
  scheduling_type?: 'node' | 'queue';
  identifiers: HardwareProfileIdentifier[];
  queue_name?: string;
  priority_class_name?: string;
  queue_availability?: QueueAvailability;
  compatibility?: HardwareProfileValidationResult;
};

export type InfoResponse = {
  version?: string;
  build?: string;
  build_date?: string;
  git_hash?: string;
  hardware_profiles: HardwareProfileInfo[];
};

export type KueueAvailability = {
  enabled: boolean;
  scheduling_ready: boolean;
};

// ---------------------------------------------------------------------------
// EvalHub CR status types matching the BFF response shape
// ---------------------------------------------------------------------------

export type EvalHubCRPhase = 'Initializing' | 'Ready' | 'Failed' | 'Pending' | 'Unknown';

export type EvalHubCondition = {
  type: string;
  status: string;
  lastTransitionTime?: string;
  reason?: string;
  message?: string;
};

export type EvalHubCRStatus = {
  name: string;
  namespace: string;
  phase: EvalHubCRPhase;
  ready: string;
  url?: string;
  activeProviders?: string[];
  conditions?: EvalHubCondition[];
  lastUpdateTime?: string;
  readyReplicas: number;
  replicas: number;
};

// ---------------------------------------------------------------------------
// EvalHub evaluation job types matching the BFF response shape
// ---------------------------------------------------------------------------

export type EvaluationJobState =
  | 'pending'
  | 'running'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'stopping'
  | 'stopped'
  | 'partially_failed';

type JobMessage = {
  message?: string;
  message_code?: string;
  message_origin?: 'server' | 'runtime' | 'adapter' | 'sdk';
};

type JobResource = {
  id: string;
  tenant?: string;
  created_at?: string;
  updated_at?: string;
  read_only?: boolean;
  owner?: string;
  mlflow_experiment_id?: string;
};

type JobStatus = {
  state: EvaluationJobState;
  message?: JobMessage;
  benchmarks?: BenchmarkState[];
};

export type BenchmarkState = {
  provider_id?: string;
  id: string;
  benchmark_index?: number;
  status: string;
  error_message?: JobMessage;
  warning_message?: JobMessage;
  started_at?: string;
  completed_at?: string;
};

type BenchmarkTestResult = {
  primary_score?: number;
  primary_score_metric?: string;
  lower_is_better?: boolean;
  threshold?: number;
  pass?: boolean;
};

type BenchmarkResult = {
  id: string;
  provider_id?: string;
  benchmark_index?: number;
  metrics?: Record<string, unknown>;
  artifacts?: Record<string, unknown>;
  mlflow_run_id?: string;
  logs_path?: string;
  test?: BenchmarkTestResult;
};

type JobTestResult = {
  score?: number;
  threshold?: number;
  pass?: boolean;
};

type JobResults = {
  benchmarks?: BenchmarkResult[];
  mlflow_experiment_url?: string;
  test?: JobTestResult;
};

type ModelAuth = {
  secret_ref?: string;
};

type JobModel = {
  url?: string;
  name: string;
  parameters?: Record<string, unknown>;
  auth?: ModelAuth;
};

export type JobPrimaryScore = {
  metric: string;
  lower_is_better: boolean;
};

export type JobPassCriteria = {
  threshold: number;
};

export type TestDataRefType = 'data_set' | 'pre_recorded_data';

export type S3DataRef = {
  bucket?: string;
  key?: string;
  secret_ref?: string;
};

export type TestDataRefPVC = {
  claim_name?: string;
  sub_path?: string;
};

export type TestDataRefGit = {
  url?: string;
  ref?: string;
  sub_path?: string;
  secret_ref?: string;
};

export type TestDataRefHF = {
  repo_id?: string;
  revision?: string;
  sub_path?: string;
  secret_ref?: string;
};

export type TestDataRef = {
  type?: TestDataRefType;
  s3?: S3DataRef;
  pvc?: TestDataRefPVC;
  git?: TestDataRefGit;
  hf?: TestDataRefHF;
};

export type HardwareResourceConfig = {
  request?: string;
  limit?: string;
};

export type HardwareGPUConfig = {
  name: string;
  count: number;
};

export type HardwareQueueConfig = {
  kind?: string;
  name: string;
};

export type HardwareConfig = {
  hardware_profile_name?: string;
  cpu?: HardwareResourceConfig;
  memory?: HardwareResourceConfig;
  gpu?: HardwareGPUConfig;
  queue?: HardwareQueueConfig;
};

type JobBenchmark = {
  id: string;
  provider_id?: string;
  benchmark_index?: number;
  weight?: number;
  primary_score?: JobPrimaryScore;
  pass_criteria?: JobPassCriteria;
  parameters?: Record<string, unknown>;
  test_data_ref?: TestDataRef;
  hardware_config?: HardwareConfig;
};

type JobCollection = {
  id: string;
  benchmarks?: JobBenchmark[];
};

type ExperimentTag = {
  key: string;
  value: string;
};

type JobExperiment = {
  name?: string;
  tags?: ExperimentTag[];
  artifact_location?: string;
};

type OciCoordinates = {
  oci_host?: string;
  oci_repository?: string;
  oci_tag?: string;
  oci_subject?: string;
  annotations?: Record<string, string>;
};

type OciExport = {
  coordinates?: OciCoordinates;
  k8s?: { connection?: string };
};

type JobExports = {
  oci?: OciExport;
};

export type EvaluationJob = {
  resource: JobResource;
  status: JobStatus;
  results: JobResults;
  name?: string;
  description?: string;
  tags?: string[];
  model: JobModel;
  pass_criteria?: JobPassCriteria;
  benchmarks?: JobBenchmark[] | null;
  collection?: JobCollection;
  experiment?: JobExperiment;
  hardware_config?: HardwareConfig;
  custom?: Record<string, unknown>;
  exports?: JobExports;
};

type PaginationLink = {
  href: string;
};

export type EvaluationJobsResponse = {
  first?: PaginationLink;
  next?: PaginationLink;
  limit?: number;
  total_count?: number;
  items: EvaluationJob[];
  errors?: string[];
};

export type ListEvaluationJobsParams = {
  namespace?: string;
  limit?: number;
  offset?: number;
  status?: string;
  name?: string;
  tags?: string;
};

export type EvaluationJobsResult = {
  jobs: EvaluationJob[];
  totalCount: number;
  truncated: boolean;
};

// ---------------------------------------------------------------------------
// Collection / Benchmark Suite types
// ---------------------------------------------------------------------------

export type CollectionResource = {
  id: string;
  tenant?: string;
  created_at?: string;
  updated_at?: string;
  read_only?: boolean;
  owner?: string;
  version_counter?: number;
};

export type CollectionStatus = {
  run_count?: number;
};

export type CollectionPrimaryScore = {
  metric: string;
  lower_is_better: boolean;
};

export type CollectionPassCriteria = {
  threshold: number;
};

export type CollectionBenchmark = {
  id: string;
  url?: string;
  provider_id?: string;
  weight?: number;
  primary_score?: CollectionPrimaryScore;
  pass_criteria?: CollectionPassCriteria;
  parameters?: Record<string, unknown>;
  test_data_ref?: TestDataRef;
};

export type Collection = {
  resource: CollectionResource;
  name: string;
  // EvalHub returns clone lineage at the collection level.
  derived_from?: string;
  category?: string;
  description?: string;
  tags?: string[];
  domains?: string[];
  tasks?: string[];
  modalities?: string[];
  industries?: string[];
  evaluation_targets?: string[];
  curation_order?: number;
  pinned_order?: number;
  status?: CollectionStatus;
  custom?: Record<string, unknown>;
  pass_criteria?: CollectionPassCriteria;
  benchmarks?: CollectionBenchmark[];
};

export type CollectionResolution = {
  collection: Collection;
  wasCreated: boolean;
};

export type CollectionPatchOperation =
  | {
      op: 'replace' | 'add';
      path: string;
      value: unknown;
    }
  | {
      op: 'remove';
      path: string;
    };

export type CollectionScope = 'system' | 'tenant';

export type CollectionSortBy = 'curation_order';

export type CollectionFilterParams = {
  domains?: string[];
  industries?: string[];
  evaluationTargets?: string[];
};

export type CloneCollectionRequest = {
  name?: string;
  description?: string;
  category?: string;
  tags?: string[];
  domains?: string[];
  tasks?: string[];
  modalities?: string[];
  industries?: string[];
  evaluation_targets?: string[];
  custom?: Record<string, unknown>;
  pass_criteria?: CollectionPassCriteria;
  benchmarks?: CollectionBenchmark[];
};

export type CreateCollectionRequest = {
  name: string;
  category?: string;
  description?: string;
  tags?: string[];
  domains?: string[];
  tasks?: string[];
  modalities?: string[];
  industries?: string[];
  evaluation_targets?: string[];
  custom?: Record<string, unknown>;
  pass_criteria?: CollectionPassCriteria;
  benchmarks: CollectionBenchmark[];
};

export type CollectionGenerationRequest = {
  evaluation_goal: string;
  model: {
    name: string;
    url: string;
    parameters?: Record<string, unknown>;
    auth?: {
      secret_ref?: string;
    };
  };
  provider_filter?: string;
  max_benchmarks?: number;
  strictness?: 'lenient' | 'moderate' | 'strict';
  generation_effort?: 'low' | 'standard' | 'high';
};

export type CollectionGenerationRequestSummary = CollectionGenerationRequest & {
  max_benchmarks: number;
  strictness: 'lenient' | 'moderate' | 'strict';
  generation_effort: 'low' | 'standard' | 'high';
};

export type CollectionGenerationState =
  'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export type CollectionGenerationProgressActionName =
  | 'guardrails_check'
  | 'search_benchmarks'
  | 'get_provider_details'
  | 'list_collections'
  | 'validate_proposal'
  | 'calibrate_proposal'
  | 'finalize_proposal';

export type CollectionGenerationProgressAction = {
  name: CollectionGenerationProgressActionName;
  completed_at: string;
};

export type CollectionGenerationProgress = {
  phase: 'guardrails' | 'catalog_discovery' | 'model_generation' | 'validation' | 'finalization';
  updated_at: string;
  last_completed_action?: CollectionGenerationProgressAction;
};

export type CollectionGenerationErrorCode =
  | 'guardrails_rejected'
  | 'guardrails_unavailable'
  | 'no_relevant_benchmarks'
  | 'model_failed'
  | 'tool_failed'
  | 'validation_failed'
  | 'timeout'
  | 'launch_failed'
  | 'workload_failed';

export type CollectionGenerationErrorCategory =
  'prompt_injection' | 'exfiltration' | 'topic_relevance' | 'unsupported_capability';

export type CollectionGenerationStatusError =
  | {
      code: 'guardrails_rejected';
      message: string;
      category: CollectionGenerationErrorCategory;
    }
  | {
      code: Exclude<CollectionGenerationErrorCode, 'guardrails_rejected'>;
      message: string;
      category?: never;
    };

type CollectionGenerationStatusTimestamps = {
  started_at?: string;
  completed_at?: string;
};

export type CollectionGenerationStatus =
  | (CollectionGenerationStatusTimestamps & { state: 'pending' })
  | (CollectionGenerationStatusTimestamps & {
      state: 'running';
      progress?: CollectionGenerationProgress;
    })
  | (CollectionGenerationStatusTimestamps & { state: 'completed' })
  | (CollectionGenerationStatusTimestamps & {
      state: 'failed';
      error: CollectionGenerationStatusError;
    })
  | (CollectionGenerationStatusTimestamps & { state: 'cancelled' });

export type CollectionGenerationBenchmarkReason = {
  provider_id: string;
  id: string;
  reason: string;
};

export type CollectionGenerationExplanation = {
  selected_benchmarks: CollectionGenerationBenchmarkReason[];
  rejected_benchmarks: CollectionGenerationBenchmarkReason[];
};

export type CollectionGenerationAction = {
  name: string;
  outcome: 'success' | 'error';
  summary: string;
};

export type CollectionGenerationBenchmark = Omit<
  CollectionBenchmark,
  'provider_id' | 'weight' | 'parameters'
> & {
  provider_id?: string | null;
  weight?: number | null;
  parameters?: Record<string, unknown> | null;
};

export type CollectionGenerationResult = {
  collection: Omit<CreateCollectionRequest, 'benchmarks'> & {
    benchmarks: CollectionGenerationBenchmark[];
  };
  yaml: string;
  rationale: string;
  explanation: CollectionGenerationExplanation;
  actions: CollectionGenerationAction[];
  actions_truncated?: boolean;
};

export type CollectionGenerationResourceMetadata = {
  id: string;
  tenant: string;
  owner: string;
  created_at: string;
  updated_at: string;
};

type CollectionGenerationResourceFields = {
  resource: CollectionGenerationResourceMetadata;
  request: CollectionGenerationRequestSummary;
};

export type CollectionGenerationResource =
  | (CollectionGenerationResourceFields & {
      status: Extract<CollectionGenerationStatus, { state: 'completed' }>;
      result: CollectionGenerationResult;
    })
  | (CollectionGenerationResourceFields & {
      status: Exclude<CollectionGenerationStatus, { state: 'completed' }>;
      result?: never;
    });

export type ListCollectionsParams = CollectionFilterParams & {
  namespace?: string;
  limit?: number;
  offset?: number;
  name?: string;
  category?: string | null;
  tags?: string[];
  scope?: CollectionScope;
  sortBy?: CollectionSortBy;
};

export type ImportCollectionResponse = {
  collection: Collection;
  warnings?: string[];
};

export type ImportCollectionAccessResponse = {
  allowed: boolean;
};

export type CollectionsListResponse = {
  items: Collection[];
  total_count?: number;
  limit?: number;
  /** Fetch-all mode only: true when the BFF aggregate hit its item cap. */
  truncated?: boolean;
};

// ---------------------------------------------------------------------------
// Provider / Standardised Benchmarks
// ---------------------------------------------------------------------------

export type ProviderResource = {
  id: string;
  tenant?: string;
  created_at?: string;
  updated_at?: string;
  read_only?: boolean;
  owner?: string;
};

export type ProviderBenchmarkScore = {
  metric: string;
  lower_is_better: boolean;
};

export type ProviderBenchmarkPassCriteria = {
  threshold: number;
};

export type BenchmarkAgentMetadata = {
  result_interpretation?: string;
  score_ranges?: { min: number; max: number; label: string; description?: string }[];
};

export type ProviderBenchmark = {
  id: string;
  url?: string;
  name: string;
  description?: string;
  category?: string;
  metrics?: string[];
  tags?: string[];
  num_few_shot?: number;
  dataset_size?: number;
  primary_score?: ProviderBenchmarkScore;
  pass_criteria?: ProviderBenchmarkPassCriteria;
  agent?: BenchmarkAgentMetadata;
};

export type FlatBenchmark = ProviderBenchmark & {
  providerId: string;
  providerName: string;
  providerAgent?: ProviderAgentMetadata;
};

export type ProviderEnvVar = {
  name: string;
  value: string;
};

export type ProviderK8sRuntime = {
  image?: string;
  entrypoint?: string[];
  cpu_request?: string;
  memory_request?: string;
  cpu_limit?: string;
  memory_limit?: string;
  gpu?: {
    resource?: string;
    count?: number;
  };
  env?: ProviderEnvVar[];
};

export type ProviderLocalRuntime = {
  command?: string;
  env?: ProviderEnvVar[];
};

export type ProviderRuntime = {
  k8s?: ProviderK8sRuntime;
  local?: ProviderLocalRuntime;
};

export type ProviderAgentMetadata = {
  evaluates?: string[];
  recommended_when?: string[];
  target_type?: string;
  summary?: string;
  complements?: string[];
  hints?: string[];
  result_interpretation?: string[];
};

export type Provider = {
  resource: ProviderResource;
  name: string;
  title?: string;
  description?: string;
  tags?: string[];
  runtime?: ProviderRuntime;
  benchmarks?: ProviderBenchmark[];
  agent?: ProviderAgentMetadata;
};

export type ProvidersResponse = {
  items: Provider[];
  total_count?: number;
};

export type HardwareProfileValidationRequest = {
  hardware_profiles: string[];
  provider_ids: string[];
};

export type HardwareProfileResourceMismatch = {
  provider_id: string;
  resource: string;
  required: string;
  available: string;
  message: string;
};

export type HardwareProfileValidationResult = {
  compatible: boolean;
  hardware_profile: string;
  mismatches?: HardwareProfileResourceMismatch[];
};

export type HardwareProfileValidationResponse = {
  items: HardwareProfileValidationResult[];
};

// ---------------------------------------------------------------------------
// Create Evaluation Job request / response
// ---------------------------------------------------------------------------

export type CreateEvaluationJobRequest = {
  name: string;
  description?: string;
  tags?: string[];
  model: {
    url: string;
    name: string;
    parameters?: Record<string, unknown>;
    auth?: {
      secret_ref?: string;
    };
  };
  pass_criteria?: JobPassCriteria;
  benchmarks?: JobBenchmark[];
  collection?: JobCollection;
  experiment?: JobExperiment;
  custom?: Record<string, unknown>;
  exports?: JobExports;
  hardware_config?: HardwareConfig;
  /** Deprecated compatibility fallback. Prefer hardware_config.queue. */
  queue?: HardwareQueueConfig;
};

export type CreateEvaluationJobResponse = EvaluationJob;

// ---------------------------------------------------------------------------
// Source mode types for evaluation run configuration
// ---------------------------------------------------------------------------

export type SourceMode = 'model' | 'agent' | 'prerecorded';

export type ModelSelection = 'cluster' | 'external';

// ---------------------------------------------------------------------------
// InferenceService types (from BFF)
// ---------------------------------------------------------------------------

export type InferenceServiceItem = {
  name: string;
  url?: string;
  ready: boolean;
  model_format_name?: string;
  api_protocol?: 'REST' | 'gRPC';
};

export type InferenceServicesResponse = {
  items: InferenceServiceItem[];
  warning?: string;
};

// ---------------------------------------------------------------------------
// Connection verification types
// ---------------------------------------------------------------------------

export type VerifyConnectionRequest = {
  source_type: SourceMode;
  base_url: string;
  secret_name?: string;
  secret_value?: string;
  model_id?: string;
};

export type VerifyConnectionResponse = {
  success: boolean;
  message: string;
  response_time_ms?: number;
  openai_compatible?: boolean;
};

export type ConnectionValidationStatus = 'idle' | 'validating' | 'success' | 'error';

export type ConnectionValidationState = {
  status: ConnectionValidationStatus;
  message?: string;
  errorCode?: string;
};
