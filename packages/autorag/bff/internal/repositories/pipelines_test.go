package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"reflect"
	"strings"
	"testing"

	"github.com/opendatahub-io/autorag-library/bff/internal/constants"
	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	pipelines "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/pipelines"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// --- Mock pipelines.Service ---

type mockPipelinesService struct {
	discoverNamedPipelinesFn     func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error)
	ensurePipelineFn             func(ctx context.Context, namespace string, def pipelines.PipelineDefinition) (*pipelines.DiscoveredPipeline, error)
	getAllPipelineRunsFn         func(ctx context.Context, namespace, pipelineID string) ([]pipelines.PipelineRun, error)
	getPipelineRunWithSpecFn     func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error)
	createPipelineRunFn          func(ctx context.Context, namespace string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error)
	getPipelineInputParametersFn func(ctx context.Context, namespace, pipelineID, versionID string) ([]string, error)
	terminateRunFn               func(ctx context.Context, namespace, runID string) error
	retryRunFn                   func(ctx context.Context, namespace, runID string) error
	deleteRunFn                  func(ctx context.Context, namespace, runID string) error
}

func (m *mockPipelinesService) DiscoverNamedPipelines(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
	return m.discoverNamedPipelinesFn(ctx, namespace, defaultVersion, definitions)
}
func (m *mockPipelinesService) EnsurePipeline(ctx context.Context, namespace string, def pipelines.PipelineDefinition) (*pipelines.DiscoveredPipeline, error) {
	return m.ensurePipelineFn(ctx, namespace, def)
}
func (m *mockPipelinesService) GetAllPipelineRuns(ctx context.Context, namespace, pipelineID string) ([]pipelines.PipelineRun, error) {
	return m.getAllPipelineRunsFn(ctx, namespace, pipelineID)
}
func (m *mockPipelinesService) GetPipelineRunWithSpec(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
	return m.getPipelineRunWithSpecFn(ctx, namespace, runID)
}
func (m *mockPipelinesService) CreatePipelineRun(ctx context.Context, namespace string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
	return m.createPipelineRunFn(ctx, namespace, input)
}
func (m *mockPipelinesService) GetPipelineInputParameters(ctx context.Context, namespace, pipelineID, versionID string) ([]string, error) {
	if m.getPipelineInputParametersFn != nil {
		return m.getPipelineInputParametersFn(ctx, namespace, pipelineID, versionID)
	}
	return []string{
		"embedding_model_id",
		"chunking_method",
		"input_data_secret_name",
		"db_secret_name",
	}, nil
}
func (m *mockPipelinesService) TerminateRun(ctx context.Context, namespace, runID string) error {
	return m.terminateRunFn(ctx, namespace, runID)
}
func (m *mockPipelinesService) RetryRun(ctx context.Context, namespace, runID string) error {
	return m.retryRunFn(ctx, namespace, runID)
}
func (m *mockPipelinesService) DeleteRun(ctx context.Context, namespace, runID string) error {
	return m.deleteRunFn(ctx, namespace, runID)
}

// Unused — stub to satisfy pipelines.Service
func (m *mockPipelinesService) GetPipelineRun(context.Context, string, string) (*pipelines.PipelineRun, error) {
	return nil, nil
}
func (m *mockPipelinesService) ListPipelineRuns(context.Context, string, *pipelines.ListRunsParams) (*pipelines.PipelineRunResponse, error) {
	return nil, nil
}
func (m *mockPipelinesService) ListPipelines(context.Context, string, string) (*pipelines.PipelinesResponse, error) {
	return nil, nil
}
func (m *mockPipelinesService) GetPipelineVersion(context.Context, string, string, string) (*pipelines.PipelineVersion, error) {
	return nil, nil
}
func (m *mockPipelinesService) ListPipelineVersions(context.Context, string, string) (*pipelines.PipelineVersionsResponse, error) {
	return nil, nil
}
func (m *mockPipelinesService) CreatePipeline(context.Context, string, string) (*pipelines.Pipeline, error) {
	return nil, nil
}
func (m *mockPipelinesService) UploadPipelineVersion(context.Context, string, string, string, []byte) (*pipelines.PipelineVersion, error) {
	return nil, nil
}
func (m *mockPipelinesService) DiscoverPipelineByName(context.Context, string, string, string) (*pipelines.DiscoveredPipeline, error) {
	return nil, nil
}
func (m *mockPipelinesService) DiscoverReadyDSPA(context.Context, string) (*pipelines.DiscoveredDSPA, error) {
	return nil, nil
}
func (m *mockPipelinesService) EnableManagedPipelines(_ context.Context, _ string) (*pipelines.EnableManagedPipelinesResult, error) {
	return nil, nil
}
func (m *mockPipelinesService) GetDSPAStatus(_ context.Context, _ string) (*pipelines.DSPAStatus, error) {
	return nil, nil
}

type mockMaaSConnection struct {
	prepareFn        func(context.Context, string, string) (*SubscriptionSecretRotation, error)
	prepareRetryFn   func(context.Context, string, string) error
	validateManualFn func(context.Context, string, string) error
}

func (m *mockMaaSConnection) PrepareSubscriptionSecret(ctx context.Context, namespace, subscription string) (*SubscriptionSecretRotation, error) {
	return m.prepareFn(ctx, namespace, subscription)
}

func (m *mockMaaSConnection) PrepareSecretForRetry(ctx context.Context, namespace, secretName string) error {
	if m.prepareRetryFn != nil {
		return m.prepareRetryFn(ctx, namespace, secretName)
	}
	return nil
}

func (m *mockMaaSConnection) ValidateManualSecret(ctx context.Context, namespace, secretName string) error {
	if m.validateManualFn != nil {
		return m.validateManualFn(ctx, namespace, secretName)
	}
	return nil
}

// --- Helpers ---

func ptr[T any](v T) *T { return &v }

func testDiscovered() map[string]*pipelines.DiscoveredPipeline {
	return map[string]*pipelines.DiscoveredPipeline{
		constants.PipelineTypeAutoRAG: {PipelineID: "rag-pid", PipelineVersionID: "rag-vid", PipelineName: "autorag-pipe"},
	}
}

func validRequest() models.CreateAutoRAGRunRequest {
	return models.CreateAutoRAGRunRequest{
		DisplayName:         "my-rag-run",
		TestDataSecretName:  "test-secret",
		TestDataBucketName:  "test-bucket",
		TestDataKey:         "test.jsonl",
		InputDataSecretName: "input-secret",
		InputDataBucketName: "input-bucket",
		InputDataKeys:       []string{"docs/"},
		MaaSSecretName:      "maas-secret",
		EmbeddingsModels:    []string{"embedding-model"},
		GenerationModels:    []string{"generation-model"},
		DBSecretName:        "vector-db-secret",
	}
}

// === Pure Function Tests ===

