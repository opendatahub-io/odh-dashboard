package evalhub

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// ListEvaluationJobsParams holds optional query parameters for the list evaluations endpoint.
type ListEvaluationJobsParams struct {
	Namespace string
	Limit     string
	Offset    string
	Status    string
	Name      string
	Tags      string
}

// ListCollectionsParams holds optional query parameters for the list collections endpoint.
// Limit and Offset are kept as raw strings so an explicitly supplied value (even "0")
// stays distinguishable from an omitted one, which selects fetch-all mode.
type ListCollectionsParams struct {
	Namespace         string
	Limit             string
	Offset            string
	Name              string
	Category          string
	Tags              string
	Scope             string
	SortBy            string
	Domains           string
	Industries        string
	EvaluationTargets string
}

// CollectionPatchOperation is one JSON Patch operation accepted by EvalHub's
// collection PATCH endpoint.
type CollectionPatchOperation struct {
	Op    string          `json:"op"`
	Path  string          `json:"path"`
	Value json.RawMessage `json:"value,omitempty"`
}

// GetJobLogsParams holds optional query parameters for the log endpoints.
type GetJobLogsParams struct {
	TailLines    string
	Timestamps   string
	SinceSeconds string
}

// EvaluationJobLogsResponse contains log content and whether the upstream
// service truncated it because of its server-side limits.
type EvaluationJobLogsResponse struct {
	Logs      string
	Truncated bool
}

// EvaluationJobsResult is the aggregated result of listing evaluation jobs.
// TotalCount is the upstream count of all matching jobs; Truncated is true when
// the fetch-all cap dropped jobs from the result.
type EvaluationJobsResult struct {
	Items      []EvaluationJob
	TotalCount int
	Truncated  bool
}

// EvalHubClientInterface defines the operations available against the EvalHub API.
type EvalHubClientInterface interface {
	HealthCheck(ctx context.Context, namespace string) (*HealthResponse, error)
	ListEvaluationJobs(ctx context.Context, params ListEvaluationJobsParams) (EvaluationJobsResult, error)
	GetEvaluationJob(ctx context.Context, id string, namespace string) (*EvaluationJob, error)
	CreateEvaluationJob(ctx context.Context, namespace string, req CreateEvaluationJobRequest) (*EvaluationJob, error)
	CancelEvaluationJob(ctx context.Context, id string, namespace string, hardDelete bool) error
	ListCollections(ctx context.Context, params ListCollectionsParams) (CollectionsResponse, error)
	CreateCollection(ctx context.Context, namespace string, req CreateCollectionRequest) (*Collection, error)
	CreateCollectionGeneration(ctx context.Context, namespace string, req CreateCollectionGenerationRequest) (*CollectionGenerationResource, error)
	GetCollectionGeneration(ctx context.Context, id string, namespace string) (*CollectionGenerationResource, error)
	DeleteCollectionGeneration(ctx context.Context, id string, namespace string) error
	GetCollection(ctx context.Context, id string, namespace string) (*Collection, json.RawMessage, error)
	PatchCollection(ctx context.Context, id string, namespace string, operations []CollectionPatchOperation) (*Collection, error)
	DeleteCollection(ctx context.Context, id string, namespace string) error
	CloneCollection(ctx context.Context, id string, namespace string, req CloneCollectionRequest) (*Collection, error)
	ListProviders(ctx context.Context, namespace string, limit, offset int) (ProvidersResponse, error)
	GetEvaluationJobLogs(ctx context.Context, id string, namespace string, params GetJobLogsParams) (EvaluationJobLogsResponse, error)
	GetEvaluationJobBenchmarkLogs(ctx context.Context, id string, benchmarkIndex int, namespace string, params GetJobLogsParams) (EvaluationJobLogsResponse, error)
	GetInfo(ctx context.Context, namespace string) (*InfoResponse, error)
}

// InfoResponse is the response from the EvalHub global info API. HardwareProfiles
// lists the enabled hardware profiles available to the tenant, as filtered by the
// service (queue-backed profiles only appear when their LocalQueue exists in the
// tenant namespace).
type InfoResponse struct {
	Version          string                `json:"version"`
	Build            string                `json:"build"`
	BuildDate        string                `json:"build_date"`
	GitHash          string                `json:"git_hash"`
	HardwareProfiles []HardwareProfileInfo `json:"hardware_profiles"`
}

// HardwareProfileInfo describes an enabled platform hardware profile available
// to a tenant, mirroring the service's info API contract.
type HardwareProfileInfo struct {
	Name              string                      `json:"name"`
	DisplayName       string                      `json:"display_name,omitempty"`
	Description       string                      `json:"description,omitempty"`
	SchedulingType    string                      `json:"scheduling_type,omitempty"` // "node" or "queue"
	Identifiers       []HardwareProfileIdentifier `json:"identifiers"`
	QueueName         string                      `json:"queue_name,omitempty"`
	PriorityClassName string                      `json:"priority_class_name,omitempty"`
	QueueAvailability *QueueAvailability          `json:"queue_availability,omitempty"`
}

// HardwareProfileIdentifier describes a resource and its allowed quantities.
// Counts are strings so both integer counts and Kubernetes quantities (e.g. 2Gi)
// have a consistent representation.
type HardwareProfileIdentifier struct {
	Identifier   string `json:"identifier"`
	DisplayName  string `json:"display_name,omitempty"`
	ResourceType string `json:"resource_type,omitempty"` // "cpu", "memory", or "accelerator"
	MinCount     string `json:"min_count,omitempty"`
	DefaultCount string `json:"default_count,omitempty"`
	MaxCount     string `json:"max_count,omitempty"`
}

// QueueAvailability reports the tenant LocalQueue's Active condition for
// queue-backed profiles.
type QueueAvailability struct {
	Status  string `json:"status"` // "active", "inactive", or "unknown"
	Reason  string `json:"reason,omitempty"`
	Message string `json:"message,omitempty"`
}

// HealthResponse represents the eval-hub health check response.
type HealthResponse struct {
	Status string `json:"status"`
}

// EvaluationJobsResponse is the paginated response from the EvalHub API.
type EvaluationJobsResponse struct {
	Items      []EvaluationJob `json:"items"`
	TotalCount int             `json:"total_count"`
	Limit      int             `json:"limit"`
	Next       *PaginationLink `json:"next,omitempty"`
}

// PaginationLink represents a link to another page in a paginated EvalHub response.
type PaginationLink struct {
	Href string `json:"href"`
}

// EvaluationJob represents an evaluation job from eval-hub.
type EvaluationJob struct {
	Resource       JobResource      `json:"resource"`
	Status         JobStatus        `json:"status"`
	Results        JobResults       `json:"results"`
	Name           string           `json:"name,omitempty"`
	Description    string           `json:"description,omitempty"`
	Tags           []string         `json:"tags,omitempty"`
	Model          JobModel         `json:"model"`
	PassCriteria   *JobPassCriteria `json:"pass_criteria,omitempty"`
	Benchmarks     []JobBenchmark   `json:"benchmarks,omitempty"`
	Collection     *JobCollectionID `json:"collection,omitempty"`
	Experiment     *JobExperiment   `json:"experiment,omitempty"`
	HardwareConfig *HardwareConfig  `json:"hardware_config,omitempty"`
	Custom         map[string]any   `json:"custom,omitempty"`
	Exports        *JobExports      `json:"exports,omitempty"`
}

