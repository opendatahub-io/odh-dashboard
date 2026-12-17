package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/opendatahub-io/autorag-library/bff/internal/constants"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	pipelines "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/pipelines"
)

// ManagedPipelinesNotFoundMessage is returned when required managed pipelines are missing.
//
// NOTE: The frontend matches this message via regex in
// packages/autorag/frontend/src/app/utilities/pipelineServerEmptyState.ts — update both if changing.
const ManagedPipelinesNotFoundMessage = "required managed pipelines not found in namespace - enable AutoML and AutoRAG pipelines on the pipeline server"

// PipelineRunDiscoveryIncompleteMessage distinguishes an existing core run whose managed
// pipeline ownership cannot currently be verified from a run absent in the core service.
const PipelineRunDiscoveryIncompleteMessage = "pipeline run ownership could not be verified because managed pipeline discovery is incomplete"

var (
	ErrPipelineRunNotFound            = errors.New("pipeline run not found")
	ErrPipelineRunDiscoveryIncomplete = errors.New(PipelineRunDiscoveryIncompleteMessage)
	ErrValidation                     = errors.New("validation error")
	ErrManagedPipelinesNotFound       = errors.New(ManagedPipelinesNotFoundMessage)
	ErrIndexingPipelineUnavailable    = errors.New("indexing pipeline input schema unavailable")
)

type ValidationError struct {
	Message string
}

func (e *ValidationError) Error() string {
	return e.Message
}

func (e *ValidationError) Unwrap() error {
	return ErrValidation
}

func NewValidationError(message string) error {
	return &ValidationError{Message: message}
}

// PipelinesRepository handles all pipeline and pipeline-run operations,
// delegating generic work to autox-core's PipelinesService and keeping
// autorag-specific logic (validation, ownership, definitions) local.
type PipelinesRepository struct {
	core           pipelines.Service
	config         PipelinesRepositoryConfig
	logger         *slog.Logger
	maasConnection MaaSConnectionService
}

type PipelinesRepositoryConfig struct {
	AutoRAGPipelineName    string
	IndexingPipelineName   string
	DefaultPipelineVersion string
	MaaSConnection         MaaSConnectionService
}

func NewPipelinesRepository(logger *slog.Logger, core pipelines.Service, cfg PipelinesRepositoryConfig) *PipelinesRepository {
	return &PipelinesRepository{core: core, config: cfg, logger: logger, maasConnection: cfg.MaaSConnection}
}

// --- Managed Pipelines ---

func (r *PipelinesRepository) EnableManagedPipelines(ctx context.Context, namespace string) (*pipelines.EnableManagedPipelinesResult, error) {
	return r.core.EnableManagedPipelines(ctx, namespace)
}

// --- Pipeline Server Status ---

func (r *PipelinesRepository) GetPipelineServerStatus(ctx context.Context, namespace string) (*pipelines.DSPAStatus, error) {
	return r.core.GetDSPAStatus(ctx, namespace)
}

// ListManagedPipelines returns discovered managed pipelines. Soft-missing pipelines are omitted.
func (r *PipelinesRepository) ListManagedPipelines(ctx context.Context, namespace string) (*models.ManagedPipelinesData, error) {
	discovered, err := r.DiscoverNamedPipelines(ctx, namespace)
	if err != nil {
		return nil, err
	}

	pipelinesList := make([]models.ManagedPipeline, 0, len(discovered))
	indexingSchemaAvailable := true
	if indexingPipeline := discovered[constants.PipelineTypeIndexing]; indexingPipeline != nil {
		_, indexingSchemaAvailable = r.getIndexingPipelineInputParameters(ctx, namespace, indexingPipeline)
	}
	for pipelineType, dp := range discovered {
		if dp == nil {
			continue
		}
		if pipelineType == constants.PipelineTypeIndexing && !indexingSchemaAvailable {
			continue
		}
		pipelinesList = append(pipelinesList, models.ManagedPipeline{
			PipelineType:      pipelineType,
			PipelineID:        dp.PipelineID,
			PipelineVersionID: dp.PipelineVersionID,
			DisplayName:       dp.PipelineName,
		})
	}
	// Stable order: Go map iteration is randomised.
	sort.Slice(pipelinesList, func(i, j int) bool {
		return pipelinesList[i].PipelineType < pipelinesList[j].PipelineType
	})

	return &models.ManagedPipelinesData{Pipelines: pipelinesList}, nil
}