func TestValidateCreateAutoRAGRunRequest(t *testing.T) {
	t.Run("valid minimal request", func(t *testing.T) {
		if err := ValidateCreateAutoRAGRunRequest(validRequest()); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("missing required fields", func(t *testing.T) {
		err := ValidateCreateAutoRAGRunRequest(models.CreateAutoRAGRunRequest{})
		if err == nil {
			t.Fatal("expected error")
		}
		for _, field := range []string{"display_name", "test_data_secret_name", "test_data_bucket_name",
			"test_data_key", "input_data_secret_name", "input_data_bucket_name", "input_data_keys",
			"maas_secret_name", "db_secret_name", "embedding_models", "generation_models"} {
			if !strings.Contains(err.Error(), field) {
				t.Errorf("error should mention %q: %v", field, err)
			}
		}
		var ve *ValidationError
		if !errors.As(err, &ve) {
			t.Errorf("expected *ValidationError, got %T", err)
		}
	})

	t.Run("rejects empty corpus keys", func(t *testing.T) {
		req := validRequest()
		req.InputDataKeys = []string{"docs/", ""}
		if err := ValidateCreateAutoRAGRunRequest(req); err == nil {
			t.Fatal("expected validation error")
		}
	})

	t.Run("rejects whitespace-only corpus keys", func(t *testing.T) {
		req := validRequest()
		req.InputDataKeys = []string{"docs/", " \t"}
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil || !strings.Contains(err.Error(), "input_data_keys[1]") {
			t.Fatalf("expected indexed blank-key error, got %v", err)
		}
	})

	for _, field := range []string{"embedding_models", "generation_models"} {
		t.Run("rejects whitespace-only "+field, func(t *testing.T) {
			req := validRequest()
			if field == "embedding_models" {
				req.EmbeddingsModels = []string{" \t"}
			} else {
				req.GenerationModels = []string{" \t"}
			}
			err := ValidateCreateAutoRAGRunRequest(req)
			if err == nil || !strings.Contains(err.Error(), field+"[0]") {
				t.Fatalf("expected indexed blank-model error, got %v", err)
			}
		})
	}

	t.Run("rejects model IDs selected in both categories", func(t *testing.T) {
		req := validRequest()
		req.GenerationModels = []string{"shared-model"}
		req.EmbeddingsModels = []string{"embedding-model", "shared-model"}
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil || !strings.Contains(err.Error(), `model "shared-model" cannot be selected in both`) {
			t.Fatalf("expected cross-category model validation error, got %v", err)
		}
	})

	t.Run("rejects more than ten corpus keys", func(t *testing.T) {
		req := validRequest()
		req.InputDataKeys = make([]string, 11)
		for i := range req.InputDataKeys {
			req.InputDataKeys[i] = fmt.Sprintf("docs/%d", i)
		}
		if err := ValidateCreateAutoRAGRunRequest(req); err == nil {
			t.Fatal("expected validation error")
		}
	})

	t.Run("valid optimization_metric values by preset", func(t *testing.T) {
		for _, test := range []struct {
			preset  string
			metrics []string
		}{
			{
				preset: "speed",
				metrics: []string{
					constants.MetricUnitxtFaithfulness,
					constants.MetricUnitxtAnswerCorrectness,
					constants.MetricCustomOverallScore,
				},
			},
			{
				preset: "balanced",
				metrics: []string{
					constants.MetricUnitxtFaithfulness,
					constants.MetricUnitxtAnswerCorrectness,
					constants.MetricCustomOverallScore,
					constants.MetricRagasFaithfulness,
					constants.MetricRagasAnswerRelevancy,
					constants.MetricRagasContextPrecision,
					constants.MetricRagasContextRecall,
				},
			},
		} {
			for _, metric := range test.metrics {
				t.Run(test.preset+"/"+metric, func(t *testing.T) {
					req := validRequest()
					req.Preset = ptr(test.preset)
					req.OptimizationMetric = metric
					if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
						t.Fatalf("metric %q should be valid: %v", metric, err)
					}
				})
			}
		}
	})

	t.Run("normalizes legacy faithfulness by preset", func(t *testing.T) {
		for _, test := range []struct {
			preset string
			want   string
		}{
			{preset: "speed", want: constants.MetricUnitxtFaithfulness},
			{preset: "balanced", want: constants.MetricRagasFaithfulness},
		} {
			req := validRequest()
			req.Preset = ptr(test.preset)
			req.OptimizationMetric = "faithfulness"
			if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
				t.Fatalf("legacy metric should be valid: %v", err)
			}
			if got := BuildPipelineRunInput(req, "pid", "vid").RuntimeConfig.Parameters["optimization_metric"]; got != test.want {
				t.Errorf("metric = %v, want %q", got, test.want)
			}
		}
	})

	t.Run("invalid optimization_metric", func(t *testing.T) {
		req := validRequest()
		req.OptimizationMetric = "invalid_metric"
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil {
			t.Fatal("expected error")
		}
		if !strings.Contains(err.Error(), "optimization_metric") {
			t.Errorf("error should mention optimization_metric: %v", err)
		}
	})

	t.Run("rejects RAGAS metrics for the speed preset", func(t *testing.T) {
		for _, metric := range []string{
			constants.MetricRagasFaithfulness,
			constants.MetricRagasAnswerRelevancy,
			constants.MetricRagasContextPrecision,
			constants.MetricRagasContextRecall,
		} {
			t.Run(metric, func(t *testing.T) {
				req := validRequest()
				req.Preset = ptr("speed")
				req.OptimizationMetric = metric
				if err := ValidateCreateAutoRAGRunRequest(req); err == nil {
					t.Fatal("expected preset-specific validation error")
				}
			})
		}
	})

	t.Run("rejects forbidden and unsupported bare metrics", func(t *testing.T) {
		for _, metric := range []string{"context_correctness", "answer_correctness", "overall_score"} {
			req := validRequest()
			req.OptimizationMetric = metric
			if err := ValidateCreateAutoRAGRunRequest(req); err == nil {
				t.Errorf("metric %q should be rejected", metric)
			}
		}
	})

	t.Run("optimization_max_rag_patterns below minimum", func(t *testing.T) {
		req := validRequest()
		req.OptimizationMaxRagPatterns = ptr(constants.MinRagPatterns - 1)
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil {
			t.Fatal("expected error")
		}
		if !strings.Contains(err.Error(), "optimization_max_rag_patterns") {
			t.Errorf("error should mention field: %v", err)
		}
	})

	t.Run("optimization_max_rag_patterns above maximum", func(t *testing.T) {
		req := validRequest()
		req.OptimizationMaxRagPatterns = ptr(constants.MaxRagPatterns + 1)
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil {
			t.Fatal("expected error")
		}
	})

	t.Run("optimization_max_rag_patterns at boundaries", func(t *testing.T) {
		req := validRequest()
		req.OptimizationMaxRagPatterns = ptr(constants.MinRagPatterns)
		if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
			t.Errorf("min should be valid: %v", err)
		}
		req.OptimizationMaxRagPatterns = ptr(constants.MaxRagPatterns)
		if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
			t.Errorf("max should be valid: %v", err)
		}
	})

	t.Run("display_name too long", func(t *testing.T) {
		req := validRequest()
		req.DisplayName = strings.Repeat("x", 251)
		err := ValidateCreateAutoRAGRunRequest(req)
		if err == nil {
			t.Fatal("expected error")
		}
		if !strings.Contains(err.Error(), "display_name") {
			t.Errorf("error should mention display_name: %v", err)
		}
	})

	t.Run("display_name at max length", func(t *testing.T) {
		req := validRequest()
		req.DisplayName = strings.Repeat("x", 250)
		if err := ValidateCreateAutoRAGRunRequest(req); err != nil {
			t.Errorf("250 chars should be valid: %v", err)
		}
	})
}