type JobResource struct {
	ID                 string `json:"id"`
	Tenant             string `json:"tenant,omitempty"`
	CreatedAt          string `json:"created_at,omitempty"`
	UpdatedAt          string `json:"updated_at,omitempty"`
	ReadOnly           bool   `json:"read_only,omitempty"`
	Owner              string `json:"owner,omitempty"`
	MlflowExperimentID string `json:"mlflow_experiment_id,omitempty"`
}

type JobMessage struct {
	Message       string `json:"message,omitempty"`
	MessageCode   string `json:"message_code,omitempty"`
	MessageOrigin string `json:"message_origin,omitempty"`
}

type JobStatus struct {
	State      string           `json:"state"`
	Message    *JobMessage      `json:"message,omitempty"`
	Benchmarks []BenchmarkState `json:"benchmarks,omitempty"`
}

type BenchmarkState struct {
	ID             string     `json:"id"`
	ProviderID     string     `json:"provider_id,omitempty"`
	BenchmarkIndex *int       `json:"benchmark_index,omitempty"`
	Status         string     `json:"status"`
	StartedAt      string     `json:"started_at,omitempty"`
	CompletedAt    string     `json:"completed_at,omitempty"`
	ErrorMessage   JobMessage `json:"error_message,omitempty"`
	WarningMessage JobMessage `json:"warning_message,omitempty"`
}

type JobResults struct {
	Benchmarks          []BenchmarkResult `json:"benchmarks,omitempty"`
	MlflowExperimentURL string            `json:"mlflow_experiment_url,omitempty"`
	Test                *ResultTest       `json:"test,omitempty"`
}

type ResultTest struct {
	Score     *float64 `json:"score,omitempty"`
	Threshold *float64 `json:"threshold,omitempty"`
	Pass      *bool    `json:"pass,omitempty"`
}

type BenchmarkResultTest struct {
	PrimaryScore       *float64 `json:"primary_score,omitempty"`
	PrimaryScoreMetric string   `json:"primary_score_metric,omitempty"`
	LowerIsBetter      *bool    `json:"lower_is_better,omitempty"`
	Threshold          *float64 `json:"threshold,omitempty"`
	Pass               *bool    `json:"pass,omitempty"`
}

type BenchmarkResult struct {
	ID             string               `json:"id"`
	ProviderID     string               `json:"provider_id,omitempty"`
	BenchmarkIndex *int                 `json:"benchmark_index,omitempty"`
	Metrics        map[string]any       `json:"metrics,omitempty"`
	Artifacts      map[string]any       `json:"artifacts,omitempty"`
	MlflowRunID    string               `json:"mlflow_run_id,omitempty"`
	LogsPath       string               `json:"logs_path,omitempty"`
	Test           *BenchmarkResultTest `json:"test,omitempty"`
}

type JobModel struct {
	URL        string         `json:"url,omitempty"`
	Name       string         `json:"name"`
	Parameters map[string]any `json:"parameters,omitempty"`
	Auth       *ModelAuth     `json:"auth,omitempty"`
}

type ModelAuth struct {
	SecretRef string `json:"secret_ref,omitempty"`
}

// CreateCollectionGenerationRequest asks EvalHub to generate a dry-run benchmark collection proposal.
type CreateCollectionGenerationRequest struct {
	EvaluationGoal   string   `json:"evaluation_goal"`
	Model            JobModel `json:"model"`
	ProviderFilter   string   `json:"provider_filter,omitempty"`
	MaxBenchmarks    *int     `json:"max_benchmarks,omitempty"`
	Strictness       string   `json:"strictness,omitempty"`
	GenerationEffort string   `json:"generation_effort,omitempty"`
}