// --- Pipeline Discovery ---

func (r *PipelinesRepository) DiscoverNamedPipelines(ctx context.Context, namespace string) (map[string]*pipelines.DiscoveredPipeline, error) {
	definitions := map[string]string{
		constants.PipelineTypeAutoRAG:  r.config.AutoRAGPipelineName,
		constants.PipelineTypeIndexing: r.config.IndexingPipelineName,
	}
	return r.core.DiscoverNamedPipelines(ctx, namespace, r.config.DefaultPipelineVersion, definitions)
}

// getIndexingPipelineInputParameters loads the declared input names for the discovered
// indexing version. The shared pipeline service caches successful lookups by version; schema
// failures are intentionally treated as an unavailable indexing pipeline so callers never fall
// back to forwarding an unvalidated parameter map.
func (r *PipelinesRepository) getIndexingPipelineInputParameters(
	ctx context.Context,
	namespace string,
	discovered *pipelines.DiscoveredPipeline,
) ([]string, bool) {
	if discovered == nil {
		return nil, false
	}

	parameters, err := r.core.GetPipelineInputParameters(
		ctx,
		namespace,
		discovered.PipelineID,
		discovered.PipelineVersionID,
	)
	if err != nil {
		r.logger.Warn(
			"indexing pipeline unavailable because its input schema could not be loaded",
			"pipeline_id", discovered.PipelineID,
			"pipeline_version_id", discovered.PipelineVersionID,
		)
		return nil, false
	}

	return parameters, true
}

// --- Pipeline Runs: List ---

func (r *PipelinesRepository) GetCombinedRuns(ctx context.Context, namespace string, pageSize int32, page int64) (*models.PipelineRunsData, error) {
	if page < 1 {
		page = 1
	}

	discovered, err := r.DiscoverNamedPipelines(ctx, namespace)
	if err != nil {
		return nil, err
	}

	dp := discovered[constants.PipelineTypeAutoRAG]
	if dp == nil {
		return nil, ErrManagedPipelinesNotFound
	}

	runs, err := r.core.GetAllPipelineRuns(ctx, namespace, dp.PipelineID)
	if err != nil {
		return nil, fmt.Errorf("failed to get pipeline runs: %w", err)
	}

	paged := pipelines.SortAndPaginateRuns(runs, page, pageSize)

	taggedRuns := make([]models.PipelineRun, 0, len(paged.Runs))
	for _, run := range paged.Runs {
		taggedRuns = append(taggedRuns, toManagedRun(&run, constants.PipelineTypeAutoRAG))
	}

	var nextToken string
	if page*int64(pageSize) < int64(paged.TotalSize) {
		nextToken = strconv.FormatInt(page+1, 10)
	}

	return &models.PipelineRunsData{
		Runs:          taggedRuns,
		TotalSize:     paged.TotalSize,
		NextPageToken: nextToken,
	}, nil
}

// --- Pipeline Runs: Single + Ownership ---