func TestBuildPipelineRunInput(t *testing.T) {
	t.Run("minimal request with defaults", func(t *testing.T) {
		req := validRequest()
		kfp := BuildPipelineRunInput(req, "pid", "vid")

		if kfp.DisplayName != "my-rag-run" {
			t.Errorf("DisplayName = %q", kfp.DisplayName)
		}
		if kfp.PipelineVersionReference.PipelineID != "pid" {
			t.Errorf("PipelineID = %q", kfp.PipelineVersionReference.PipelineID)
		}

		params := kfp.RuntimeConfig.Parameters
		if params["test_data_secret_name"] != "test-secret" {
			t.Errorf("test_data_secret_name = %v", params["test_data_secret_name"])
		}
		inputDataKeys, ok := params["input_data_keys"].([]string)
		if !ok || len(inputDataKeys) != 1 || inputDataKeys[0] != "docs/" {
			t.Errorf("input_data_keys = %v", params["input_data_keys"])
		}
		if _, ok := params["input_data_key"]; ok {
			t.Error("input_data_key should not be created by the builder")
		}
		if params["maas_secret_name"] != "maas-secret" {
			t.Errorf("maas_secret_name = %v", params["maas_secret_name"])
		}
		if params["db_secret_name"] != "vector-db-secret" {
			t.Errorf("db_secret_name = %v", params["db_secret_name"])
		}
		if _, ok := params["ogx_secret_name"]; ok {
			t.Error("ogx_secret_name should not be forwarded")
		}
		if _, ok := params["vector_io_provider_id"]; ok {
			t.Error("vector_io_provider_id should not be forwarded")
		}
		if params["optimization_metric"] != constants.DefaultOptimizationMetric {
			t.Errorf("optimization_metric = %v, want default %q", params["optimization_metric"], constants.DefaultOptimizationMetric)
		}
	})

	t.Run("custom optimization_metric", func(t *testing.T) {
		req := validRequest()
		req.OptimizationMetric = constants.MetricUnitxtAnswerCorrectness
		kfp := BuildPipelineRunInput(req, "pid", "vid")
		if kfp.RuntimeConfig.Parameters["optimization_metric"] != constants.MetricUnitxtAnswerCorrectness {
			t.Errorf("metric = %v", kfp.RuntimeConfig.Parameters["optimization_metric"])
		}
	})

	t.Run("with optional fields", func(t *testing.T) {
		req := validRequest()
		req.InputDataKeys = []string{"docs/first/", "docs/second/"}
		req.EmbeddingsModels = []string{"model-a", "model-b"}
		req.GenerationModels = []string{"gen-1"}
		req.DBSecretName = "provider-x"
		req.OptimizationMaxRagPatterns = ptr(10)
		req.Description = "test description"

		kfp := BuildPipelineRunInput(req, "pid", "vid")
		params := kfp.RuntimeConfig.Parameters

		embModels := params["embedding_models"].([]string)
		if len(embModels) != 2 || embModels[0] != "model-a" {
			t.Errorf("embedding_models = %v", params["embedding_models"])
		}
		genModels := params["generation_models"].([]string)
		if len(genModels) != 1 || genModels[0] != "gen-1" {
			t.Errorf("generation_models = %v", params["generation_models"])
		}
		if params["db_secret_name"] != "provider-x" {
			t.Errorf("db_secret_name = %v", params["db_secret_name"])
		}
		inputDataKeys, ok := params["input_data_keys"].([]string)
		if !ok || len(inputDataKeys) != 2 || inputDataKeys[0] != "docs/first/" || inputDataKeys[1] != "docs/second/" {
			t.Errorf("input_data_keys = %v, want ordered input keys", params["input_data_keys"])
		}
		if _, ok := params["input_data_key"]; ok {
			t.Error("input_data_key should not be created by the builder")
		}
		if params["optimization_max_rag_patterns"] != 10 {
			t.Errorf("optimization_max_rag_patterns = %v", params["optimization_max_rag_patterns"])
		}
		if kfp.Description != "test description" {
			t.Errorf("Description = %q", kfp.Description)
		}
	})

	t.Run("forwards canonical input data keys without legacy field", func(t *testing.T) {
		req := validRequest()
		req.InputDataKeys = []string{"docs/first/", "docs/second/"}
		kfp := BuildPipelineRunInput(req, "pid", "vid")
		params := kfp.RuntimeConfig.Parameters

		inputDataKeys, ok := params["input_data_keys"].([]string)
		if !ok || len(inputDataKeys) != 2 || inputDataKeys[0] != "docs/first/" || inputDataKeys[1] != "docs/second/" {
			t.Errorf("input_data_keys = %v, want ordered input keys", params["input_data_keys"])
		}
		if _, ok := params["input_data_key"]; ok {
			t.Error("input_data_key should not be created by the builder")
		}
		if _, ok := params["maas_secret_name"]; !ok {
			t.Error("maas_secret_name should be forwarded")
		}
		if _, ok := params["db_secret_name"]; !ok {
			t.Error("db_secret_name should be forwarded")
		}
		for _, legacyKey := range []string{"ogx_secret_name", "vector_io_provider_id"} {
			if _, ok := params[legacyKey]; ok {
				t.Errorf("%s should be omitted", legacyKey)
			}
		}
		if params["optimization_max_rag_patterns"] != constants.DefaultMaxRagPatterns {
			t.Errorf("optimization_max_rag_patterns = %v, want default %d", params["optimization_max_rag_patterns"], constants.DefaultMaxRagPatterns)
		}
	})
}

func TestToAutoRAGRun(t *testing.T) {
	t.Run("maps all fields with constant pipeline type", func(t *testing.T) {
		coreRun := &pipelines.PipelineRun{
			RunID:       "r1",
			DisplayName: "rag-run",
			State:       "SUCCEEDED",
			CreatedAt:   "2024-01-01T00:00:00Z",
			PipelineVersionReference: &pipelines.PipelineVersionReference{
				PipelineID: "p1", PipelineVersionID: "v1",
			},
			RuntimeConfig: &pipelines.RuntimeConfig{
				Parameters: map[string]any{"key": "val"},
			},
			Error: &pipelines.ErrorInfo{Code: 1, Message: "oops"},
			StateHistory: []pipelines.RuntimeStatus{
				{UpdateTime: "t1", State: "PENDING"},
				{UpdateTime: "t2", State: "RUNNING", Error: &pipelines.ErrorInfo{Code: 2, Message: "warn"}},
			},
			RunDetails: &pipelines.RunDetails{
				TaskDetails: []pipelines.TaskDetail{
					{
						TaskID: "task1", State: "SUCCEEDED",
						Error:      &pipelines.ErrorInfo{Code: 3, Message: "task err"},
						ChildTasks: []pipelines.ChildTask{{PodName: "pod-1"}},
						StateHistory: []pipelines.RuntimeStatus{
							{UpdateTime: "t3", State: "RUNNING"},
						},
					},
				},
			},
			PipelineSpec: json.RawMessage(`{"dag":{}}`),
		}

		run := toManagedRun(coreRun, constants.PipelineTypeAutoRAG)

		if run.PipelineType != constants.PipelineTypeAutoRAG {
			t.Errorf("PipelineType = %q, want %q", run.PipelineType, constants.PipelineTypeAutoRAG)
		}
		if run.RunID != "r1" || run.DisplayName != "rag-run" || run.State != "SUCCEEDED" {
			t.Errorf("basic fields wrong: %+v", run)
		}
		if run.PipelineVersionReference == nil || run.PipelineVersionReference.PipelineID != "p1" {
			t.Error("PipelineVersionReference not mapped")
		}
		if run.RuntimeConfig == nil || run.RuntimeConfig.Parameters["key"] != "val" {
			t.Error("RuntimeConfig not mapped")
		}
		if run.Error == nil || run.Error.Message != "oops" {
			t.Error("Error not mapped")
		}
		if len(run.StateHistory) != 2 || run.StateHistory[1].Error == nil {
			t.Error("StateHistory not mapped")
		}
		if run.RunDetails == nil || len(run.RunDetails.TaskDetails) != 1 {
			t.Fatal("RunDetails not mapped")
		}
		td := run.RunDetails.TaskDetails[0]
		if td.Error == nil || len(td.ChildTasks) != 1 || len(td.StateHistory) != 1 {
			t.Errorf("TaskDetail incomplete: %+v", td)
		}
	})

	t.Run("nil optional fields", func(t *testing.T) {
		run := toManagedRun(&pipelines.PipelineRun{RunID: "r2"}, constants.PipelineTypeAutoRAG)
		if run.PipelineType != constants.PipelineTypeAutoRAG {
			t.Errorf("PipelineType = %q", run.PipelineType)
		}
		if run.PipelineVersionReference != nil || run.RuntimeConfig != nil || run.Error != nil || run.RunDetails != nil {
			t.Error("nil fields should stay nil")
		}
	})
}

func TestNewValidationError(t *testing.T) {
	err := NewValidationError("bad input")
	if err.Error() != "bad input" {
		t.Errorf("Error() = %q", err.Error())
	}
	if !errors.Is(err, ErrValidation) {
		t.Error("should unwrap to ErrValidation")
	}
}

// === Repository Method Tests ===