// CollectionGenerationResourceMetadata identifies the durable generation resource.
type CollectionGenerationResourceMetadata struct {
	ID        string `json:"id"`
	Tenant    string `json:"tenant"`
	Owner     string `json:"owner"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

// CollectionGenerationRequestSummary is the normalized request stored with a generation resource.
type CollectionGenerationRequestSummary struct {
	EvaluationGoal   string   `json:"evaluation_goal"`
	Model            JobModel `json:"model"`
	ProviderFilter   string   `json:"provider_filter,omitempty"`
	MaxBenchmarks    int      `json:"max_benchmarks"`
	Strictness       string   `json:"strictness"`
	GenerationEffort string   `json:"generation_effort"`
}

// CollectionGenerationStatus describes the generation lifecycle. Progress and error payloads
// remain raw JSON so the BFF can preserve their exact upstream structure.
type CollectionGenerationStatus struct {
	State       string          `json:"state"`
	StartedAt   string          `json:"started_at,omitempty"`
	CompletedAt string          `json:"completed_at,omitempty"`
	Progress    json.RawMessage `json:"progress,omitempty"`
	Error       json.RawMessage `json:"error,omitempty"`
}

// CollectionGenerationResource is a durable dry-run collection proposal. Result is absent until
// the generation reaches completed and remains raw JSON to preserve proposal fields.
type CollectionGenerationResource struct {
	Resource CollectionGenerationResourceMetadata `json:"resource"`
	Request  CollectionGenerationRequestSummary   `json:"request"`
	Status   CollectionGenerationStatus           `json:"status"`
	Result   json.RawMessage                      `json:"result,omitempty"`
}

type JobPrimaryScore struct {
	Metric        string `json:"metric"`
	LowerIsBetter bool   `json:"lower_is_better"`
}

type JobPassCriteria struct {
	Threshold float64 `json:"threshold"`
}

type S3DataRef struct {
	Bucket    string `json:"bucket"`
	Key       string `json:"key"`
	SecretRef string `json:"secret_ref"`
}

type TestDataRefPVC struct {
	ClaimName string `json:"claim_name"`
	SubPath   string `json:"sub_path,omitempty"`
}

type TestDataRefGit struct {
	URL       string `json:"url"`
	Ref       string `json:"ref"`
	SubPath   string `json:"sub_path,omitempty"`
	SecretRef string `json:"secret_ref,omitempty"`
}

type TestDataRefHF struct {
	RepoID    string `json:"repo_id"`
	Revision  string `json:"revision,omitempty"`
	SubPath   string `json:"sub_path,omitempty"`
	SecretRef string `json:"secret_ref,omitempty"`
}

type TestDataRef struct {
	Type string          `json:"type,omitempty"`
	S3   *S3DataRef      `json:"s3,omitempty"`
	PVC  *TestDataRefPVC `json:"pvc,omitempty"`
	Git  *TestDataRefGit `json:"git,omitempty"`
	HF   *TestDataRefHF  `json:"hf,omitempty"`
}

// HardwareConfig describes the resource and scheduling configuration for an evaluation job.
// HardwareProfileName is mutually exclusive with the direct resource and queue fields.
type HardwareConfig struct {
	HardwareProfileName string                  `json:"hardware_profile_name,omitempty"`
	CPU                 *HardwareResourceConfig `json:"cpu,omitempty"`
	Memory              *HardwareResourceConfig `json:"memory,omitempty"`
	GPU                 *HardwareGPUConfig      `json:"gpu,omitempty"`
	Queue               *HardwareQueueConfig    `json:"queue,omitempty"`
}

type HardwareResourceConfig struct {
	Request string `json:"request,omitempty"`
	Limit   string `json:"limit,omitempty"`
}

type HardwareGPUConfig struct {
	Name  string `json:"name,omitempty"`
	Count int64  `json:"count,omitempty"`
}

type HardwareQueueConfig struct {
	Kind string `json:"kind,omitempty"`
	Name string `json:"name"`
}

type JobBenchmark struct {
	ID             string           `json:"id"`
	ProviderID     string           `json:"provider_id,omitempty"`
	Weight         float64          `json:"weight,omitempty"`
	PrimaryScore   *JobPrimaryScore `json:"primary_score,omitempty"`
	PassCriteria   *JobPassCriteria `json:"pass_criteria,omitempty"`
	Parameters     map[string]any   `json:"parameters,omitempty"`
	TestDataRef    *TestDataRef     `json:"test_data_ref,omitempty"`
	HardwareConfig *HardwareConfig  `json:"hardware_config,omitempty"`
}

// CollectionsResponse is the paginated response from the EvalHub API. In fetch-all mode
// the BFF aggregates upstream pages; Truncated reports whether that aggregate hit its cap.
type CollectionsResponse struct {
	TotalCount int          `json:"total_count"`
	Limit      int          `json:"limit"`
	Items      []Collection `json:"items"`
	Truncated  bool         `json:"truncated,omitempty"`
}

// ProvidersResponse is the paginated response for the providers endpoint.
type ProvidersResponse struct {
	Items      []Provider `json:"items"`
	TotalCount int        `json:"total_count,omitempty"`
}

// ProviderEnvVar is a name/value environment variable pair used in runtime config.
type ProviderEnvVar struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// ProviderK8sRuntime holds Kubernetes-specific runtime configuration for a provider.
type ProviderK8sRuntime struct {
	Image         string           `json:"image,omitempty"`
	Entrypoint    []string         `json:"entrypoint,omitempty"`
	CPURequest    string           `json:"cpu_request,omitempty"`
	MemoryRequest string           `json:"memory_request,omitempty"`
	CPULimit      string           `json:"cpu_limit,omitempty"`
	MemoryLimit   string           `json:"memory_limit,omitempty"`
	GPU           *ProviderGPU     `json:"gpu,omitempty"`
	Env           []ProviderEnvVar `json:"env,omitempty"`
}

// UnmarshalJSON accepts the snake_case fields exposed by the BFF API and the
// PascalCase resource fields returned by the EvalHub service. EvalHub's Go
// runtime type has YAML/mapstructure tags for these fields but no JSON tags,
// so encoding/json serializes CPURequest, MemoryRequest, CPULimit, and
// MemoryLimit with their Go field names.
func (r *ProviderK8sRuntime) UnmarshalJSON(data []byte) error {
	type providerK8sRuntimeAlias ProviderK8sRuntime
	var runtime providerK8sRuntimeAlias
	if err := json.Unmarshal(data, &runtime); err != nil {
		return err
	}
	*r = ProviderK8sRuntime(runtime)

	var evalHubRuntime struct {
		CPURequest    string `json:"CPURequest"`
		MemoryRequest string `json:"MemoryRequest"`
		CPULimit      string `json:"CPULimit"`
		MemoryLimit   string `json:"MemoryLimit"`
	}
	if err := json.Unmarshal(data, &evalHubRuntime); err != nil {
		return err
	}
	if r.CPURequest == "" {
		r.CPURequest = evalHubRuntime.CPURequest
	}
	if r.MemoryRequest == "" {
		r.MemoryRequest = evalHubRuntime.MemoryRequest
	}
	if r.CPULimit == "" {
		r.CPULimit = evalHubRuntime.CPULimit
	}
	if r.MemoryLimit == "" {
		r.MemoryLimit = evalHubRuntime.MemoryLimit
	}

	return nil
}

type ProviderGPU struct {
	Resource string `json:"resource,omitempty"`
	Count    int64  `json:"count,omitempty"`
}

// ProviderLocalRuntime holds local-execution runtime configuration for a provider.
type ProviderLocalRuntime struct {
	Command string           `json:"command,omitempty"`
	Env     []ProviderEnvVar `json:"env,omitempty"`
}

// ProviderRuntime describes how the provider executes benchmarks (k8s or local).
type ProviderRuntime struct {
	K8s   *ProviderK8sRuntime   `json:"k8s,omitempty"`
	Local *ProviderLocalRuntime `json:"local,omitempty"`
}

// Provider represents an evaluation provider from eval-hub.
type Provider struct {
	Resource    ProviderResource    `json:"resource"`
	Name        string              `json:"name"`
	Title       string              `json:"title,omitempty"`
	Description string              `json:"description,omitempty"`
	Tags        []string            `json:"tags,omitempty"`
	Runtime     *ProviderRuntime    `json:"runtime,omitempty"`
	Benchmarks  []ProviderBenchmark `json:"benchmarks,omitempty"`
	Agent       *AgentMetadata      `json:"agent,omitempty"`
}

// AgentMetadata holds provider-level agent discoverability metadata.
type AgentMetadata struct {
	Evaluates            []string `json:"evaluates,omitempty"`
	RecommendedWhen      []string `json:"recommended_when,omitempty"`
	TargetType           string   `json:"target_type,omitempty"`
	Summary              string   `json:"summary,omitempty"`
	Complements          []string `json:"complements,omitempty"`
	Hints                []string `json:"hints,omitempty"`
	ResultInterpretation []string `json:"result_interpretation,omitempty"`
}

// ProviderResource holds the resource metadata for a provider.
type ProviderResource struct {
	ID        string `json:"id"`
	Tenant    string `json:"tenant,omitempty"`
	CreatedAt string `json:"created_at,omitempty"`
	UpdatedAt string `json:"updated_at,omitempty"`
	ReadOnly  bool   `json:"read_only,omitempty"`
	Owner     string `json:"owner,omitempty"`
}

// ProviderBenchmark represents an individual benchmark within a provider's catalogue.
// Fields match the official eval-hub API spec exactly.
type ProviderBenchmark struct {
	ID           string                         `json:"id"`
	URL          string                         `json:"url,omitempty"`
	Name         string                         `json:"name"`
	Description  string                         `json:"description,omitempty"`
	Category     string                         `json:"category,omitempty"`
	Metrics      []string                       `json:"metrics,omitempty"`
	Tags         []string                       `json:"tags,omitempty"`
	NumFewShot   int                            `json:"num_few_shot,omitempty"`
	DatasetSize  int                            `json:"dataset_size,omitempty"`
	PrimaryScore *ProviderBenchmarkScore        `json:"primary_score,omitempty"`
	PassCriteria *ProviderBenchmarkPassCriteria `json:"pass_criteria,omitempty"`
	Agent        *BenchmarkAgentMetadata        `json:"agent,omitempty"`
}

// BenchmarkAgentMetadata holds benchmark-level agent metadata.
type BenchmarkAgentMetadata struct {
	ResultInterpretation string       `json:"result_interpretation,omitempty"`
	ScoreRanges          []ScoreRange `json:"score_ranges,omitempty"`
}

// ScoreRange defines a labelled range within a benchmark's score spectrum.
type ScoreRange struct {
	Min         float64 `json:"min"`
	Max         float64 `json:"max"`
	Label       string  `json:"label"`
	Description string  `json:"description,omitempty"`
}

// ProviderBenchmarkScore defines the primary scoring metric for a provider benchmark.
type ProviderBenchmarkScore struct {
	Metric        string `json:"metric"`
	LowerIsBetter bool   `json:"lower_is_better"`
}

// ProviderBenchmarkPassCriteria defines the passing threshold for a provider benchmark.
type ProviderBenchmarkPassCriteria struct {
	Threshold float64 `json:"threshold"`
}

// Collection represents a benchmark collection from eval-hub.
type Collection struct {
	Resource          CollectionResource      `json:"resource"`
	Name              string                  `json:"name"`
	DerivedFrom       string                  `json:"derived_from,omitempty"`
	Category          string                  `json:"category,omitempty"`
	Description       string                  `json:"description,omitempty"`
	Tags              []string                `json:"tags,omitempty"`
	Domains           []string                `json:"domains,omitempty"`
	Tasks             []string                `json:"tasks,omitempty"`
	Modalities        []string                `json:"modalities,omitempty"`
	Industries        []string                `json:"industries,omitempty"`
	EvaluationTargets []string                `json:"evaluation_targets,omitempty"`
	CurationOrder     int                     `json:"curation_order,omitempty"`
	PinnedOrder       int                     `json:"pinned_order,omitempty"`
	Status            *CollectionStatus       `json:"status,omitempty"`
	Custom            map[string]any          `json:"custom,omitempty"`
	PassCriteria      *CollectionPassCriteria `json:"pass_criteria,omitempty"`
	Benchmarks        []CollectionBenchmark   `json:"benchmarks,omitempty"`
}

// CollectionResource holds the resource metadata for a collection.
type CollectionResource struct {
	ID             string `json:"id"`
	Tenant         string `json:"tenant,omitempty"`
	CreatedAt      string `json:"created_at,omitempty"`
	UpdatedAt      string `json:"updated_at,omitempty"`
	ReadOnly       bool   `json:"read_only,omitempty"`
	Owner          string `json:"owner,omitempty"`
	VersionCounter int    `json:"version_counter,omitempty"`
}

// CollectionStatus mirrors EvalHub's top-level status object on collections,
// which carries the server-computed run count.
type CollectionStatus struct {
	RunCount int `json:"run_count"`
}

// CollectionBenchmark represents a BenchmarkConfig entry within a collection.
type CollectionBenchmark struct {
	ID         string `json:"id"`
	URL        string `json:"url,omitempty"`
	ProviderID string `json:"provider_id,omitempty"`
	// Pointer weight distinguishes an omitted weight (server applies its
	// default) from an explicit zero (benchmark excluded from aggregation).
	Weight       *float64                `json:"weight,omitempty"`
	PrimaryScore *CollectionPrimaryScore `json:"primary_score,omitempty"`
	PassCriteria *CollectionPassCriteria `json:"pass_criteria,omitempty"`
	Parameters   map[string]any          `json:"parameters,omitempty"`
	TestDataRef  *TestDataRef            `json:"test_data_ref,omitempty"`
}

// CollectionPrimaryScore defines the primary scoring metric for a benchmark.
type CollectionPrimaryScore struct {
	Metric        string `json:"metric"`
	LowerIsBetter bool   `json:"lower_is_better"`
}

// CollectionPassCriteria defines the passing threshold for a benchmark.
type CollectionPassCriteria struct {
	Threshold float64 `json:"threshold"`
}

// CloneCollectionRequest is the optional payload for cloning a collection.
type CloneCollectionRequest struct {
	Name        string   `json:"name,omitempty"`
	Description string   `json:"description,omitempty"`
	Category    string   `json:"category,omitempty"`
	Tags        []string `json:"tags,omitempty"`
	// Pointer slices distinguish omitted fields (inherit) from explicit empty arrays (clear).
	Domains           *[]string               `json:"domains,omitempty"`
	Tasks             *[]string               `json:"tasks,omitempty"`
	Modalities        *[]string               `json:"modalities,omitempty"`
	Industries        *[]string               `json:"industries,omitempty"`
	EvaluationTargets *[]string               `json:"evaluation_targets,omitempty"`
	Custom            map[string]any          `json:"custom,omitempty"`
	PassCriteria      *CollectionPassCriteria `json:"pass_criteria,omitempty"`
	Benchmarks        []CollectionBenchmark   `json:"benchmarks,omitempty"`
}

// CreateCollectionRequest is the payload sent to create a tenant collection.
type CreateCollectionRequest struct {
	Name              string                  `json:"name"`
	Category          string                  `json:"category,omitempty"`
	Description       string                  `json:"description,omitempty"`
	Tags              []string                `json:"tags,omitempty"`
	Domains           []string                `json:"domains,omitempty"`
	Tasks             []string                `json:"tasks,omitempty"`
	Modalities        []string                `json:"modalities,omitempty"`
	Industries        []string                `json:"industries,omitempty"`
	EvaluationTargets []string                `json:"evaluation_targets,omitempty"`
	Custom            map[string]any          `json:"custom,omitempty"`
	PassCriteria      *CollectionPassCriteria `json:"pass_criteria,omitempty"`
	Benchmarks        []CollectionBenchmark   `json:"benchmarks"`
}

// CreateEvaluationJobRequest is the payload sent to the EvalHub API to start a new evaluation run.
type CreateEvaluationJobRequest struct {
	Name           string           `json:"name"`
	Description    string           `json:"description,omitempty"`
	Tags           []string         `json:"tags,omitempty"`
	Model          JobModel         `json:"model"`
	PassCriteria   *JobPassCriteria `json:"pass_criteria,omitempty"`
	Benchmarks     []JobBenchmark   `json:"benchmarks,omitempty"`
	Collection     *JobCollectionID `json:"collection,omitempty"`
	Experiment     *JobExperiment   `json:"experiment,omitempty"`
	Custom         map[string]any   `json:"custom,omitempty"`
	Exports        *JobExports      `json:"exports,omitempty"`
	HardwareConfig *HardwareConfig  `json:"hardware_config,omitempty"`
	// Queue is retained as a lowest-priority compatibility fallback. New callers should use HardwareConfig.Queue.
	Queue *HardwareQueueConfig `json:"queue,omitempty"`
}

type JobCollectionID struct {
	ID         string         `json:"id"`
	Benchmarks []JobBenchmark `json:"benchmarks,omitempty"`
}

type JobExperiment struct {
	Name             string          `json:"name,omitempty"`
	Tags             []ExperimentTag `json:"tags,omitempty"`
	ArtifactLocation string          `json:"artifact_location,omitempty"`
}

type ExperimentTag struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

type JobExports struct {
	OCI *OCIExport `json:"oci,omitempty"`
}

type OCIExport struct {
	Coordinates *OCICoordinates `json:"coordinates,omitempty"`
	K8s         *OCIK8s         `json:"k8s,omitempty"`
}

type OCICoordinates struct {
	OCIHost       string            `json:"oci_host,omitempty"`
	OCIRepository string            `json:"oci_repository,omitempty"`
	OCITag        string            `json:"oci_tag,omitempty"`
	OCISubject    string            `json:"oci_subject,omitempty"`
	Annotations   map[string]string `json:"annotations,omitempty"`
}

type OCIK8s struct {
	Connection string `json:"connection,omitempty"`
}

type EvalHubClient struct {
	httpClient *http.Client
	baseURL    string
	authToken  string
}

// NewEvalHubClient creates a new client configured for EvalHub.
func NewEvalHubClient(baseURL string, authToken string, insecureSkipVerify bool, rootCAs *x509.CertPool, apiPath string) *EvalHubClient {
	return NewEvalHubClientWithTransport(baseURL, authToken, insecureSkipVerify, rootCAs, apiPath, nil)
}

// NewEvalHubClientWithTransport creates a new client with an optional HTTP transport wrapper.
func NewEvalHubClientWithTransport(baseURL string, authToken string, insecureSkipVerify bool, rootCAs *x509.CertPool, apiPath string, wrapTransport func(http.RoundTripper) http.RoundTripper) *EvalHubClient {
	tlsConfig := &tls.Config{InsecureSkipVerify: insecureSkipVerify}
	if rootCAs != nil {
		tlsConfig.RootCAs = rootCAs
	}
	// The port-forward wrapper changes the connection address to localhost. Keep
	// the original service hostname for TLS SNI and certificate verification.
	if wrapTransport != nil {
		if serviceURL, err := url.Parse(baseURL); err == nil && serviceURL.Scheme == "https" && serviceURL.Hostname() != "" {
			tlsConfig.ServerName = serviceURL.Hostname()
		}
	}

	var transport http.RoundTripper = &http.Transport{TLSClientConfig: tlsConfig}
	if wrapTransport != nil {
		transport = wrapTransport(transport)
	}

	httpClient := &http.Client{
		Transport: transport,
		Timeout:   2 * time.Minute,
	}

	return &EvalHubClient{
		httpClient: httpClient,
		baseURL:    baseURL + apiPath,
		authToken:  authToken,
	}
}

// HealthCheck retrieves the health status from EvalHub.
// The namespace is sent as the X-Tenant header; /api/v1/health requires it in cluster mode.
func (c *EvalHubClient) HealthCheck(ctx context.Context, namespace string) (*HealthResponse, error) {
	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := get[HealthResponse](c, ctx, "/health", headers)
	if err != nil {
		return nil, wrapClientError(err, "HealthCheck")
	}
	return resp, nil
}

// GetInfo retrieves build metadata and the tenant's available hardware profiles
// from the EvalHub info API. The profile list is tenant-scoped via the X-Tenant
// header; local runtimes return an empty hardware_profiles array.
func (c *EvalHubClient) GetInfo(ctx context.Context, namespace string) (*InfoResponse, error) {
	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, raw, err := getWithRaw[InfoResponse](c, ctx, "/info", headers)
	if err != nil {
		return nil, wrapClientError(err, "GetInfo")
	}
	// A top-level JSON null decodes into a zero-value struct, which would silently
	// masquerade as a successful empty-profile response. Objects that omit
	// hardware_profiles remain valid.
	if bytes.Equal(bytes.TrimSpace(raw), []byte("null")) {
		return nil, wrapClientError(errors.New("info response body is null"), "GetInfo")
	}
	if resp.HardwareProfiles == nil {
		resp.HardwareProfiles = []HardwareProfileInfo{}
	}
	for i := range resp.HardwareProfiles {
		if resp.HardwareProfiles[i].Identifiers == nil {
			resp.HardwareProfiles[i].Identifiers = []HardwareProfileIdentifier{}
		}
	}
	return resp, nil
}

const evaluationJobsPageSize = 100

// evaluationJobsMaxItems caps how many jobs the fetch-all mode aggregates, bounding
// request latency for namespaces with very large job counts.
const evaluationJobsMaxItems = 1000

// ListEvaluationJobs retrieves evaluation jobs from EvalHub, forwarding any query filters.
// When no pagination is requested, all upstream pages are fetched because the UI performs
// filtering and pagination locally; the aggregate is capped at evaluationJobsMaxItems.
// Explicit limit/offset requests retain upstream pagination semantics.
// The namespace is sent as the X-Tenant header rather than a query parameter.
func (c *EvalHubClient) ListEvaluationJobs(ctx context.Context, params ListEvaluationJobsParams) (EvaluationJobsResult, error) {
	headers, err := tenantHeaders(params.Namespace)
	if err != nil {
		return EvaluationJobsResult{}, err
	}

	fetchAllPages := params.Limit == "" && params.Offset == ""
	pageParams := params
	if fetchAllPages {
		pageParams.Limit = strconv.Itoa(evaluationJobsPageSize)
		pageParams.Offset = "0"
	}

	var jobs []EvaluationJob
	// Offset-based pagination can re-serve a job on a later page when jobs are
	// created or deleted concurrently; deduplicate by ID to keep the aggregate exact.
	seen := make(map[string]struct{})
	for {
		resp, err := c.listEvaluationJobsPage(ctx, pageParams, headers)
		if err != nil {
			return EvaluationJobsResult{}, wrapClientError(err, "ListEvaluationJobs")
		}

		for _, job := range resp.Items {
			if _, duplicate := seen[job.Resource.ID]; duplicate {
				continue
			}
			seen[job.Resource.ID] = struct{}{}
			jobs = append(jobs, job)
		}
		if !fetchAllPages || resp.Next == nil || len(resp.Items) == 0 ||
			(resp.TotalCount > 0 && len(jobs) >= resp.TotalCount) {
			return EvaluationJobsResult{Items: jobs, TotalCount: resp.TotalCount}, nil
		}

		if len(jobs) >= evaluationJobsMaxItems {
			slog.Warn("evaluation jobs list truncated",
				"max_items", evaluationJobsMaxItems,
				"total_count", resp.TotalCount,
			)
			return EvaluationJobsResult{
				Items:      jobs[:evaluationJobsMaxItems],
				TotalCount: resp.TotalCount,
				Truncated:  true,
			}, nil
		}

		offset, err := strconv.Atoi(pageParams.Offset)
		if err != nil {
			return EvaluationJobsResult{}, fmt.Errorf("invalid evaluation jobs offset %q: %w", pageParams.Offset, err)
		}
		pageSize := resp.Limit
		if pageSize <= 0 {
			pageSize = len(resp.Items)
		}
		if pageSize <= 0 {
			return EvaluationJobsResult{Items: jobs, TotalCount: resp.TotalCount}, nil
		}
		nextOffset := offset + pageSize
		// In a well-behaved flow the item cap above returns before the offset
		// reaches the cap; paging past it means the upstream is re-serving
		// duplicates or short pages, so stop and flag the result truncated.
		if nextOffset >= evaluationJobsMaxItems {
			slog.Warn("evaluation jobs page budget exhausted",
				"max_items", evaluationJobsMaxItems,
				"next_offset", nextOffset,
				"total_count", resp.TotalCount,
			)
			return EvaluationJobsResult{
				Items:      jobs,
				TotalCount: resp.TotalCount,
				Truncated:  true,
			}, nil
		}
		pageParams.Offset = strconv.Itoa(nextOffset)
	}
}

func (c *EvalHubClient) listEvaluationJobsPage(
	ctx context.Context,
	params ListEvaluationJobsParams,
	headers map[string]string,
) (*EvaluationJobsResponse, error) {
	qp := url.Values{}
	if params.Limit != "" {
		qp.Set("limit", params.Limit)
	}
	if params.Offset != "" {
		qp.Set("offset", params.Offset)
	}
	if params.Status != "" {
		qp.Set("status", params.Status)
	}
	if params.Name != "" {
		qp.Set("name", params.Name)
	}
	if params.Tags != "" {
		qp.Set("tags", params.Tags)
	}

	path := "/evaluations/jobs"
	if encoded := qp.Encode(); encoded != "" {
		path = fmt.Sprintf("%s?%s", path, encoded)
	}

	return get[EvaluationJobsResponse](c, ctx, path, headers)
}

// GetEvaluationJob retrieves a single evaluation job by ID.
// The namespace is sent as the X-Tenant header to scope the request to the caller's tenant.
func (c *EvalHubClient) GetEvaluationJob(ctx context.Context, id string, namespace string) (*EvaluationJob, error) {
	path := fmt.Sprintf("/evaluations/jobs/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := get[EvaluationJob](c, ctx, path, headers)
	if err != nil {
		return nil, wrapClientError(err, "GetEvaluationJob")
	}
	return resp, nil
}

// CancelEvaluationJob cancels or permanently deletes an evaluation job.
// When hardDelete is false the upstream API cancels a running job.
// When hardDelete is true the job is permanently removed.
// The namespace is sent as the X-Tenant header rather than a query parameter.
func (c *EvalHubClient) CancelEvaluationJob(ctx context.Context, id string, namespace string, hardDelete bool) error {
	path := fmt.Sprintf("/evaluations/jobs/%s", url.PathEscape(id))
	if hardDelete {
		path += "?hard_delete=true"
	}

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return err
	}

	if err := doRequest(c, ctx, http.MethodDelete, path, headers); err != nil {
		return wrapClientError(err, "CancelEvaluationJob")
	}
	return nil
}

// CreateEvaluationJob submits a new evaluation run to the EvalHub API.
// The namespace is sent as the X-Tenant header rather than a query parameter.
func (c *EvalHubClient) CreateEvaluationJob(ctx context.Context, namespace string, req CreateEvaluationJobRequest) (*EvaluationJob, error) {
	path := "/evaluations/jobs"

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := post[EvaluationJob](c, ctx, path, req, headers)
	if err != nil {
		return nil, wrapClientError(err, "CreateEvaluationJob")
	}
	return resp, nil
}

const collectionsPageSize = 100

// collectionsMaxItems caps how many collections the fetch-all mode aggregates, bounding
// request latency for tenants with very large collection counts.
const collectionsMaxItems = 1000

// ListCollections retrieves benchmark collections from EvalHub with optional filtering and pagination.
// When no pagination is requested, all upstream pages are fetched because the UI sorts, filters,
// and paginates locally; the aggregate is capped at collectionsMaxItems. Explicit limit/offset
// requests retain upstream pagination semantics.
// Namespace is sent as the X-Tenant header; all other params are forwarded as query strings.
func (c *EvalHubClient) ListCollections(ctx context.Context, params ListCollectionsParams) (CollectionsResponse, error) {
	headers, err := tenantHeaders(params.Namespace)
	if err != nil {
		return CollectionsResponse{Items: []Collection{}}, err
	}

	fetchAllPages := params.Limit == "" && params.Offset == ""
	pageParams := params
	if fetchAllPages {
		pageParams.Limit = strconv.Itoa(collectionsPageSize)
		pageParams.Offset = "0"
	}

	collections := []Collection{}
	// Offset-based pagination can re-serve a collection on a later page when collections are
	// created or deleted concurrently; deduplicate by ID to keep the aggregate exact.
	seen := make(map[string]struct{})
	for {
		resp, err := c.listCollectionsPage(ctx, pageParams, headers)
		if err != nil {
			return CollectionsResponse{Items: []Collection{}}, wrapClientError(err, "ListCollections")
		}
		if !fetchAllPages {
			return *resp, nil
		}

		pageItemCount := len(resp.Items)
		for _, collection := range resp.Items {
			if _, duplicate := seen[collection.Resource.ID]; duplicate {
				continue
			}
			seen[collection.Resource.ID] = struct{}{}
			collections = append(collections, collection)
		}
		resp.Items = collections
		// The upstream may clamp the requested page size; its echoed limit is the effective
		// page size for the short-page stop and the offset advance below.
		pageSize := resp.Limit
		if pageSize <= 0 {
			pageSize = pageItemCount
		}
		// The collections response has no next-page link, so the loop stops on an empty or
		// short page, or once the aggregate covers the upstream total count.
		if pageSize <= 0 || pageItemCount == 0 || pageItemCount < pageSize ||
			(resp.TotalCount > 0 && len(collections) >= resp.TotalCount) {
			// An effective page size that does not divide the cap can complete the
			// aggregate past collectionsMaxItems before the loop-level cap check
			// below runs, so enforce the cap here too.
			if len(collections) > collectionsMaxItems {
				slog.Warn("collections list truncated",
					"max_items", collectionsMaxItems,
					"total_count", resp.TotalCount,
				)
				resp.Items = collections[:collectionsMaxItems]
				resp.Truncated = true
			}
			// limit describes the aggregate returned, not the last upstream page.
			resp.Limit = len(resp.Items)
			return *resp, nil
		}

		if len(collections) >= collectionsMaxItems {
			slog.Warn("collections list truncated",
				"max_items", collectionsMaxItems,
				"total_count", resp.TotalCount,
			)
			resp.Items = collections[:collectionsMaxItems]
			resp.Truncated = true
			resp.Limit = len(resp.Items)
			return *resp, nil
		}
		offset, err := strconv.Atoi(pageParams.Offset)
		if err != nil {
			return CollectionsResponse{Items: []Collection{}}, fmt.Errorf("invalid collections offset %q: %w", pageParams.Offset, err)
		}
		nextOffset := offset + pageSize
		// In a well-behaved flow the item cap above returns before the offset reaches the cap;
		// paging past it means the upstream is re-serving duplicates or short pages, so stop
		// and flag the result truncated.
		if nextOffset >= collectionsMaxItems {
			slog.Warn("collections page budget exhausted",
				"max_items", collectionsMaxItems,
				"next_offset", nextOffset,
				"total_count", resp.TotalCount,
			)
			resp.Truncated = true
			resp.Limit = len(resp.Items)
			return *resp, nil
		}
		pageParams.Offset = strconv.Itoa(nextOffset)
	}
}

func (c *EvalHubClient) listCollectionsPage(
	ctx context.Context,
	params ListCollectionsParams,
	headers map[string]string,
) (*CollectionsResponse, error) {
	query := url.Values{}
	if params.Limit != "" {
		query.Set("limit", params.Limit)
	}
	if params.Offset != "" {
		query.Set("offset", params.Offset)
	}
	if params.Name != "" {
		query.Set("name", params.Name)
	}
	if params.Category != "" {
		query.Set("category", params.Category)
	}
	if params.Tags != "" {
		query.Set("tags", params.Tags)
	}
	if params.Scope != "" {
		query.Set("scope", params.Scope)
	}
	if params.SortBy != "" {
		query.Set("sort_by", params.SortBy)
	}
	if params.Domains != "" {
		query.Set("domains", params.Domains)
	}
	if params.Industries != "" {
		query.Set("industries", params.Industries)
	}
	if params.EvaluationTargets != "" {
		query.Set("evaluation_targets", params.EvaluationTargets)
	}

	path := "/evaluations/collections"
	if len(query) > 0 {
		path = path + "?" + query.Encode()
	}

	resp, err := get[CollectionsResponse](c, ctx, path, headers)
	if err != nil {
		return nil, err
	}
	if resp.Items == nil {
		resp.Items = []Collection{}
	}
	return resp, nil
}

// CreateCollection creates a tenant-scoped collection in EvalHub.
// The namespace is sent as the X-Tenant header rather than a query parameter.
func (c *EvalHubClient) CreateCollection(ctx context.Context, namespace string, req CreateCollectionRequest) (*Collection, error) {
	path := "/evaluations/collections"

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := post[Collection](c, ctx, path, req, headers)
	if err != nil {
		return nil, wrapClientError(err, "CreateCollection")
	}
	return resp, nil
}

// CreateCollectionGeneration starts a tenant-scoped dry-run collection generation.
// The namespace is sent as X-Tenant rather than as an upstream query parameter.
func (c *EvalHubClient) CreateCollectionGeneration(ctx context.Context, namespace string, req CreateCollectionGenerationRequest) (*CollectionGenerationResource, error) {
	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := post[CollectionGenerationResource](c, ctx, "/evaluations/collections/generation", req, headers)
	if err != nil {
		return nil, wrapClientError(err, "CreateCollectionGeneration")
	}
	return resp, nil
}

// GetCollectionGeneration retrieves a tenant-scoped collection generation resource by ID.
func (c *EvalHubClient) GetCollectionGeneration(ctx context.Context, id string, namespace string) (*CollectionGenerationResource, error) {
	path := fmt.Sprintf("/evaluations/collections/generation/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := get[CollectionGenerationResource](c, ctx, path, headers)
	if err != nil {
		return nil, wrapClientError(err, "GetCollectionGeneration")
	}
	return resp, nil
}

// DeleteCollectionGeneration cancels an active tenant-scoped generation and removes its retained resource.
func (c *EvalHubClient) DeleteCollectionGeneration(ctx context.Context, id string, namespace string) error {
	path := fmt.Sprintf("/evaluations/collections/generation/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return err
	}

	if err := doRequest(c, ctx, http.MethodDelete, path, headers); err != nil {
		return wrapClientError(err, "DeleteCollectionGeneration")
	}
	return nil
}

// GetCollection retrieves a single benchmark collection by ID, returning both
// the decoded collection and the raw upstream JSON. The raw JSON preserves
// nullable and unknown fields so JSON Patch operations replay faithfully.
// The namespace is sent as the X-Tenant header to scope the request to the caller's tenant.
func (c *EvalHubClient) GetCollection(ctx context.Context, id string, namespace string) (*Collection, json.RawMessage, error) {
	path := fmt.Sprintf("/evaluations/collections/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, nil, err
	}

	resp, raw, err := getWithRaw[Collection](c, ctx, path, headers)
	if err != nil {
		return nil, nil, wrapClientError(err, "GetCollection")
	}
	return resp, raw, nil
}

// PatchCollection partially updates a tenant-owned collection using JSON Patch
// operations. The namespace is sent as the X-Tenant header to scope the
// request to the caller's tenant.
func (c *EvalHubClient) PatchCollection(ctx context.Context, id string, namespace string, operations []CollectionPatchOperation) (*Collection, error) {
	path := fmt.Sprintf("/evaluations/collections/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := patch[Collection](c, ctx, path, operations, headers)
	if err != nil {
		return nil, wrapClientError(err, "PatchCollection")
	}
	return resp, nil
}

// CloneCollection creates a tenant-scoped copy of an existing collection.
// The namespace is sent as the X-Tenant header. The request body optionally overrides
// name, description, category, tags, domains, tasks, modalities, industries,
// evaluation targets, custom metadata, benchmarks, and pass criteria.
func (c *EvalHubClient) CloneCollection(ctx context.Context, id string, namespace string, req CloneCollectionRequest) (*Collection, error) {
	path := fmt.Sprintf("/evaluations/collections/%s/clones", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return nil, err
	}

	resp, err := post[Collection](c, ctx, path, req, headers)
	if err != nil {
		return nil, wrapClientError(err, "CloneCollection")
	}
	return resp, nil
}

// DeleteCollection permanently removes a benchmark collection from EvalHub.
// The namespace is sent as the X-Tenant header to scope the request to the caller's tenant.
func (c *EvalHubClient) DeleteCollection(ctx context.Context, id string, namespace string) error {
	path := fmt.Sprintf("/evaluations/collections/%s", url.PathEscape(id))

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return err
	}

	if err := doRequest(c, ctx, http.MethodDelete, path, headers); err != nil {
		return wrapClientError(err, "DeleteCollection")
	}
	return nil
}

// ListProviders retrieves all evaluation providers with their benchmark catalogues from EvalHub.
// limit controls page size (1-100); offset controls pagination start index.
// Passing 0 for both uses the upstream defaults (limit=50, offset=0).
// The namespace is sent as the X-Tenant header.
func (c *EvalHubClient) ListProviders(ctx context.Context, namespace string, limit, offset int) (ProvidersResponse, error) {
	path := "/evaluations/providers"
	if limit > 0 || offset > 0 {
		path = fmt.Sprintf("%s?limit=%d&offset=%d", path, limit, offset)
	}
	headers, err := tenantHeaders(namespace)
	if err != nil {
		return ProvidersResponse{}, err
	}
	resp, err := get[ProvidersResponse](c, ctx, path, headers)
	if err != nil {
		return ProvidersResponse{}, wrapClientError(err, "ListProviders")
	}
	return *resp, nil
}

// GetEvaluationJobLogs retrieves execution logs for an evaluation job as plain text.
// The namespace is sent as the X-Tenant header.
func (c *EvalHubClient) GetEvaluationJobLogs(ctx context.Context, id string, namespace string, params GetJobLogsParams) (EvaluationJobLogsResponse, error) {
	path := fmt.Sprintf("/evaluations/jobs/%s/logs", url.PathEscape(id))
	path = appendLogParams(path, params)

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return EvaluationJobLogsResponse{}, err
	}

	resp, err := getRaw(c, ctx, path, headers)
	if err != nil {
		return EvaluationJobLogsResponse{}, wrapClientError(err, "GetEvaluationJobLogs")
	}
	return resp, nil
}

// GetEvaluationJobBenchmarkLogs retrieves execution logs for a specific benchmark as plain text.
// The namespace is sent as the X-Tenant header.
func (c *EvalHubClient) GetEvaluationJobBenchmarkLogs(ctx context.Context, id string, benchmarkIndex int, namespace string, params GetJobLogsParams) (EvaluationJobLogsResponse, error) {
	path := fmt.Sprintf("/evaluations/jobs/%s/benchmarks/%d/logs", url.PathEscape(id), benchmarkIndex)
	path = appendLogParams(path, params)

	headers, err := tenantHeaders(namespace)
	if err != nil {
		return EvaluationJobLogsResponse{}, err
	}

	resp, err := getRaw(c, ctx, path, headers)
	if err != nil {
		return EvaluationJobLogsResponse{}, wrapClientError(err, "GetEvaluationJobBenchmarkLogs")
	}
	return resp, nil
}

func appendLogParams(path string, params GetJobLogsParams) string {
	qp := url.Values{}
	if params.TailLines != "" {
		qp.Set("tail_lines", params.TailLines)
	}
	if params.Timestamps != "" {
		qp.Set("timestamps", params.Timestamps)
	}
	if params.SinceSeconds != "" {
		qp.Set("since_seconds", params.SinceSeconds)
	}
	if encoded := qp.Encode(); encoded != "" {
		return fmt.Sprintf("%s?%s", path, encoded)
	}
	return path
}

// tenantHeaders builds the X-Tenant header map required for tenant-scoped upstream
// calls. It returns an error when namespace is empty so that callers fail closed
// instead of silently promoting a scoped BFF request into an unscoped service-
// credential call (CWE-284).
func tenantHeaders(namespace string) (map[string]string, error) {
	if namespace == "" {
		return nil, NewInvalidRequestError("namespace is required for tenant-scoped requests")
	}
	return map[string]string{"X-Tenant": namespace}, nil
}

// get performs a typed GET request against the EvalHub API, using the same
// HTTP client and TLS configuration that the openai.Client was initialised with.
// extraHeaders is an optional map of additional HTTP headers to include in the request.
const (
	maxGetResponseSize    = 50 * 1024 * 1024 // 50 MiB — accommodates paginated list responses
	maxPostResponseSize   = 10 * 1024 * 1024 // 10 MiB — accommodates one submitted evaluation job
	maxDeleteResponseSize = 1 * 1024 * 1024  // 1 MiB — DELETE responses should be empty or a small error payload
	// TODO: Remove this temporary BFF response-size guard when log responses
	// stream directly to clients after the backend team exposes a normal
	// X-Log-Truncated response header.
	maxLogResponseSize = 64 * 1024 * 1024 // 64 MiB — includes headroom over the upstream limit
)

func readResponseBody(body io.Reader, maxSize int) ([]byte, error) {
	responseBody, err := io.ReadAll(io.LimitReader(body, int64(maxSize)+1))
	if err != nil {
		return nil, err
	}
	if len(responseBody) > maxSize {
		return nil, fmt.Errorf("response body exceeds maximum allowed size of %d bytes", maxSize)
	}
	return responseBody, nil
}

// decodeJSON decodes with UseNumber so numbers inside pass-through `any`
// fields (metrics, artifacts, custom) keep their exact JSON literal rather
// than losing precision to float64 when re-serialized to the frontend.
func decodeJSON[T any](body []byte) (*T, error) {
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.UseNumber()
	var result T
	if err := decoder.Decode(&result); err != nil {
		return nil, err
	}
	// A single Decode accepts the first JSON value and ignores trailing
	// content; require a clean EOF so malformed bodies fail like Unmarshal.
	var trailing any
	if err := decoder.Decode(&trailing); !errors.Is(err, io.EOF) {
		if err == nil {
			err = errors.New("unexpected trailing data after JSON value")
		}
		return nil, err
	}
	return &result, nil
}

func get[T any](c *EvalHubClient, ctx context.Context, path string, extraHeaders map[string]string) (*T, error) {
	result, _, err := getWithRaw[T](c, ctx, path, extraHeaders)
	return result, err
}

// getWithRaw performs a typed GET request and also returns the raw response
// body, so callers can replay patches against the upstream JSON instead of a
// lossy re-marshal of the decoded struct.
func getWithRaw[T any](c *EvalHubClient, ctx context.Context, path string, extraHeaders map[string]string) (*T, json.RawMessage, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return nil, nil, err
	}
	req.Header.Set("Accept", "application/json")
	if c.authToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.authToken)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, nil, err
	}
	defer resp.Body.Close()

	body, err := readResponseBody(resp.Body, maxGetResponseSize)
	if err != nil {
		return nil, nil, err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, nil, &httpError{
			StatusCode: resp.StatusCode,
			Body:       string(body),
		}
	}

	result, err := decodeJSON[T](body)
	if err != nil {
		return nil, nil, err
	}
	return result, json.RawMessage(body), nil
}

// post performs a typed POST request against the EvalHub API.
// extraHeaders is an optional map of additional HTTP headers to include in the request.
func post[T any](c *EvalHubClient, ctx context.Context, path string, body any, extraHeaders map[string]string) (*T, error) {
	jsonBody, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+path, bytes.NewReader(jsonBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if c.authToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.authToken)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	respBody, err := readResponseBody(resp.Body, maxPostResponseSize)
	if err != nil {
		return nil, err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &httpError{
			StatusCode: resp.StatusCode,
			Body:       string(respBody),
		}
	}

	return decodeJSON[T](respBody)
}

// patch performs a typed PATCH request against the EvalHub API.
// extraHeaders is an optional map of additional HTTP headers to include in the request.
func patch[T any](c *EvalHubClient, ctx context.Context, path string, body any, extraHeaders map[string]string) (*T, error) {
	jsonBody, err := json.Marshal(body)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPatch, c.baseURL+path, bytes.NewReader(jsonBody))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	if c.authToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.authToken)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()

	respBody, err := readResponseBody(resp.Body, maxPostResponseSize)
	if err != nil {
		return nil, err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, &httpError{
			StatusCode: resp.StatusCode,
			Body:       string(respBody),
		}
	}

	return decodeJSON[T](respBody)
}

// doRequest performs an HTTP request that does not return a typed body (e.g. DELETE).
// extraHeaders is an optional map of additional HTTP headers to include in the request.
func doRequest(c *EvalHubClient, ctx context.Context, method, path string, extraHeaders map[string]string) error {
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	if c.authToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.authToken)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := readResponseBody(resp.Body, maxDeleteResponseSize)
	if err != nil {
		return err
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return &httpError{
			StatusCode: resp.StatusCode,
			Body:       string(body),
		}
	}
	return nil
}

// getRaw performs a GET request that returns the response body as a plain string
// (no JSON unmarshalling). Used for endpoints that return text/plain content.
func getRaw(c *EvalHubClient, ctx context.Context, path string, extraHeaders map[string]string) (EvaluationJobLogsResponse, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+path, nil)
	if err != nil {
		return EvaluationJobLogsResponse{}, err
	}
	req.Header.Set("Accept", "text/plain")
	if c.authToken != "" {
		req.Header.Set("Authorization", "Bearer "+c.authToken)
	}
	for k, v := range extraHeaders {
		req.Header.Set(k, v)
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return EvaluationJobLogsResponse{}, err
	}
	defer resp.Body.Close()

	body, err := readResponseBody(resp.Body, maxLogResponseSize)
	if err != nil {
		return EvaluationJobLogsResponse{}, err
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return EvaluationJobLogsResponse{}, &httpError{
			StatusCode: resp.StatusCode,
			Body:       string(body),
		}
	}

	return EvaluationJobLogsResponse{
		Logs:      string(body),
		Truncated: isLogTruncated(logTruncatedValue(resp)),
	}, nil
}

func isLogTruncated(value string) bool {
	return strings.EqualFold(strings.TrimSpace(value), "true")
}

func logTruncatedValue(resp *http.Response) string {
	if value := resp.Trailer.Get("X-Log-Truncated"); value != "" {
		return value
	}
	return resp.Header.Get("X-Log-Truncated")
}