// GetManagedRun retrieves a pipeline run and validates that it belongs to a discovered
// managed pipeline (AutoRAG or indexing) in the namespace. This ownership check is a
// security boundary — it prevents users from accessing runs from other pipelines that
// may exist in the same namespace.
func (r *PipelinesRepository) GetManagedRun(ctx context.Context, namespace, runID string) (*models.PipelineRun, error) {
	coreRun, err := r.core.GetPipelineRunWithSpec(ctx, namespace, runID)
	if err != nil {
		if errors.Is(err, pipelines.ErrPipelineRunNotFound) {
			return nil, ErrPipelineRunNotFound
		}
		return nil, err
	}

	discovered, err := r.DiscoverNamedPipelines(ctx, namespace)
	if err != nil {
		return nil, err
	}

	if !r.isManaged(*coreRun, discovered) {
		if r.managedPipelineDiscoveryIncomplete(discovered) {
			return nil, ErrPipelineRunDiscoveryIncomplete
		}
		return nil, ErrPipelineRunNotFound
	}

	run := toManagedRun(coreRun, pipelineTypeForRun(*coreRun, discovered))
	return &run, nil
}

// --- Pipeline Runs: Create ---

// CreateRun validates the request and creates a pipeline run.
func (r *PipelinesRepository) CreateRun(ctx context.Context, namespace string, req models.CreateAutoRAGRunRequest) (*models.PipelineRun, error) {
	req.MaaSSecretName = strings.TrimSpace(req.MaaSSecretName)
	req.MaaSSubscription = strings.TrimSpace(req.MaaSSubscription)
	if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
		return nil, err
	}
	if req.MaaSSecretName != "" && r.maasConnection != nil {
		if err := r.maasConnection.ValidateManualSecret(ctx, namespace, req.MaaSSecretName); err != nil {
			return nil, fmt.Errorf("failed to validate MaaS connection: %w", err)
		}
	}

	discovered, err := r.DiscoverNamedPipelines(ctx, namespace)
	if err != nil {
		return nil, fmt.Errorf("failed to discover pipelines: %w", err)
	}
	dp := discovered[constants.PipelineTypeAutoRAG]
	if dp == nil {
		return nil, ErrManagedPipelinesNotFound
	}

	var rotation *SubscriptionSecretRotation
	if strings.TrimSpace(req.MaaSSubscription) != "" {
		if r.maasConnection == nil {
			return nil, ErrMaaSSubscriptionUnavailable
		}
		rotation, err = r.maasConnection.PrepareSubscriptionSecret(ctx, namespace, req.MaaSSubscription)
		if err != nil {
			return nil, fmt.Errorf("failed to prepare MaaS subscription access: %w", err)
		}
		// The subscription is a control-plane source selector. The pipeline
		// receives only the generated Secret name, preserving the existing
		// runtime contract and keeping subscription identifiers out of KFP
		// parameters.
		req.MaaSSecretName = rotation.SecretName
	}

	input := BuildPipelineRunInput(req, dp.PipelineID, dp.PipelineVersionID)

	coreRun, err := r.core.CreatePipelineRun(ctx, namespace, input)
	if err != nil {
		return nil, fmt.Errorf("failed to create pipeline run: %w", err)
	}

	run := toManagedRun(coreRun, constants.PipelineTypeAutoRAG)
	return &run, nil
}