func TestGetManagedRun(t *testing.T) {
	t.Run("owned run returned", func(t *testing.T) {
		mock := &mockPipelinesService{
			getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
				return &pipelines.PipelineRun{
					RunID: "r1", State: "SUCCEEDED",
					PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"},
				}, nil
			},
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		run, err := repo.GetManagedRun(context.Background(), "ns", "r1")
		if err != nil {
			t.Fatal(err)
		}
		if run.PipelineType != constants.PipelineTypeAutoRAG {
			t.Errorf("PipelineType = %q", run.PipelineType)
		}
	})

	t.Run("unowned run rejected", func(t *testing.T) {
		mock := &mockPipelinesService{
			getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
				return &pipelines.PipelineRun{
					RunID:                    "r1",
					PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "foreign-pid"},
				}, nil
			},
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		_, err := repo.GetManagedRun(context.Background(), "ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
		}
	})

	t.Run("incomplete managed-pipeline discovery is distinct from a missing run", func(t *testing.T) {
		mock := &mockPipelinesService{
			getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
				return &pipelines.PipelineRun{
					RunID:                    "r1",
					PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"},
				}, nil
			},
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{}, nil
			},
		}
		repo := NewPipelinesRepository(
			slog.Default(),
			mock,
			PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"},
		)

		_, err := repo.GetManagedRun(context.Background(), "ns", "r1")
		if !errors.Is(err, ErrPipelineRunDiscoveryIncomplete) {
			t.Errorf("expected ErrPipelineRunDiscoveryIncomplete, got %v", err)
		}
	})

	t.Run("core not found mapped to local error", func(t *testing.T) {
		mock := &mockPipelinesService{
			getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
				return nil, pipelines.ErrPipelineRunNotFound
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{})

		_, err := repo.GetManagedRun(context.Background(), "ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Errorf("expected local ErrPipelineRunNotFound, got %v", err)
		}
	})

	t.Run("nil version reference rejected", func(t *testing.T) {
		mock := &mockPipelinesService{
			getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
				return &pipelines.PipelineRun{RunID: "r1"}, nil
			},
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		_, err := repo.GetManagedRun(context.Background(), "ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
		}
	})
}

func TestGetCombinedRuns(t *testing.T) {
	t.Run("returns runs with autorag type", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
			getAllPipelineRunsFn: func(ctx context.Context, namespace, pipelineID string) ([]pipelines.PipelineRun, error) {
				return []pipelines.PipelineRun{
					{RunID: "r1", CreatedAt: "2024-01-02T00:00:00Z",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"}},
					{RunID: "r2", CreatedAt: "2024-01-01T00:00:00Z",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"}},
				}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		data, err := repo.GetCombinedRuns(context.Background(), "ns", 10, 1)
		if err != nil {
			t.Fatal(err)
		}
		if len(data.Runs) != 2 {
			t.Fatalf("expected 2 runs, got %d", len(data.Runs))
		}
		for _, r := range data.Runs {
			if r.PipelineType != constants.PipelineTypeAutoRAG {
				t.Errorf("PipelineType = %q, want autorag", r.PipelineType)
			}
		}
	})

	t.Run("no discovered pipeline returns managed pipelines not found error", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{})

		_, err := repo.GetCombinedRuns(context.Background(), "ns", 10, 1)
		if !errors.Is(err, ErrManagedPipelinesNotFound) {
			t.Fatalf("expected ErrManagedPipelinesNotFound, got %v", err)
		}
	})

	t.Run("nil pipeline entry returns managed pipelines not found error", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeAutoRAG: nil,
				}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{})

		_, err := repo.GetCombinedRuns(context.Background(), "ns", 10, 1)
		if !errors.Is(err, ErrManagedPipelinesNotFound) {
			t.Fatalf("expected ErrManagedPipelinesNotFound, got %v", err)
		}
	})

	t.Run("page-based pagination returns correct slices", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
			getAllPipelineRunsFn: func(ctx context.Context, namespace, pipelineID string) ([]pipelines.PipelineRun, error) {
				return []pipelines.PipelineRun{
					{RunID: "r1", CreatedAt: "2024-01-03T00:00:00Z",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"}},
					{RunID: "r2", CreatedAt: "2024-01-02T00:00:00Z",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"}},
					{RunID: "r3", CreatedAt: "2024-01-01T00:00:00Z",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"}},
				}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		// Page 1: should return 2 runs out of 3 total
		page1, err := repo.GetCombinedRuns(context.Background(), "ns", 2, 1)
		if err != nil {
			t.Fatal(err)
		}
		if len(page1.Runs) != 2 {
			t.Fatalf("page 1: expected 2 runs, got %d", len(page1.Runs))
		}
		if page1.TotalSize != 3 {
			t.Errorf("page 1: expected TotalSize 3, got %d", page1.TotalSize)
		}

		// Page 2: should return the remaining 1 run
		page2, err := repo.GetCombinedRuns(context.Background(), "ns", 2, 2)
		if err != nil {
			t.Fatal(err)
		}
		if len(page2.Runs) != 1 {
			t.Fatalf("page 2: expected 1 run, got %d", len(page2.Runs))
		}
		if page2.TotalSize != 3 {
			t.Errorf("page 2: expected TotalSize 3, got %d", page2.TotalSize)
		}

		// Verify no overlap between pages
		page1IDs := make(map[string]bool)
		for _, r := range page1.Runs {
			page1IDs[r.RunID] = true
		}
		for _, r := range page2.Runs {
			if page1IDs[r.RunID] {
				t.Errorf("run %q appears on both page 1 and page 2", r.RunID)
			}
		}
	})
}

func TestMutationOwnershipGating(t *testing.T) {
	for _, op := range []struct {
		name string
		call func(repo *PipelinesRepository) error
	}{
		{"terminate", func(r *PipelinesRepository) error { return r.TerminateRun(context.Background(), "ns", "r1") }},
		{"retry", func(r *PipelinesRepository) error { return r.RetryRun(context.Background(), "ns", "r1") }},
		{"delete", func(r *PipelinesRepository) error { return r.DeleteRun(context.Background(), "ns", "r1") }},
	} {
		t.Run(op.name+" blocked for unowned run", func(t *testing.T) {
			mock := &mockPipelinesService{
				getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
					return &pipelines.PipelineRun{
						RunID:                    "r1",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "foreign"},
					}, nil
				},
				discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
					return testDiscovered(), nil
				},
			}
			repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

			err := op.call(repo)
			if !errors.Is(err, ErrPipelineRunNotFound) {
				t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
			}
		})

		t.Run(op.name+" allowed for owned run", func(t *testing.T) {
			mock := &mockPipelinesService{
				getPipelineRunWithSpecFn: func(ctx context.Context, namespace, runID string) (*pipelines.PipelineRun, error) {
					return &pipelines.PipelineRun{
						RunID: "r1", State: "RUNNING",
						PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"},
					}, nil
				},
				discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
					return testDiscovered(), nil
				},
				terminateRunFn: func(ctx context.Context, namespace, runID string) error { return nil },
				retryRunFn:     func(ctx context.Context, namespace, runID string) error { return nil },
				deleteRunFn:    func(ctx context.Context, namespace, runID string) error { return nil },
			}
			repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

			if err := op.call(repo); err != nil {
				t.Fatalf("expected success: %v", err)
			}
		})
	}
}

func TestRetryRunPreparesSubscriptionSecretBeforeDelegating(t *testing.T) {
	prepared := false
	mock := &mockPipelinesService{
		getPipelineRunWithSpecFn: func(context.Context, string, string) (*pipelines.PipelineRun, error) {
			return &pipelines.PipelineRun{
				RunID:                    "r1",
				PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"},
				RuntimeConfig: &pipelines.RuntimeConfig{
					Parameters: map[string]any{
						"maas_secret_name": "autorag-maas-enterprise-a1b2c3d4",
					},
				},
			}, nil
		},
		discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
			return testDiscovered(), nil
		},
		retryRunFn: func(context.Context, string, string) error {
			if !prepared {
				return errors.New("retry started before MaaS preparation")
			}
			return nil
		},
	}
	maasConnection := &mockMaaSConnection{
		prepareRetryFn: func(_ context.Context, namespace, secretName string) error {
			assert.Equal(t, "ns", namespace)
			assert.Equal(t, "autorag-maas-enterprise-a1b2c3d4", secretName)
			prepared = true
			return nil
		},
	}
	repo := NewPipelinesRepository(
		slog.Default(),
		mock,
		PipelinesRepositoryConfig{AutoRAGPipelineName: "rag", MaaSConnection: maasConnection},
	)

	require.NoError(t, repo.RetryRun(context.Background(), "ns", "r1"))
	assert.True(t, prepared)
}

func TestRetryRunDoesNotDelegateWhenSubscriptionPreparationFails(t *testing.T) {
	retryCalled := false
	mock := &mockPipelinesService{
		getPipelineRunWithSpecFn: func(context.Context, string, string) (*pipelines.PipelineRun, error) {
			return &pipelines.PipelineRun{
				RunID:                    "r1",
				PipelineVersionReference: &pipelines.PipelineVersionReference{PipelineID: "rag-pid"},
				RuntimeConfig: &pipelines.RuntimeConfig{
					Parameters: map[string]any{
						"maas_secret_name": "autorag-maas-enterprise-a1b2c3d4",
					},
				},
			}, nil
		},
		discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
			return testDiscovered(), nil
		},
		retryRunFn: func(context.Context, string, string) error {
			retryCalled = true
			return nil
		},
	}
	maasConnection := &mockMaaSConnection{
		prepareRetryFn: func(context.Context, string, string) error {
			return errors.New("credential preparation failed")
		},
	}
	repo := NewPipelinesRepository(
		slog.Default(),
		mock,
		PipelinesRepositoryConfig{AutoRAGPipelineName: "rag", MaaSConnection: maasConnection},
	)

	err := repo.RetryRun(context.Background(), "ns", "r1")
	require.Error(t, err)
	assert.ErrorContains(t, err, "credential preparation failed")
	assert.False(t, retryCalled)
}

func TestCreateRun(t *testing.T) {
	t.Run("validation failure", func(t *testing.T) {
		repo := NewPipelinesRepository(slog.Default(), &mockPipelinesService{}, PipelinesRepositoryConfig{})
		_, err := repo.CreateRun(context.Background(), "ns", models.CreateAutoRAGRunRequest{})
		if err == nil {
			t.Fatal("expected validation error")
		}
		var ve *ValidationError
		if !errors.As(err, &ve) {
			t.Errorf("expected *ValidationError, got %T", err)
		}
	})

	t.Run("success delegates to core", func(t *testing.T) {
		var gotInput *pipelines.CreatePipelineRunInput
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeAutoRAG: {PipelineID: "p1", PipelineVersionID: "v1"},
				}, nil
			},
			createPipelineRunFn: func(ctx context.Context, namespace string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "new-run", State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag-pipe"})

		run, err := repo.CreateRun(context.Background(), "ns", validRequest())
		if err != nil {
			t.Fatal(err)
		}
		if run.RunID != "new-run" {
			t.Errorf("RunID = %q", run.RunID)
		}
		if run.PipelineType != constants.PipelineTypeAutoRAG {
			t.Errorf("PipelineType = %q", run.PipelineType)
		}
		if gotInput.PipelineVersionReference.PipelineID != "p1" {
			t.Error("pipeline ID not forwarded")
		}
		if gotInput.RuntimeConfig.Parameters["maas_secret_name"] != "maas-secret" {
			t.Error("maas_secret_name not forwarded")
		}
		if gotInput.RuntimeConfig.Parameters["db_secret_name"] != "vector-db-secret" {
			t.Error("db_secret_name not forwarded")
		}
		if _, ok := gotInput.RuntimeConfig.Parameters["ogx_secret_name"]; ok {
			t.Error("ogx_secret_name should not be forwarded")
		}
		if gotInput.RuntimeConfig.Parameters["optimization_metric"] != constants.DefaultOptimizationMetric {
			t.Error("default optimization_metric not set")
		}
		if disabled := gotInput.PluginsInput["mlflow"]["disabled"]; disabled != true {
			t.Errorf("mlflow plugin disabled = %v, want true", disabled)
		}
	})

	t.Run("trims the manual MaaS Secret before validation and submission", func(t *testing.T) {
		var validatedSecret string
		var gotInput *pipelines.CreatePipelineRunInput
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
			createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "new-run", State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			AutoRAGPipelineName: "rag",
			MaaSConnection: &mockMaaSConnection{
				validateManualFn: func(_ context.Context, _ string, secretName string) error {
					validatedSecret = secretName
					return nil
				},
			},
		})
		request := validRequest()
		request.MaaSSecretName = "  maas-secret  "

		_, err := repo.CreateRun(context.Background(), "ns", request)

		require.NoError(t, err)
		assert.Equal(t, "maas-secret", validatedSecret)
		require.NotNil(t, gotInput)
		assert.Equal(t, "maas-secret", gotInput.RuntimeConfig.Parameters["maas_secret_name"])
	})

	t.Run("subscription source resolves to a generated Secret without forwarding the selector", func(t *testing.T) {
		var gotInput *pipelines.CreatePipelineRunInput
		maasConnection := &mockMaaSConnection{
			prepareFn: func(_ context.Context, namespace, subscription string) (*SubscriptionSecretRotation, error) {
				if namespace != "ns" || subscription != "enterprise" {
					t.Fatalf("unexpected MaaS source: namespace=%q subscription=%q", namespace, subscription)
				}
				return &SubscriptionSecretRotation{SecretName: "generated-maas-secret"}, nil
			},
		}
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
			createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "subscription-run", State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(
			slog.Default(),
			mock,
			PipelinesRepositoryConfig{AutoRAGPipelineName: "rag", MaaSConnection: maasConnection},
		)
		request := validRequest()
		request.MaaSSecretName = ""
		request.MaaSSubscription = "enterprise"

		_, err := repo.CreateRun(context.Background(), "ns", request)
		require.NoError(t, err)
		require.NotNil(t, gotInput)
		assert.Equal(t, "generated-maas-secret", gotInput.RuntimeConfig.Parameters["maas_secret_name"])
		assert.NotContains(t, gotInput.RuntimeConfig.Parameters, "maas_subscription")
	})

	t.Run("manual source rejects an AutoRAG-generated Secret", func(t *testing.T) {
		mock := &mockPipelinesService{}
		maasConnection := &mockMaaSConnection{
			validateManualFn: func(context.Context, string, string) error {
				return ErrMaaSGeneratedSecretManual
			},
		}
		repo := NewPipelinesRepository(
			slog.Default(),
			mock,
			PipelinesRepositoryConfig{AutoRAGPipelineName: "rag", MaaSConnection: maasConnection},
		)

		_, err := repo.CreateRun(context.Background(), "ns", validRequest())
		require.ErrorIs(t, err, ErrMaaSGeneratedSecretManual)
	})

	t.Run("pipeline failure retains subscription credential for expiry", func(t *testing.T) {
		maasConnection := &mockMaaSConnection{
			prepareFn: func(context.Context, string, string) (*SubscriptionSecretRotation, error) {
				return &SubscriptionSecretRotation{SecretName: "generated-maas-secret"}, nil
			},
		}
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return testDiscovered(), nil
			},
			createPipelineRunFn: func(context.Context, string, *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				return nil, errors.New("pipeline server unavailable")
			},
		}
		repo := NewPipelinesRepository(
			slog.Default(),
			mock,
			PipelinesRepositoryConfig{AutoRAGPipelineName: "rag", MaaSConnection: maasConnection},
		)
		request := validRequest()
		request.MaaSSecretName = ""
		request.MaaSSubscription = "enterprise"

		_, err := repo.CreateRun(context.Background(), "ns", request)
		require.Error(t, err)
	})

	t.Run("discovery failure", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return nil, fmt.Errorf("DSPA not found")
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		_, err := repo.CreateRun(context.Background(), "ns", validRequest())
		if err == nil {
			t.Fatal("expected error")
		}
	})

	t.Run("managed pipeline not found", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{AutoRAGPipelineName: "rag"})

		_, err := repo.CreateRun(context.Background(), "ns", validRequest())
		if err == nil {
			t.Fatal("expected error")
		}
		if !strings.Contains(err.Error(), "managed pipelines not found") {
			t.Errorf("expected managed pipelines error, got: %v", err)
		}
	})
}