// CreateIndexingRun validates the request and creates a documents-indexing-pipeline run.
func (r *PipelinesRepository) CreateIndexingRun(ctx context.Context, namespace string, req models.CreateIndexingPipelineRunRequest) (*models.PipelineRun, error) {
	if err := ValidateCreateIndexingPipelineRunRequest(req); err != nil {
		return nil, err
	}

	discovered, err := r.DiscoverNamedPipelines(ctx, namespace)
	if err != nil {
		return nil, fmt.Errorf("failed to discover pipelines: %w", err)
	}
	dp := discovered[constants.PipelineTypeIndexing]
	if dp == nil {
		return nil, ErrManagedPipelinesNotFound
	}

	parameterNames, ok := r.getIndexingPipelineInputParameters(ctx, namespace, dp)
	if !ok {
		return nil, ErrIndexingPipelineUnavailable
	}

	allowedParameters := make(map[string]struct{}, len(parameterNames))
	for _, name := range parameterNames {
		allowedParameters[name] = struct{}{}
	}

	filteredParameters := make(map[string]any, len(req.Parameters))
	var droppedNames []string
	for name, value := range req.Parameters {
		// Null graph-extraction entries are treated as absent by validation;
		// skipping them here keeps a null value under either name from
		// overwriting the other name's forwarded configuration — both names
		// write to the same canonical destination key.
		if value == nil && (name == graphExtractionConfigParam || name == graphExtractionSettingName) {
			continue
		}
		if _, allowed := allowedParameters[name]; allowed {
			filteredParameters[name] = value
			continue
		}
		// The persisted pattern setting name (graph_extraction) passes
		// validation but is not a declared pipeline input; forward it under
		// the canonical input name when the pipeline declares only that.
		if name == graphExtractionSettingName {
			if _, allowed := allowedParameters[graphExtractionConfigParam]; allowed {
				filteredParameters[graphExtractionConfigParam] = value
				continue
			}
		}
		droppedNames = append(droppedNames, name)
	}
	if rawSecretName, found := filteredParameters["maas_secret_name"]; found {
		secretName, ok := rawSecretName.(string)
		if !ok || strings.TrimSpace(secretName) == "" {
			return nil, NewValidationError("maas_secret_name must be a non-empty string")
		}
		secretName = strings.TrimSpace(secretName)
		filteredParameters["maas_secret_name"] = secretName
		// Indexing runs reuse the effective MaaS Secret from the AutoRAG
		// pattern. Generated subscription Secrets must cross the same
		// principal, canonical-name, subscription-access, and runway guard
		// used at the retry boundary; ordinary manual Secret names remain
		// unchanged by that guard.
		if r.maasConnection != nil {
			if err := r.maasConnection.PrepareSecretForRetry(ctx, namespace, secretName); err != nil {
				return nil, fmt.Errorf("failed to prepare MaaS subscription access for indexing: %w", err)
			}
		}
	}

	if len(filteredParameters) == 0 {
		return nil, NewValidationError("no supported indexing pipeline parameters were provided")
	}

	logAttrs := []any{
		"pipeline_id", dp.PipelineID,
		"pipeline_version_id", dp.PipelineVersionID,
		"provided_count", len(req.Parameters),
		"accepted_count", len(filteredParameters),
	}
	if len(droppedNames) > 0 {
		// Parameter names only — values may hold secret references. A client
		// can send many long unsupported names alongside one accepted
		// parameter, so bound the entry: the full count is logged separately
		// and only a fixed number of truncated names are listed.
		sort.Strings(droppedNames)
		listed := droppedNames
		if len(listed) > maxLoggedDroppedNames {
			listed = listed[:maxLoggedDroppedNames]
		}
		truncated := make([]string, len(listed))
		for i, name := range listed {
			if runes := []rune(name); len(runes) > maxLoggedDroppedNameLength {
				truncated[i] = string(runes[:maxLoggedDroppedNameLength])
			} else {
				truncated[i] = name
			}
		}
		logAttrs = append(logAttrs,
			"dropped_count", len(droppedNames),
			"dropped_names", strings.Join(truncated, ", "),
		)
	}
	r.logger.Info("filtered indexing pipeline parameters", logAttrs...)
	req.Parameters = filteredParameters

	input := BuildIndexingPipelineRunInput(req, dp.PipelineID, dp.PipelineVersionID)

	coreRun, err := r.core.CreatePipelineRun(ctx, namespace, input)
	if err != nil {
		return nil, fmt.Errorf("failed to create indexing pipeline run: %w", err)
	}

	run := toManagedRun(coreRun, constants.PipelineTypeIndexing)
	return &run, nil
}

// --- Pipeline Runs: Mutations ---
// State validation is handled by autox-core.
// Ownership validation (run belongs to a discovered AutoRAG pipeline) is autorag-specific.

func (r *PipelinesRepository) TerminateRun(ctx context.Context, namespace, runID string) error {
	if _, err := r.GetManagedRun(ctx, namespace, runID); err != nil {
		return err
	}
	return r.core.TerminateRun(ctx, namespace, runID)
}