func TestValidateCreateIndexingPipelineRunRequest(t *testing.T) {
	valid := models.CreateIndexingPipelineRunRequest{
		DisplayName: "index-run",
		Parameters: map[string]any{
			"embedding_model_id":     "embed-model",
			"input_data_secret_name": "input-secret",
			"input_data_bucket_name": "input-bucket",
			"maas_secret_name":       "maas-secret",
			"db_secret_name":         "vector-db-secret",
		},
	}

	t.Run("valid request", func(t *testing.T) {
		if err := ValidateCreateIndexingPipelineRunRequest(valid); err != nil {
			t.Fatal(err)
		}
	})

	t.Run("missing required fields", func(t *testing.T) {
		err := ValidateCreateIndexingPipelineRunRequest(models.CreateIndexingPipelineRunRequest{
			DisplayName: "incomplete",
		})
		if err == nil {
			t.Fatal("expected validation error")
		}
	})

	t.Run("empty parameters", func(t *testing.T) {
		err := ValidateCreateIndexingPipelineRunRequest(models.CreateIndexingPipelineRunRequest{
			DisplayName: "incomplete",
			Parameters:  map[string]any{},
		})
		if err == nil {
			t.Fatal("expected validation error")
		}
	})

	t.Run("display_name too long", func(t *testing.T) {
		req := valid
		req.DisplayName = strings.Repeat("x", 251)
		err := ValidateCreateIndexingPipelineRunRequest(req)
		if err == nil {
			t.Fatal("expected validation error")
		}
		if !strings.Contains(err.Error(), "display_name") {
			t.Errorf("error should mention display_name: %v", err)
		}
	})

	t.Run("description too long", func(t *testing.T) {
		req := valid
		req.Description = strings.Repeat("d", 256)
		err := ValidateCreateIndexingPipelineRunRequest(req)
		if err == nil {
			t.Fatal("expected validation error")
		}
		if !strings.Contains(err.Error(), "description") {
			t.Errorf("error should mention description: %v", err)
		}
	})

	t.Run("graph_extraction alias alongside canonical key", func(t *testing.T) {
		req := valid
		req.Parameters = map[string]any{
			"embedding_model_id":      "embed-model",
			"graph_extraction":        map[string]any{"mode": "constrained"},
			"graph_extraction_config": map[string]any{"mode": "constrained"},
		}
		err := ValidateCreateIndexingPipelineRunRequest(req)
		if err == nil {
			t.Fatal("expected validation error")
		}
		if !strings.Contains(err.Error(), "not both") {
			t.Errorf("error should mention the mutually exclusive keys: %v", err)
		}
		if !errors.Is(err, ErrValidation) {
			t.Fatalf("error should unwrap to ErrValidation: %v", err)
		}
	})

	t.Run("null graph_extraction alias alongside canonical key", func(t *testing.T) {
		req := valid
		req.Parameters = map[string]any{
			"embedding_model_id":      "embed-model",
			"graph_extraction":        nil,
			"graph_extraction_config": map[string]any{"mode": "constrained"},
		}
		if err := ValidateCreateIndexingPipelineRunRequest(req); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})
}

func TestValidateGraphExtractionConfig(t *testing.T) {
	tests := []struct {
		name    string
		params  map[string]any
		wantErr string
	}{
		{name: "absent"},
		{name: "constrained", params: map[string]any{"graph_extraction_config": map[string]any{"mode": "constrained"}}},
		{name: "mode defaults to constrained", params: map[string]any{"graph_extraction_config": map[string]any{}}},
		{name: "constrained with free-mode setting", params: map[string]any{
			"graph_extraction_config": map[string]any{"mode": "constrained", "max_entities_per_chunk": 2},
		}, wantErr: "max_entities_per_chunk is not allowed in constrained mode"},
		{name: "constrained with unknown key", params: map[string]any{
			"graph_extraction_config": map[string]any{"mode": "constrained", "other": true},
		}, wantErr: "other is not allowed in constrained mode"},
		{name: "free with limits", params: map[string]any{"graph_extraction_config": map[string]any{
			"mode": "free", "max_entities_per_chunk": float64(8), "max_relationships_per_chunk": 4,
		}}},
		{name: "free as JSON string", params: map[string]any{
			"graph_extraction_config": `{"mode":"free","max_entities_per_chunk":2,"max_relationships_per_chunk":1}`,
		}},
		{name: "pattern setting name", params: map[string]any{"graph_extraction": map[string]any{"mode": "constrained"}}},
		{name: "unknown mode", params: map[string]any{"graph_extraction_config": map[string]any{"mode": "auto"}}, wantErr: "must be 'constrained' or 'free'"},
		{name: "mode not a string", params: map[string]any{"graph_extraction_config": map[string]any{"mode": 1}}, wantErr: "mode must be a string"},
		{name: "config not an object", params: map[string]any{"graph_extraction_config": []any{"constrained"}}, wantErr: "must be an object"},
		{name: "config is the JSON null string", params: map[string]any{"graph_extraction_config": "null"}, wantErr: "must be an object"},
		{name: "config is a JSON string", params: map[string]any{"graph_extraction_config": `"constrained"`}, wantErr: "must be an object"},
		{name: "free missing entity limit", params: map[string]any{"graph_extraction_config": map[string]any{
			"mode": "free", "max_relationships_per_chunk": 4,
		}}, wantErr: "max_entities_per_chunk must be a positive integer"},
		{name: "free zero relationship limit", params: map[string]any{"graph_extraction_config": map[string]any{
			"mode": "free", "max_entities_per_chunk": 4, "max_relationships_per_chunk": 0,
		}}, wantErr: "max_relationships_per_chunk must be a positive integer"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := ValidateGraphExtractionConfig(tt.params)
			if tt.wantErr == "" {
				if err != nil {
					t.Fatalf("unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tt.wantErr) {
				t.Fatalf("error = %v, want containing %q", err, tt.wantErr)
			}
			if !errors.Is(err, ErrValidation) {
				t.Fatalf("error should unwrap to ErrValidation: %v", err)
			}
		})
	}
}

func TestCreateIndexingRun(t *testing.T) {
	t.Run("prepares the effective MaaS Secret before submission", func(t *testing.T) {
		var preparedSecret string
		var gotInput *pipelines.CreatePipelineRunInput
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {
						PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline",
					},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"maas_secret_name", "embedding_model_id"}, nil
			},
			createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
			MaaSConnection: &mockMaaSConnection{
				prepareRetryFn: func(_ context.Context, namespace, secretName string) error {
					assert.Equal(t, "ns", namespace)
					preparedSecret = secretName
					return nil
				},
			},
		})

		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters: map[string]any{
				"maas_secret_name":   "  autorag-maas-generated  ",
				"embedding_model_id": "embed-model",
			},
		})

		require.NoError(t, err)
		assert.Equal(t, "autorag-maas-generated", preparedSecret)
		require.NotNil(t, gotInput)
		assert.Equal(t, "autorag-maas-generated", gotInput.RuntimeConfig.Parameters["maas_secret_name"])
	})

	t.Run("does not submit an unauthorized generated MaaS Secret", func(t *testing.T) {
		created := false
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {
						PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline",
					},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"maas_secret_name", "embedding_model_id"}, nil
			},
			createPipelineRunFn: func(context.Context, string, *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				created = true
				return nil, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
			MaaSConnection: &mockMaaSConnection{
				prepareRetryFn: func(context.Context, string, string) error {
					return ErrMaaSLifecycleRecoveryPending
				},
			},
		})

		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters: map[string]any{
				"maas_secret_name":   "autorag-maas-other-principal",
				"embedding_model_id": "embed-model",
			},
		})

		require.ErrorIs(t, err, ErrMaaSLifecycleRecoveryPending)
		assert.False(t, created)
	})

	t.Run("success", func(t *testing.T) {
		var gotInput *pipelines.CreatePipelineRunInput
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {
						PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline",
					},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{
					"chunking_method",
					"custom_pipeline_input",
					"embedding_model_id",
					"input_data_secret_name",
					"db_secret_name",
				}, nil
			},
			createPipelineRunFn: func(ctx context.Context, namespace string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		run, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters: map[string]any{
				"embedding_model_id":     "embed-model",
				"chunking_method":        "recursive",
				"input_data_secret_name": "input-secret",
				"db_secret_name":         "vector-db-secret",
				"custom_pipeline_input":  "custom-value",
				"provider_type":          "milvus",
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if run.PipelineType != constants.PipelineTypeIndexing {
			t.Errorf("pipeline type = %q", run.PipelineType)
		}
		if gotInput == nil || gotInput.RuntimeConfig == nil {
			t.Fatal("expected runtime config")
		}
		if gotInput.RuntimeConfig.Parameters["chunking_method"] != "recursive" {
			t.Errorf("chunking_method = %v", gotInput.RuntimeConfig.Parameters["chunking_method"])
		}
		if gotInput.RuntimeConfig.Parameters["db_secret_name"] != "vector-db-secret" {
			t.Errorf("db_secret_name = %v", gotInput.RuntimeConfig.Parameters["db_secret_name"])
		}
		if gotInput.RuntimeConfig.Parameters["custom_pipeline_input"] != "custom-value" {
			t.Errorf("custom_pipeline_input = %v", gotInput.RuntimeConfig.Parameters["custom_pipeline_input"])
		}
		if _, found := gotInput.RuntimeConfig.Parameters["provider_type"]; found {
			t.Error("provider_type should not be submitted to Pipeline Server")
		}
		if disabled := gotInput.PluginsInput["mlflow"]["disabled"]; disabled != true {
			t.Errorf("mlflow plugin disabled = %v, want true", disabled)
		}
	})

	t.Run("forwards the graph_extraction setting under the canonical input name", func(t *testing.T) {
		var gotInput *pipelines.CreatePipelineRunInput
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {
						PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline",
					},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"embedding_model_id", "graph_extraction_config"}, nil
			},
			createPipelineRunFn: func(ctx context.Context, namespace string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				gotInput = input
				return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		setting := map[string]any{"mode": "constrained"}
		run, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters: map[string]any{
				"embedding_model_id": "embed-model",
				"graph_extraction":   setting,
			},
		})
		if err != nil {
			t.Fatal(err)
		}
		if run.PipelineType != constants.PipelineTypeIndexing {
			t.Errorf("pipeline type = %q", run.PipelineType)
		}
		if gotInput == nil || gotInput.RuntimeConfig == nil {
			t.Fatal("expected runtime config")
		}
		if got, ok := gotInput.RuntimeConfig.Parameters["graph_extraction_config"].(map[string]any); !ok || !reflect.DeepEqual(got, setting) {
			t.Errorf("graph_extraction_config = %v, want the alias value forwarded under the canonical name", gotInput.RuntimeConfig.Parameters["graph_extraction_config"])
		}
		if _, found := gotInput.RuntimeConfig.Parameters["graph_extraction"]; found {
			t.Error("graph_extraction should not be submitted to Pipeline Server under the setting name")
		}
	})

	t.Run("drops the graph_extraction setting when the pipeline declares neither name", func(t *testing.T) {
		created := false
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"chunk_size"}, nil
			},
			createPipelineRunFn: func(context.Context, string, *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				created = true
				return nil, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters:  map[string]any{"graph_extraction": map[string]any{"mode": "constrained"}},
		})
		if !errors.Is(err, ErrValidation) {
			t.Fatalf("expected validation error, got %v", err)
		}
		if created {
			t.Error("CreatePipelineRun should not be called")
		}
	})

	t.Run("ignores a null graph_extraction alias beside a canonical configuration", func(t *testing.T) {
		// Map iteration order decides which of the two names writes last, so
		// repeat the request: the canonical configuration must survive every
		// iteration, never the null alias.
		setting := map[string]any{"mode": "constrained"}
		for i := 0; i < 20; i++ {
			var gotParameters map[string]any
			mock := &mockPipelinesService{
				discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
					return map[string]*pipelines.DiscoveredPipeline{
						constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
					}, nil
				},
				getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
					return []string{"embedding_model_id", "graph_extraction_config"}, nil
				},
				createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
					gotParameters = input.RuntimeConfig.Parameters
					return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
				},
			}
			repo := NewPipelinesRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), mock, PipelinesRepositoryConfig{
				IndexingPipelineName: "documents-indexing-pipeline",
			})

			if _, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
				DisplayName: "index-run",
				Parameters: map[string]any{
					"embedding_model_id":      "embed-model",
					"graph_extraction":        nil,
					"graph_extraction_config": setting,
				},
			}); err != nil {
				t.Fatal(err)
			}
			if got, ok := gotParameters["graph_extraction_config"].(map[string]any); !ok || !reflect.DeepEqual(got, setting) {
				t.Fatalf("iteration %d: graph_extraction_config = %v, want the canonical configuration (never null)", i, gotParameters["graph_extraction_config"])
			}
		}
	})

	t.Run("ignores a null canonical configuration beside a graph_extraction alias", func(t *testing.T) {
		setting := map[string]any{"mode": "constrained"}
		for i := 0; i < 20; i++ {
			var gotParameters map[string]any
			mock := &mockPipelinesService{
				discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
					return map[string]*pipelines.DiscoveredPipeline{
						constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
					}, nil
				},
				getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
					return []string{"embedding_model_id", "graph_extraction_config"}, nil
				},
				createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
					gotParameters = input.RuntimeConfig.Parameters
					return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
				},
			}
			repo := NewPipelinesRepository(slog.New(slog.NewTextHandler(io.Discard, nil)), mock, PipelinesRepositoryConfig{
				IndexingPipelineName: "documents-indexing-pipeline",
			})

			if _, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
				DisplayName: "index-run",
				Parameters: map[string]any{
					"embedding_model_id":      "embed-model",
					"graph_extraction":        setting,
					"graph_extraction_config": nil,
				},
			}); err != nil {
				t.Fatal(err)
			}
			if got, ok := gotParameters["graph_extraction_config"].(map[string]any); !ok || !reflect.DeepEqual(got, setting) {
				t.Fatalf("iteration %d: graph_extraction_config = %v, want the alias value forwarded under the canonical name (never null)", i, gotParameters["graph_extraction_config"])
			}
		}
	})

	t.Run("bounds the dropped-parameter log entry", func(t *testing.T) {
		var logBuf strings.Builder
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"chunk_size"}, nil
			},
			createPipelineRunFn: func(context.Context, string, *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				return &pipelines.PipelineRun{RunID: "idx-run", State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.New(slog.NewTextHandler(&logBuf, nil)), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		// 15 unsupported names of 148 runes each; the zero-padded prefixes
		// keep the sorted order stable so the first 10 listed are 00–09.
		parameters := map[string]any{"chunk_size": 512}
		for i := 0; i < 15; i++ {
			parameters[fmt.Sprintf("%02d%s", i, strings.Repeat("x", 148))] = "value"
		}
		if _, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters:  parameters,
		}); err != nil {
			t.Fatal(err)
		}

		log := logBuf.String()
		if !strings.Contains(log, "dropped_count=15") {
			t.Errorf("log should carry the full dropped count: %s", log)
		}
		value := log[strings.Index(log, "dropped_names=")+len("dropped_names="):]
		if newline := strings.IndexByte(value, '\n'); newline >= 0 {
			value = value[:newline]
		}
		// The text handler quotes values containing commas/spaces.
		value = strings.Trim(value, "\"")
		names := strings.Split(value, ", ")
		if len(names) != 10 {
			t.Errorf("listed dropped names = %d, want the capped 10", len(names))
		}
		for _, name := range names {
			if runeLen := len([]rune(name)); runeLen != 100 {
				t.Errorf("listed name %q has %d runes, want the truncated 100", name, runeLen)
			}
		}
		if !strings.Contains(value, "00"+strings.Repeat("x", 98)) {
			t.Errorf("sorted listing should start with the first dropped name: %s", value)
		}
		if strings.Contains(value, "10"+strings.Repeat("x", 98)) {
			t.Errorf("sorted listing should not include the 11th dropped name: %s", value)
		}
	})

	t.Run("rejects a request with no supported parameters", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return []string{"chunk_size"}, nil
			},
			createPipelineRunFn: func(context.Context, string, *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				t.Fatal("CreatePipelineRun should not be called")
				return nil, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters:  map[string]any{"provider_type": "milvus"},
		})
		if !errors.Is(err, ErrValidation) {
			t.Fatalf("expected validation error, got %v", err)
		}
	})

	t.Run("uses the refreshed version schema", func(t *testing.T) {
		discoveryCalls := 0
		createdParameters := make([]map[string]any, 0, 2)
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				versionID := "idx-vid-v1"
				if discoveryCalls > 0 {
					versionID = "idx-vid-v2"
				}
				discoveryCalls++
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: versionID},
				}, nil
			},
			getPipelineInputParametersFn: func(_ context.Context, _ string, _ string, versionID string) ([]string, error) {
				if versionID == "idx-vid-v1" {
					return []string{"removed_pipeline_input"}, nil
				}
				return []string{"new_pipeline_input"}, nil
			},
			createPipelineRunFn: func(_ context.Context, _ string, input *pipelines.CreatePipelineRunInput) (*pipelines.PipelineRun, error) {
				createdParameters = append(createdParameters, input.RuntimeConfig.Parameters)
				return &pipelines.PipelineRun{RunID: "idx-run", DisplayName: input.DisplayName, State: "PENDING"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		for _, parameters := range []map[string]any{
			{"removed_pipeline_input": "old-value"},
			{"removed_pipeline_input": "stale-value", "new_pipeline_input": "new-value"},
		} {
			if _, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
				DisplayName: "index-run",
				Parameters:  parameters,
			}); err != nil {
				t.Fatal(err)
			}
		}

		if len(createdParameters) != 2 {
			t.Fatalf("created run count = %d, want 2", len(createdParameters))
		}
		if createdParameters[0]["removed_pipeline_input"] != "old-value" {
			t.Errorf("initial version parameters = %v", createdParameters[0])
		}
		if _, found := createdParameters[1]["removed_pipeline_input"]; found {
			t.Errorf("removed input was submitted after refresh: %v", createdParameters[1])
		}
		if createdParameters[1]["new_pipeline_input"] != "new-value" {
			t.Errorf("refreshed version parameters = %v", createdParameters[1])
		}
	})

	t.Run("leaves indexing unavailable when schema loading fails", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return nil, errors.New("invalid pipeline spec")
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters:  map[string]any{"embedding_model_id": "embed-model"},
		})
		if !errors.Is(err, ErrIndexingPipelineUnavailable) {
			t.Fatalf("expected indexing pipeline unavailable, got %v", err)
		}
	})

	t.Run("indexing pipeline missing", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeAutoRAG: {PipelineID: "rag-pid", PipelineVersionID: "rag-vid"},
				}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})
		_, err := repo.CreateIndexingRun(context.Background(), "ns", models.CreateIndexingPipelineRunRequest{
			DisplayName: "index-run",
			Parameters: map[string]any{
				"embedding_model_id": "embed-model",
			},
		})
		if !errors.Is(err, ErrManagedPipelinesNotFound) {
			t.Fatalf("expected managed pipelines not found, got %v", err)
		}
	})
}