func (r *PipelinesRepository) RetryRun(ctx context.Context, namespace, runID string) error {
	run, err := r.GetManagedRun(ctx, namespace, runID)
	if err != nil {
		return err
	}
	if r.maasConnection != nil {
		if secretName := maaSSecretNameForRetry(run); secretName != "" {
			if err := r.maasConnection.PrepareSecretForRetry(ctx, namespace, secretName); err != nil {
				return fmt.Errorf("failed to prepare MaaS subscription access for retry: %w", err)
			}
		}
	}
	return r.core.RetryRun(ctx, namespace, runID)
}

func (r *PipelinesRepository) DeleteRun(ctx context.Context, namespace, runID string) error {
	if _, err := r.GetManagedRun(ctx, namespace, runID); err != nil {
		return err
	}
	return r.core.DeleteRun(ctx, namespace, runID)
}

// --- Helpers ---

func maaSSecretNameForRetry(run *models.PipelineRun) string {
	if run == nil || run.RuntimeConfig == nil {
		return ""
	}
	secretName, ok := run.RuntimeConfig.Parameters["maas_secret_name"].(string)
	if !ok {
		return ""
	}
	return strings.TrimSpace(secretName)
}

func (r *PipelinesRepository) isManaged(run pipelines.PipelineRun, discovered map[string]*pipelines.DiscoveredPipeline) bool {
	if run.PipelineVersionReference == nil {
		return false
	}
	for _, dp := range discovered {
		if run.PipelineVersionReference.PipelineID == dp.PipelineID {
			return true
		}
	}
	return false
}

// managedPipelineDiscoveryIncomplete reports whether a configured managed pipeline could not
// be resolved. A run whose pipeline is not managed is still returned as not found when discovery
// completed, preserving the ownership boundary; only incomplete discovery gets a distinct error.
func (r *PipelinesRepository) managedPipelineDiscoveryIncomplete(
	discovered map[string]*pipelines.DiscoveredPipeline,
) bool {
	definitions := map[string]string{
		constants.PipelineTypeAutoRAG:  r.config.AutoRAGPipelineName,
		constants.PipelineTypeIndexing: r.config.IndexingPipelineName,
	}
	for pipelineType, name := range definitions {
		if name != "" && discovered[pipelineType] == nil {
			return true
		}
	}
	return false
}

// toManagedRun converts the autox-core canonical run into the BFF's public contract.
// PipelineVersionReference, RuntimeConfig, RuntimeStatus, ErrorInfo, RunDetails,
// TaskDetail, and ChildTask are shared type aliases (see models/pipelines.go), so
// those fields carry over directly with no field-by-field copying.
func toManagedRun(run *pipelines.PipelineRun, pipelineType string) models.PipelineRun {
	return models.PipelineRun{
		RunID:                    run.RunID,
		DisplayName:              run.DisplayName,
		Description:              run.Description,
		ExperimentID:             run.ExperimentID,
		PipelineVersionReference: run.PipelineVersionReference,
		RuntimeConfig:            run.RuntimeConfig,
		State:                    string(run.State),
		StorageState:             run.StorageState,
		ServiceAccount:           run.ServiceAccount,
		CreatedAt:                run.CreatedAt,
		ScheduledAt:              run.ScheduledAt,
		FinishedAt:               run.FinishedAt,
		PipelineSpec:             run.PipelineSpec,
		StateHistory:             run.StateHistory,
		Error:                    run.Error,
		RunDetails:               run.RunDetails,
		PipelineType:             pipelineType,
	}
}

func pipelineTypeForRun(run pipelines.PipelineRun, discovered map[string]*pipelines.DiscoveredPipeline) string {
	if run.PipelineVersionReference == nil {
		return ""
	}
	for pipelineType, dp := range discovered {
		if dp != nil && run.PipelineVersionReference.PipelineID == dp.PipelineID {
			return pipelineType
		}
	}
	return ""
}

// --- Validation (autorag-specific) ---

func ValidateCreateAutoRAGRunRequest(req models.CreateAutoRAGRunRequest) error {
	var missing []string
	if req.DisplayName == "" {
		missing = append(missing, "display_name")
	}
	if req.TestDataSecretName == "" {
		missing = append(missing, "test_data_secret_name")
	}
	if req.TestDataBucketName == "" {
		missing = append(missing, "test_data_bucket_name")
	}
	if req.TestDataKey == "" {
		missing = append(missing, "test_data_key")
	}
	if req.InputDataSecretName == "" {
		missing = append(missing, "input_data_secret_name")
	}
	if req.InputDataBucketName == "" {
		missing = append(missing, "input_data_bucket_name")
	}
	if len(req.InputDataKeys) == 0 {
		missing = append(missing, "input_data_keys")
	}
	hasMaaSSecret := strings.TrimSpace(req.MaaSSecretName) != ""
	hasMaaSSubscription := strings.TrimSpace(req.MaaSSubscription) != ""
	if req.HasBothMaaSSelectors() {
		return NewValidationError("provide exactly one of maas_secret_name or maas_subscription")
	}
	if !hasMaaSSecret && !hasMaaSSubscription {
		missing = append(missing, "maas_secret_name or maas_subscription")
	}
	if hasMaaSSecret && hasMaaSSubscription {
		return NewValidationError("provide exactly one of maas_secret_name or maas_subscription")
	}
	if req.DBSecretName == "" {
		missing = append(missing, "db_secret_name")
	}
	if len(req.EmbeddingsModels) == 0 {
		missing = append(missing, "embedding_models")
	}
	if len(req.GenerationModels) == 0 {
		missing = append(missing, "generation_models")
	}
	if len(req.InputDataKeys) > 10 {
		return NewValidationError("input_data_keys must contain at most 10 keys")
	}
	for i, key := range req.InputDataKeys {
		if strings.TrimSpace(key) == "" {
			return NewValidationError(fmt.Sprintf("input_data_keys[%d] must not be blank", i))
		}
	}
	for i, model := range req.EmbeddingsModels {
		if strings.TrimSpace(model) == "" {
			return NewValidationError(fmt.Sprintf("embedding_models[%d] must not be blank", i))
		}
	}
	for i, model := range req.GenerationModels {
		if strings.TrimSpace(model) == "" {
			return NewValidationError(fmt.Sprintf("generation_models[%d] must not be blank", i))
		}
	}
	if len(missing) > 0 {
		return NewValidationError(fmt.Sprintf("missing required fields: %s", strings.Join(missing, ", ")))
	}

	generationModelIDs := make(map[string]struct{}, len(req.GenerationModels))
	for _, model := range req.GenerationModels {
		generationModelIDs[model] = struct{}{}
	}
	for _, model := range req.EmbeddingsModels {
		if _, exists := generationModelIDs[model]; exists {
			return NewValidationError(fmt.Sprintf("model %q cannot be selected in both embedding_models and generation_models", model))
		}
	}

	if req.Preset != nil && !constants.ValidPresets[*req.Preset] {
		return NewValidationError(fmt.Sprintf("invalid preset %q: must be one of speed, balanced", *req.Preset))
	}

	preset := constants.DefaultPreset
	if req.Preset != nil {
		preset = *req.Preset
	}
	if req.OptimizationMetric != "" && !constants.ValidOptimizationMetrics[req.OptimizationMetric] {
		return NewValidationError(fmt.Sprintf("invalid optimization_metric %q", req.OptimizationMetric))
	}
	metric := constants.NormalizeOptimizationMetric(req.OptimizationMetric, preset)
	if !constants.ValidOptimizationMetricsByPreset[preset][metric] {
		return NewValidationError(fmt.Sprintf("optimization_metric %q is not available for preset %q", req.OptimizationMetric, preset))
	}

	if req.OptimizationMaxRagPatterns != nil {
		value := *req.OptimizationMaxRagPatterns
		if value < constants.MinRagPatterns {
			return NewValidationError(fmt.Sprintf("optimization_max_rag_patterns must be at least %d, got %d", constants.MinRagPatterns, value))
		}
		if value > constants.MaxRagPatterns {
			return NewValidationError(fmt.Sprintf("optimization_max_rag_patterns must be at most %d, got %d", constants.MaxRagPatterns, value))
		}
	}

	if utf8.RuneCountInString(req.DisplayName) > 250 {
		return NewValidationError("display_name must be at most 250 characters")
	}

	return nil
}