func TestListManagedPipelines(t *testing.T) {
	t.Run("returns discovered pipelines sorted by pipeline_type", func(t *testing.T) {
		schemaCalls := 0
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeIndexing: {
						PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline",
					},
					constants.PipelineTypeAutoRAG: {
						PipelineID: "rag-pid", PipelineVersionID: "rag-vid", PipelineName: "documents-rag-optimization-pipeline",
					},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				schemaCalls++
				return []string{"embedding_model_id"}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			AutoRAGPipelineName:  "documents-rag-optimization-pipeline",
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		result, err := repo.ListManagedPipelines(context.Background(), "ns")
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Pipelines) != 2 {
			t.Fatalf("len = %d, want 2", len(result.Pipelines))
		}
		// Lexicographic: autorag before indexing
		if result.Pipelines[0].PipelineType != constants.PipelineTypeAutoRAG {
			t.Errorf("pipelines[0].PipelineType = %q, want %q", result.Pipelines[0].PipelineType, constants.PipelineTypeAutoRAG)
		}
		if result.Pipelines[1].PipelineType != constants.PipelineTypeIndexing {
			t.Errorf("pipelines[1].PipelineType = %q, want %q", result.Pipelines[1].PipelineType, constants.PipelineTypeIndexing)
		}
		if schemaCalls != 1 {
			t.Errorf("input schema calls = %d, want 1", schemaCalls)
		}
	})

	t.Run("omits soft-missing pipelines", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeAutoRAG:  nil,
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid", PipelineName: "documents-indexing-pipeline"},
				}, nil
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		result, err := repo.ListManagedPipelines(context.Background(), "ns")
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Pipelines) != 1 {
			t.Fatalf("len = %d, want 1", len(result.Pipelines))
		}
		if result.Pipelines[0].PipelineType != constants.PipelineTypeIndexing {
			t.Errorf("PipelineType = %q", result.Pipelines[0].PipelineType)
		}
	})

	t.Run("omits indexing when its input schema is unavailable", func(t *testing.T) {
		mock := &mockPipelinesService{
			discoverNamedPipelinesFn: func(context.Context, string, string, map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
				return map[string]*pipelines.DiscoveredPipeline{
					constants.PipelineTypeAutoRAG:  {PipelineID: "rag-pid", PipelineVersionID: "rag-vid"},
					constants.PipelineTypeIndexing: {PipelineID: "idx-pid", PipelineVersionID: "idx-vid"},
				}, nil
			},
			getPipelineInputParametersFn: func(context.Context, string, string, string) ([]string, error) {
				return nil, errors.New("invalid pipeline spec")
			},
		}
		repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
			AutoRAGPipelineName:  "documents-rag-optimization-pipeline",
			IndexingPipelineName: "documents-indexing-pipeline",
		})

		result, err := repo.ListManagedPipelines(context.Background(), "ns")
		if err != nil {
			t.Fatal(err)
		}
		if len(result.Pipelines) != 1 || result.Pipelines[0].PipelineType != constants.PipelineTypeAutoRAG {
			t.Fatalf("pipelines = %+v, want only AutoRAG", result.Pipelines)
		}
	})
}

func TestDiscoverNamedPipelines_PassesCorrectDefinition(t *testing.T) {
	var gotDefs map[string]string
	var gotVersion string
	mock := &mockPipelinesService{
		discoverNamedPipelinesFn: func(ctx context.Context, namespace, defaultVersion string, definitions map[string]string) (map[string]*pipelines.DiscoveredPipeline, error) {
			gotDefs = definitions
			gotVersion = defaultVersion
			return map[string]*pipelines.DiscoveredPipeline{}, nil
		},
	}
	repo := NewPipelinesRepository(slog.Default(), mock, PipelinesRepositoryConfig{
		AutoRAGPipelineName:    "my-rag-pipe",
		IndexingPipelineName:   "documents-indexing-pipeline",
		DefaultPipelineVersion: "2.0",
	})

	_, err := repo.DiscoverNamedPipelines(context.Background(), "ns")
	if err != nil {
		t.Fatal(err)
	}
	if gotDefs[constants.PipelineTypeAutoRAG] != "my-rag-pipe" {
		t.Errorf("autorag definition = %q", gotDefs[constants.PipelineTypeAutoRAG])
	}
	if gotDefs[constants.PipelineTypeIndexing] != "documents-indexing-pipeline" {
		t.Errorf("indexing definition = %q", gotDefs[constants.PipelineTypeIndexing])
	}
	if len(gotDefs) != 2 {
		t.Errorf("expected exactly 2 definitions, got %d", len(gotDefs))
	}
	if gotVersion != "2.0" {
		t.Errorf("version = %q", gotVersion)
	}
}

func TestNewPipelinesRepository_PipelineVersion(t *testing.T) {
	repo := NewPipelinesRepository(slog.Default(), &mockPipelinesService{}, PipelinesRepositoryConfig{})
	if repo.config.DefaultPipelineVersion != "" {
		t.Errorf("got %q, want empty for newest version selection", repo.config.DefaultPipelineVersion)
	}

	repo2 := NewPipelinesRepository(slog.Default(), &mockPipelinesService{}, PipelinesRepositoryConfig{DefaultPipelineVersion: "custom"})
	if repo2.config.DefaultPipelineVersion != "custom" {
		t.Errorf("should preserve explicit version, got %q", repo2.config.DefaultPipelineVersion)
	}
}