func ValidateCreateIndexingPipelineRunRequest(req models.CreateIndexingPipelineRunRequest) error {
	var missing []string
	if req.DisplayName == "" {
		missing = append(missing, "display_name")
	}
	if len(req.Parameters) == 0 {
		missing = append(missing, "parameters")
	}
	if len(missing) > 0 {
		return NewValidationError(fmt.Sprintf("missing required fields: %s", strings.Join(missing, ", ")))
	}

	if utf8.RuneCountInString(req.DisplayName) > 250 {
		return NewValidationError("display_name must be at most 250 characters")
	}
	if utf8.RuneCountInString(req.Description) > 255 {
		return NewValidationError("description must be at most 255 characters")
	}
	if err := ValidateGraphExtractionConfig(req.Parameters); err != nil {
		return err
	}
	// Both keys accepted at validation name the same setting; supplying both
	// would otherwise be resolved by map order at normalization time.
	if req.Parameters[graphExtractionSettingName] != nil && req.Parameters[graphExtractionConfigParam] != nil {
		return NewValidationError(fmt.Sprintf("provide either %s or %s, not both", graphExtractionSettingName, graphExtractionConfigParam))
	}

	return nil
}

const (
	graphExtractionConstrained = "constrained"
	graphExtractionFree        = "free"
)

const (
	// graphExtractionConfigParam is the canonical indexing pipeline input name.
	graphExtractionConfigParam = "graph_extraction_config"
	// graphExtractionSettingName is the persisted pattern setting name; it is
	// accepted at validation and normalized to graphExtractionConfigParam when
	// the discovered pipeline declares the canonical input.
	graphExtractionSettingName = "graph_extraction"
)

// Bounds for the dropped-parameter log entry so a request carrying many long
// unsupported names cannot produce an unbounded info-level log line.
const (
	maxLoggedDroppedNames      = 10
	maxLoggedDroppedNameLength = 100
)

// ValidateGraphExtractionConfig validates the graph_extraction.mode setting used
// by Neo4j GraphRAG indexing pipelines. It mirrors ai4rag's
// _validate_kg_extraction_config: constrained extraction takes no extra
// settings, while free extraction requires positive per-chunk entity and
// relationship limits. Both the indexing parameter name
// (graph_extraction_config) and the persisted pattern setting name
// (graph_extraction) are accepted.
func ValidateGraphExtractionConfig(parameters map[string]any) error {
	for _, key := range []string{graphExtractionConfigParam, graphExtractionSettingName} {
		raw, found := parameters[key]
		if !found || raw == nil {
			continue
		}
		config, ok := graphExtractionConfigMap(raw)
		if !ok {
			return NewValidationError(fmt.Sprintf("%s must be an object", key))
		}
		mode := graphExtractionConstrained
		if value, present := config["mode"]; present {
			modeValue, isString := value.(string)
			if !isString {
				return NewValidationError(fmt.Sprintf("%s.mode must be a string", key))
			}
			mode = modeValue
		}
		switch mode {
		case graphExtractionConstrained:
			// Constrained extraction takes no extra settings (mirroring
			// ai4rag): reject known free-mode settings and unknown keys alike.
			for name := range config {
				if name != "mode" {
					return NewValidationError(fmt.Sprintf("%s.%s is not allowed in constrained mode", key, name))
				}
			}
		case graphExtractionFree:
			for _, name := range []string{"max_entities_per_chunk", "max_relationships_per_chunk"} {
				if err := validatePositiveInt(config[name], fmt.Sprintf("%s.%s", key, name)); err != nil {
					return err
				}
			}
		default:
			return NewValidationError(fmt.Sprintf("%s.mode must be 'constrained' or 'free'", key))
		}
	}
	return nil
}

func graphExtractionConfigMap(raw any) (map[string]any, bool) {
	if config, ok := raw.(map[string]any); ok {
		return config, true
	}
	if text, ok := raw.(string); ok {
		var config map[string]any
		// json.Unmarshal accepts the literal string "null" and leaves the map
		// nil; both a malformed object and a null must be rejected.
		if err := json.Unmarshal([]byte(text), &config); err != nil || config == nil {
			return nil, false
		}
		return config, true
	}
	return nil, false
}

func validatePositiveInt(raw any, field string) error {
	switch value := raw.(type) {
	case int:
		if value >= 1 {
			return nil
		}
	case int64:
		if value >= 1 {
			return nil
		}
	case float64:
		if value >= 1 && value == float64(int64(value)) {
			return nil
		}
	case json.Number:
		if parsed, err := value.Int64(); err == nil && parsed >= 1 {
			return nil
		}
	}
	return NewValidationError(fmt.Sprintf("%s must be a positive integer", field))
}

func BuildPipelineRunInput(req models.CreateAutoRAGRunRequest, pipelineID, pipelineVersionID string) *pipelines.CreatePipelineRunInput {
	params := map[string]any{
		"test_data_secret_name":  req.TestDataSecretName,
		"test_data_bucket_name":  req.TestDataBucketName,
		"test_data_key":          req.TestDataKey,
		"input_data_secret_name": req.InputDataSecretName,
		"input_data_bucket_name": req.InputDataBucketName,
		"input_data_keys":        req.InputDataKeys,
		"maas_secret_name":       req.MaaSSecretName,
		"db_secret_name":         req.DBSecretName,
	}

	preset := constants.DefaultPreset
	if req.Preset != nil {
		preset = *req.Preset
	}
	params["preset"] = preset

	params["embedding_models"] = req.EmbeddingsModels
	params["generation_models"] = req.GenerationModels

	metric := constants.NormalizeOptimizationMetric(req.OptimizationMetric, preset)
	params["optimization_metric"] = metric

	maxRagPatterns := constants.DefaultMaxRagPatterns
	if req.OptimizationMaxRagPatterns != nil {
		maxRagPatterns = *req.OptimizationMaxRagPatterns
	}
	params["optimization_max_rag_patterns"] = maxRagPatterns

	return &pipelines.CreatePipelineRunInput{
		DisplayName: req.DisplayName,
		Description: req.Description,
		PipelineVersionReference: &pipelines.PipelineVersionReference{
			PipelineID:        pipelineID,
			PipelineVersionID: pipelineVersionID,
		},
		RuntimeConfig: &pipelines.RuntimeConfig{
			Parameters: params,
		},
		PluginsInput: pipelines.DisabledMLflowPluginInput(),
	}
}

func BuildIndexingPipelineRunInput(req models.CreateIndexingPipelineRunRequest, pipelineID, pipelineVersionID string) *pipelines.CreatePipelineRunInput {
	// Copy so callers cannot mutate the request map after the input is built.
	params := make(map[string]any, len(req.Parameters))
	for key, value := range req.Parameters {
		params[key] = value
	}

	return &pipelines.CreatePipelineRunInput{
		DisplayName: req.DisplayName,
		Description: req.Description,
		PipelineVersionReference: &pipelines.PipelineVersionReference{
			PipelineID:        pipelineID,
			PipelineVersionID: pipelineVersionID,
		},
		RuntimeConfig: &pipelines.RuntimeConfig{
			Parameters: params,
		},
		PluginsInput: pipelines.DisabledMLflowPluginInput(),
	}
}
