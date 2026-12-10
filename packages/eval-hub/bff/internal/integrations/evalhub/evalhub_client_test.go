package evalhub

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func weightPtr(f float64) *float64 { return &f }

func TestEvalHubClient_HealthCheck(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/health", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(HealthResponse{Status: "healthy"})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	resp, err := client.HealthCheck(context.Background(), "my-ns")

	require.NoError(t, err)
	assert.Equal(t, "healthy", resp.Status)
}

func TestNewEvalHubClientWithTransport_PreservesTLSServiceName(t *testing.T) {
	var baseTransport *http.Transport
	client := NewEvalHubClientWithTransport(
		"https://evalhub.test-ns.svc.cluster.local:8443",
		"",
		false,
		nil,
		"/api/v1",
		func(base http.RoundTripper) http.RoundTripper {
			var ok bool
			baseTransport, ok = base.(*http.Transport)
			require.True(t, ok)
			return base
		},
	)

	require.NotNil(t, client)
	require.NotNil(t, baseTransport)
	require.NotNil(t, baseTransport.TLSClientConfig)
	assert.Equal(t, "evalhub.test-ns.svc.cluster.local", baseTransport.TLSClientConfig.ServerName)
	assert.False(t, baseTransport.TLSClientConfig.InsecureSkipVerify)
}

func TestEvalHubClient_HealthCheck_RequiresNamespace(t *testing.T) {
	client := NewEvalHubClient("http://example.invalid", "", false, nil, "/api/v1")
	_, err := client.HealthCheck(context.Background(), "")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_HealthCheck_ServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("internal error"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.HealthCheck(context.Background(), "my-ns")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInternalError, ehErr.Code)
}

func TestProviderK8sRuntimeUnmarshalJSONSupportsEvalHubResourceFields(t *testing.T) {
	var response ProvidersResponse
	err := json.Unmarshal([]byte(`{
		"items": [{
			"name": "lm-evaluation-harness",
			"runtime": {
				"k8s": {
					"Image": "registry.example.com/evaluator:latest",
					"CPURequest": "100m",
					"MemoryRequest": "128Mi",
					"CPULimit": "500m",
					"MemoryLimit": "4Gi"
				}
			}
		}]
	}`), &response)
	require.NoError(t, err)
	require.Len(t, response.Items, 1)
	require.NotNil(t, response.Items[0].Runtime)
	require.NotNil(t, response.Items[0].Runtime.K8s)

	runtime := response.Items[0].Runtime.K8s
	assert.Equal(t, "100m", runtime.CPURequest)
	assert.Equal(t, "128Mi", runtime.MemoryRequest)
	assert.Equal(t, "500m", runtime.CPULimit)
	assert.Equal(t, "4Gi", runtime.MemoryLimit)

	payload, err := json.Marshal(runtime)
	require.NoError(t, err)
	assert.JSONEq(t, `{
		"image": "registry.example.com/evaluator:latest",
		"cpu_request": "100m",
		"memory_request": "128Mi",
		"cpu_limit": "500m",
		"memory_limit": "4Gi"
	}`, string(payload))
}

func TestEvalHubClient_ListEvaluationJobs(t *testing.T) {
	resp := EvaluationJobsResponse{
		TotalCount: 2,
		Limit:      50,
		Items: []EvaluationJob{
			{
				Resource:   JobResource{ID: "job-1", CreatedAt: "2026-02-20T10:00:00Z"},
				Status:     JobStatus{State: "completed"},
				Model:      JobModel{Name: "test-model"},
				Benchmarks: []JobBenchmark{{ID: "arc_easy", ProviderID: "lm_evaluation_harness"}},
			},
			{
				Resource:   JobResource{ID: "job-2", CreatedAt: "2026-02-24T08:00:00Z"},
				Status:     JobStatus{State: "running"},
				Model:      JobModel{Name: "test-model-2"},
				Benchmarks: []JobBenchmark{{ID: "hellaswag", ProviderID: "lm_evaluation_harness"}},
			},
		},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs", r.URL.Path)
		assert.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		assert.Equal(t, "0", r.URL.Query().Get("offset"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.Len(t, result.Items, 2)
	assert.Equal(t, 2, result.TotalCount)
	assert.False(t, result.Truncated)
	assert.Equal(t, "job-1", result.Items[0].Resource.ID)
	assert.Equal(t, "completed", result.Items[0].Status.State)
	assert.Equal(t, "test-model", result.Items[0].Model.Name)
}

func TestEvalHubClient_GetEvaluationJob_DecodesNonNumericMetricsAndArtifacts(t *testing.T) {
	// Real EvalHub API shape per the published spec: metric values may be a
	// scalar, list, or object, and artifacts is a map of artifact name to
	// location/info (live keys are evalhub.eval_card and evalhub.env_card).
	jobJSON := `{
		"resource": {"id": "job-1", "created_at": "2026-02-20T10:00:00Z"},
		"status": {"state": "completed"},
		"results": {
			"benchmarks": [
				{
					"id": "harmful_request_refusal",
					"provider_id": "safety_eval_suite",
					"metrics": {
						"refusal_rate": 0.95,
						"verdicts": ["safe", "unsafe", "safe"],
						"latency_ms": {"p50": 120, "p99": 340},
						"total_tokens": 9007199254740993
					},
					"artifacts": {
						"evalhub.eval_card": "evalcards/job-1-card",
						"evalhub.env_card": "envcards/job-1-env"
					},
					"test": {
						"primary_score": 0.95,
						"primary_score_metric": "refusal_rate",
						"lower_is_better": false,
						"threshold": 0.8,
						"pass": true
					}
				}
			]
		},
		"model": {"name": "test-model"}
	}`

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs/job-1", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(jobJSON))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	job, err := client.GetEvaluationJob(context.Background(), "job-1", "my-ns")

	require.NoError(t, err)
	require.Len(t, job.Results.Benchmarks, 1)

	benchmark := job.Results.Benchmarks[0]
	refusalRate, err := benchmark.Metrics["refusal_rate"].(json.Number).Float64()
	require.NoError(t, err)
	assert.InDelta(t, 0.95, refusalRate, 0.0001)
	assert.Equal(t, []any{"safe", "unsafe", "safe"}, benchmark.Metrics["verdicts"])
	assert.Equal(t, map[string]any{"p50": json.Number("120"), "p99": json.Number("340")}, benchmark.Metrics["latency_ms"])
	assert.Equal(t, map[string]any{
		"evalhub.eval_card": "evalcards/job-1-card",
		"evalhub.env_card":  "envcards/job-1-env",
	}, benchmark.Artifacts)
	require.NotNil(t, benchmark.Test)
	assert.Equal(t, "refusal_rate", benchmark.Test.PrimaryScoreMetric)
	require.NotNil(t, benchmark.Test.LowerIsBetter)
	assert.False(t, *benchmark.Test.LowerIsBetter)

	// The BFF serves the decoded job to the frontend unmodified, so the values
	// must survive a JSON round-trip. JSONEq alone cannot catch precision loss
	// (both sides parse to float64), so assert the exact literal for the
	// large integer beyond float64 precision.
	encoded, err := json.Marshal(job)
	require.NoError(t, err)
	assert.JSONEq(t, jobJSON, string(encoded))
	assert.Contains(t, string(encoded), `"total_tokens":9007199254740993`)
}

func TestDecodeJSON_RejectsTrailingData(t *testing.T) {
	tests := []struct {
		name    string
		body    string
		wantErr bool
	}{
		{name: "valid body", body: `{"status":"healthy"}`},
		{name: "valid trailing whitespace", body: "{\"status\":\"healthy\"}\n\t "},
		{name: "trailing garbage", body: `{"status":"healthy"} garbage`, wantErr: true},
		{name: "second JSON value", body: `{"status":"healthy"}{"status":"other"}`, wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			result, err := decodeJSON[HealthResponse]([]byte(tt.body))
			if tt.wantErr {
				require.Error(t, err)
				assert.Nil(t, result)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, result)
			assert.Equal(t, "healthy", result.Status)
		})
	}
}

func TestEvalHubClient_ListEvaluationJobs_FetchesAllPages(t *testing.T) {
	firstPage := EvaluationJobsResponse{
		TotalCount: 3,
		Limit:      2,
		Next:       &PaginationLink{Href: "/api/v1/evaluations/jobs?limit=2&offset=2"},
		Items: []EvaluationJob{
			{Resource: JobResource{ID: "job-1"}},
			{Resource: JobResource{ID: "job-2"}},
		},
	}
	secondPage := EvaluationJobsResponse{
		TotalCount: 3,
		Limit:      2,
		Items:      []EvaluationJob{{Resource: JobResource{ID: "job-3"}}},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Query().Get("offset") == "0" {
			_ = json.NewEncoder(w).Encode(firstPage)
			return
		}
		assert.Equal(t, "2", r.URL.Query().Get("offset"))
		_ = json.NewEncoder(w).Encode(secondPage)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	require.Len(t, result.Items, 3)
	assert.Equal(t, 3, result.TotalCount)
	assert.False(t, result.Truncated)
	assert.Equal(t, []string{"job-1", "job-2", "job-3"}, []string{
		result.Items[0].Resource.ID,
		result.Items[1].Resource.ID,
		result.Items[2].Resource.ID,
	})
}

func TestEvalHubClient_ListEvaluationJobs_TruncatesAtMaxItems(t *testing.T) {
	const upstreamTotal = 2500
	var requestCount atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offset, err := strconv.Atoi(r.URL.Query().Get("offset"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		items := make([]EvaluationJob, 0, evaluationJobsPageSize)
		for i := 0; i < evaluationJobsPageSize; i++ {
			items = append(items, EvaluationJob{Resource: JobResource{ID: fmt.Sprintf("job-%d", offset+i)}})
		}
		requestCount.Add(1)

		resp := EvaluationJobsResponse{
			TotalCount: upstreamTotal,
			Limit:      evaluationJobsPageSize,
			Next:       &PaginationLink{Href: "/api/v1/evaluations/jobs"},
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.Len(t, result.Items, evaluationJobsMaxItems)
	assert.Equal(t, upstreamTotal, result.TotalCount)
	assert.True(t, result.Truncated)
	assert.Equal(t, "job-999", result.Items[evaluationJobsMaxItems-1].Resource.ID)
	// No further pages are requested once the cap is reached.
	assert.Equal(t, evaluationJobsMaxItems/evaluationJobsPageSize, int(requestCount.Load()))
}

func TestEvalHubClient_ListEvaluationJobs_StopsAtPageBudget(t *testing.T) {
	// Misbehaving upstream: always signals a next page, reports total_count 0,
	// and re-serves the same items so dedup keeps the aggregate below the item
	// cap. The offset budget must terminate the loop.
	var requestCount atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offset, err := strconv.Atoi(r.URL.Query().Get("offset"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		items := make([]EvaluationJob, 0, evaluationJobsPageSize)
		for i := 0; i < evaluationJobsPageSize; i++ {
			items = append(items, EvaluationJob{Resource: JobResource{ID: fmt.Sprintf("job-%d", offset%(2*evaluationJobsPageSize)+i)}})
		}
		requestCount.Add(1)

		resp := EvaluationJobsResponse{
			TotalCount: 0,
			Limit:      evaluationJobsPageSize,
			Next:       &PaginationLink{Href: "/api/v1/evaluations/jobs"},
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.True(t, result.Truncated)
	assert.Equal(t, 0, result.TotalCount)
	// The loop stops once the offset reaches the item cap, i.e. after
	// maxItems/pageSize requests, even though every page re-serves duplicates.
	assert.Equal(t, evaluationJobsMaxItems/evaluationJobsPageSize, int(requestCount.Load()))
	assert.NotEmpty(t, result.Items)
}

func TestEvalHubClient_ListEvaluationJobs_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	_, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_ListEvaluationJobs_WithParams(t *testing.T) {
	resp := EvaluationJobsResponse{
		TotalCount: 1,
		Limit:      10,
		Items: []EvaluationJob{
			{
				Resource: JobResource{ID: "job-1", CreatedAt: "2026-02-20T10:00:00Z"},
				Status:   JobStatus{State: "completed"},
				Model:    JobModel{Name: "test-model"},
			},
		},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "10", r.URL.Query().Get("limit"))
		assert.Equal(t, "5", r.URL.Query().Get("offset"))
		assert.Equal(t, "completed", r.URL.Query().Get("status"))
		assert.Equal(t, "test", r.URL.Query().Get("name"))
		assert.Equal(t, "safety", r.URL.Query().Get("tags"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{
		Namespace: "my-ns",
		Limit:     "10",
		Offset:    "5",
		Status:    "completed",
		Name:      "test",
		Tags:      "safety",
	})

	require.NoError(t, err)
	assert.Len(t, result.Items, 1)
	assert.Equal(t, "job-1", result.Items[0].Resource.ID)
}

func TestEvalHubClient_ListEvaluationJobs_ServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusServiceUnavailable)
		_, _ = w.Write([]byte("service unavailable"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "test-ns"})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeServerUnavailable, ehErr.Code)
}

func TestEvalHubClient_ListCollections(t *testing.T) {
	// Mirrors the real EvalHub API shape: run count under a top-level `status`
	// object and clone lineage at the top level — not under `state`.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/collections", r.URL.Path)
		assert.Equal(t, "test-namespace", r.Header.Get("X-Tenant"))
		assert.Equal(t, "system", r.URL.Query().Get("scope"))
		assert.Equal(t, "curation_order", r.URL.Query().Get("sort_by"))
		assert.Equal(t, "agent_tools,tool_use", r.URL.Query().Get("domains"))
		assert.Equal(t, "healthcare", r.URL.Query().Get("industries"))
		assert.Equal(t, "agent", r.URL.Query().Get("evaluation_targets"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"items": [{
				"resource": {"id": "col-1", "version_counter": 3},
				"name": "Safety Suite",
				"description": "Safety benchmarks",
				"domains": ["trustworthiness"],
				"tasks": ["classification"],
				"modalities": ["text"],
				"industries": ["healthcare"],
				"evaluation_targets": ["model"],
				"curation_order": 1,
				"derived_from": "curated-suite",
				"pinned_order": 1,
				"status": {"run_count": 2}
			}]
		}`))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{
		Namespace:         "test-namespace",
		Scope:             "system",
		SortBy:            "curation_order",
		Domains:           "agent_tools,tool_use",
		Industries:        "healthcare",
		EvaluationTargets: "agent",
	})

	require.NoError(t, err)
	assert.Len(t, result.Items, 1)
	assert.Equal(t, "col-1", result.Items[0].Resource.ID)
	assert.Equal(t, "Safety Suite", result.Items[0].Name)
	assert.Equal(t, 3, result.Items[0].Resource.VersionCounter)
	assert.Equal(t, []string{"trustworthiness"}, result.Items[0].Domains)
	assert.Equal(t, []string{"classification"}, result.Items[0].Tasks)
	assert.Equal(t, []string{"text"}, result.Items[0].Modalities)
	assert.Equal(t, []string{"healthcare"}, result.Items[0].Industries)
	assert.Equal(t, []string{"model"}, result.Items[0].EvaluationTargets)
	assert.Equal(t, 1, result.Items[0].CurationOrder)
	assert.Equal(t, "curated-suite", result.Items[0].DerivedFrom)
	require.NotNil(t, result.Items[0].Status)
	assert.Equal(t, 2, result.Items[0].Status.RunCount)
	assert.Equal(t, 1, result.Items[0].PinnedOrder)
}

func TestEvalHubClient_ListCollections_ParsesTopLevelDerivedFrom(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/collections", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"items": [{
				"resource": {"id": "tenant-copy"},
				"name": "Knowledge & Reasoning v1",
				"derived_from": "knowledge-reasoning-v1"
			}]
		}`))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "evalhub"})

	require.NoError(t, err)
	require.Len(t, result.Items, 1)
	assert.Equal(t, "knowledge-reasoning-v1", result.Items[0].DerivedFrom)
}

func TestEvalHubClient_ListCollections_FetchesAllPages(t *testing.T) {
	const upstreamTotal = 250

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/collections", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offsetStr := r.URL.Query().Get("offset")
		if offsetStr == "" {
			offsetStr = "0"
		}
		offset, err := strconv.Atoi(offsetStr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		remaining := upstreamTotal - offset
		if remaining > collectionsPageSize {
			remaining = collectionsPageSize
		}
		items := make([]Collection, 0, remaining)
		for i := 0; i < remaining; i++ {
			items = append(items, Collection{Resource: CollectionResource{ID: fmt.Sprintf("col-%d", offset+i)}})
		}

		resp := CollectionsResponse{
			TotalCount: upstreamTotal,
			Limit:      collectionsPageSize,
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	require.Len(t, result.Items, upstreamTotal)
	assert.Equal(t, upstreamTotal, result.TotalCount)
	assert.Equal(t, upstreamTotal, result.Limit)
	assert.False(t, result.Truncated)
	assert.Equal(t, "col-0", result.Items[0].Resource.ID)
	assert.Equal(t, "col-249", result.Items[upstreamTotal-1].Resource.ID)
}

func TestEvalHubClient_ListCollections_TruncatesAtMaxItems(t *testing.T) {
	const upstreamTotal = 2500
	var requestCount atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offsetStr := r.URL.Query().Get("offset")
		if offsetStr == "" {
			offsetStr = "0"
		}
		offset, err := strconv.Atoi(offsetStr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		items := make([]Collection, 0, collectionsPageSize)
		for i := 0; i < collectionsPageSize; i++ {
			items = append(items, Collection{Resource: CollectionResource{ID: fmt.Sprintf("col-%d", offset+i)}})
		}
		requestCount.Add(1)

		resp := CollectionsResponse{
			TotalCount: upstreamTotal,
			Limit:      collectionsPageSize,
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.Len(t, result.Items, collectionsMaxItems)
	assert.Equal(t, upstreamTotal, result.TotalCount)
	assert.Equal(t, collectionsMaxItems, result.Limit)
	assert.True(t, result.Truncated)
	assert.Equal(t, "col-999", result.Items[collectionsMaxItems-1].Resource.ID)
	// No further pages are requested once the cap is reached.
	assert.Equal(t, collectionsMaxItems/collectionsPageSize, int(requestCount.Load()))
}

func TestEvalHubClient_ListCollections_TruncatesCompletionPastMaxItems(t *testing.T) {
	// The upstream clamps the requested page size to 70, which does not divide the
	// item cap, and reports a total just above it: the total-count completion fires
	// with the aggregate past the cap, so the completion branch must enforce it.
	const pageSize = 70
	const upstreamTotal = 15 * pageSize
	var requestCount atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offsetStr := r.URL.Query().Get("offset")
		if offsetStr == "" {
			offsetStr = "0"
		}
		offset, err := strconv.Atoi(offsetStr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		remaining := upstreamTotal - offset
		if remaining > pageSize {
			remaining = pageSize
		}
		items := make([]Collection, 0, remaining)
		for i := 0; i < remaining; i++ {
			items = append(items, Collection{Resource: CollectionResource{ID: fmt.Sprintf("col-%d", offset+i)}})
		}
		requestCount.Add(1)

		resp := CollectionsResponse{
			TotalCount: upstreamTotal,
			Limit:      pageSize,
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.Len(t, result.Items, collectionsMaxItems)
	assert.Equal(t, upstreamTotal, result.TotalCount)
	assert.Equal(t, collectionsMaxItems, result.Limit)
	assert.True(t, result.Truncated)
	assert.Equal(t, "col-999", result.Items[collectionsMaxItems-1].Resource.ID)
	// Every upstream page is fetched because the aggregate only completes on the
	// final page.
	assert.Equal(t, upstreamTotal/pageSize, int(requestCount.Load()))
}

func TestEvalHubClient_ListCollections_StopsAtPageBudget(t *testing.T) {
	// Misbehaving upstream: reports total_count 0 and re-serves the same items so dedup
	// keeps the aggregate below the item cap. The offset budget must terminate the loop.
	var requestCount atomic.Int32

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "100", r.URL.Query().Get("limit"))
		offsetStr := r.URL.Query().Get("offset")
		if offsetStr == "" {
			offsetStr = "0"
		}
		offset, err := strconv.Atoi(offsetStr)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}

		items := make([]Collection, 0, collectionsPageSize)
		for i := 0; i < collectionsPageSize; i++ {
			items = append(items, Collection{
				Resource: CollectionResource{ID: fmt.Sprintf("col-%d", offset%(2*collectionsPageSize)+i)},
			})
		}
		requestCount.Add(1)

		resp := CollectionsResponse{
			TotalCount: 0,
			Limit:      collectionsPageSize,
			Items:      items,
		}
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(resp)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "my-ns"})

	require.NoError(t, err)
	assert.True(t, result.Truncated)
	assert.Equal(t, 0, result.TotalCount)
	assert.Equal(t, len(result.Items), result.Limit)
	// The loop stops once the offset reaches the item cap, i.e. after
	// maxItems/pageSize requests, even though every page re-serves duplicates.
	assert.Equal(t, collectionsMaxItems/collectionsPageSize, int(requestCount.Load()))
	assert.NotEmpty(t, result.Items)
}

func TestEvalHubClient_ListCollections_WithParams(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/collections", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "10", r.URL.Query().Get("limit"))
		assert.Equal(t, "5", r.URL.Query().Get("offset"))
		assert.Equal(t, "tenant", r.URL.Query().Get("scope"))
		assert.Equal(t, "curation_order", r.URL.Query().Get("sort_by"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(CollectionsResponse{
			TotalCount: 1,
			Limit:      10,
			Items:      []Collection{{Resource: CollectionResource{ID: "col-1"}}},
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{
		Namespace: "my-ns",
		Limit:     "10",
		Offset:    "5",
		Scope:     "tenant",
		SortBy:    "curation_order",
	})

	require.NoError(t, err)
	assert.Len(t, result.Items, 1)
	assert.Equal(t, "col-1", result.Items[0].Resource.ID)
	assert.False(t, result.Truncated)
}

// An explicitly supplied offset=0 (with no limit) must select single-page mode and
// be forwarded to the upstream as-is, not trigger fetch-all aggregation.
func TestEvalHubClient_ListCollections_ExplicitZeroOffsetIsSinglePage(t *testing.T) {
	var requestCount atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		requestCount.Add(1)
		assert.Equal(t, "0", r.URL.Query().Get("offset"))
		assert.Empty(t, r.URL.Query().Get("limit"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(CollectionsResponse{
			TotalCount: 5,
			Items:      []Collection{{Resource: CollectionResource{ID: "col-1"}}},
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{
		Namespace: "my-ns",
		Offset:    "0",
	})

	require.NoError(t, err)
	assert.Len(t, result.Items, 1)
	assert.False(t, result.Truncated)
	assert.Equal(t, int32(1), requestCount.Load())
}

func TestEvalHubClient_CreateCollectionGeneration(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/generation", r.URL.Path)
		assert.Equal(t, "test-namespace", r.Header.Get("X-Tenant"))
		assert.Equal(t, "application/json", r.Header.Get("Content-Type"))

		body, err := io.ReadAll(r.Body)
		if !assert.NoError(t, err) {
			http.Error(w, "invalid request body", http.StatusBadRequest)
			return
		}
		assert.NotContains(t, string(body), "collection_name")
		assert.NotContains(t, string(body), "collection_description")
		var request CreateCollectionGenerationRequest
		if !assert.NoError(t, json.Unmarshal(body, &request)) {
			http.Error(w, "invalid request JSON", http.StatusBadRequest)
			return
		}
		assert.Equal(t, "Build a reasoning collection", request.EvaluationGoal)
		assert.Equal(t, "generator", request.Model.Name)
		assert.Equal(t, "https://models.example.com/v1", request.Model.URL)
		require.NotNil(t, request.MaxBenchmarks)
		assert.Equal(t, 100, *request.MaxBenchmarks)
		if !assert.NotNil(t, request.Model.Auth) {
			http.Error(w, "missing model auth", http.StatusBadRequest)
			return
		}
		assert.Equal(t, "model-secret", request.Model.Auth.SecretRef)

		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusAccepted)
		_, _ = w.Write([]byte(`{
			"resource": {"id":"generation-001","tenant":"test-namespace","owner":"user@example.com","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},
			"request": {"evaluation_goal":"Build a reasoning collection","model":{"name":"generator","url":"https://models.example.com/v1"},"max_benchmarks":100,"strictness":"moderate","generation_effort":"standard"},
			"status": {"state":"pending"}
		}`))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	maxBenchmarks := 100
	result, err := client.CreateCollectionGeneration(context.Background(), "test-namespace", CreateCollectionGenerationRequest{
		EvaluationGoal: "Build a reasoning collection",
		Model:          JobModel{Name: "generator", URL: "https://models.example.com/v1", Auth: &ModelAuth{SecretRef: "model-secret"}},
		MaxBenchmarks:  &maxBenchmarks,
	})

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, "generation-001", result.Resource.ID)
	assert.Equal(t, "pending", result.Status.State)
	assert.Equal(t, 100, result.Request.MaxBenchmarks)
}

func TestEvalHubClient_GetCollectionGeneration(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodGet, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/generation/generation-001", r.URL.Path)
		assert.Equal(t, "test-namespace", r.Header.Get("X-Tenant"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"resource": {"id":"generation-001","tenant":"test-namespace","owner":"user@example.com","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T00:00:00Z"},
			"request": {"evaluation_goal":"Build a reasoning collection","model":{"name":"generator","url":"https://models.example.com/v1"},"max_benchmarks":12,"strictness":"moderate","generation_effort":"standard"},
			"status": {"state":"completed"},
			"result": {"collection":{"name":"Reasoning","benchmarks":[{"id":"arc_challenge","provider_id":"lm_evaluation_harness"}]},"yaml":"name: Reasoning","rationale":"A rationale","explanation":{"selected_benchmarks":[{"provider_id":"lm_evaluation_harness","id":"arc_challenge","reason":"Tests reasoning"}],"rejected_benchmarks":[]},"actions":[]}
		}`))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.GetCollectionGeneration(context.Background(), "generation-001", "test-namespace")

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, "completed", result.Status.State)
	assert.JSONEq(t, `{"collection":{"name":"Reasoning","benchmarks":[{"id":"arc_challenge","provider_id":"lm_evaluation_harness"}]},"yaml":"name: Reasoning","rationale":"A rationale","explanation":{"selected_benchmarks":[{"provider_id":"lm_evaluation_harness","id":"arc_challenge","reason":"Tests reasoning"}],"rejected_benchmarks":[]},"actions":[]}`, string(result.Result))
}

func TestEvalHubClient_DeleteCollectionGeneration(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodDelete, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/generation/generation-001", r.URL.Path)
		assert.Equal(t, "test-namespace", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	require.NoError(t, client.DeleteCollectionGeneration(context.Background(), "generation-001", "test-namespace"))
}

func TestEvalHubClient_DeleteCollectionGenerationPreservesNotFound(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, `{"message":"generation expired"}`, http.StatusNotFound)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	err := client.DeleteCollectionGeneration(context.Background(), "generation-expired", "test-namespace")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeNotFound, ehErr.Code)
	assert.Equal(t, http.StatusNotFound, ehErr.StatusCode)
}

func TestEvalHubClient_DeleteCollection(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodDelete, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/collection-001", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusNoContent)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	err := client.DeleteCollection(context.Background(), "collection-001", "my-ns")

	require.NoError(t, err)
}

func TestEvalHubClient_DeleteCollection_RejectsOversizedResponse(t *testing.T) {
	oversizedBody := strings.Repeat("x", maxGetResponseSize+1)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(oversizedBody))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	err := client.DeleteCollection(context.Background(), "collection-001", "my-ns")

	require.Error(t, err)
	assert.Contains(t, err.Error(), "exceeds maximum allowed size")
}

func TestEvalHubClient_PatchCollection(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPatch, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/collection-001", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "application/json", r.Header.Get("Content-Type"))

		var operations []CollectionPatchOperation
		require.NoError(t, json.NewDecoder(r.Body).Decode(&operations))
		assert.Equal(t, []CollectionPatchOperation{{
			Op: "replace", Path: "/name", Value: json.RawMessage(`"Updated suite"`),
		}}, operations)

		w.Header().Set("Content-Type", "application/json")
		require.NoError(t, json.NewEncoder(w).Encode(Collection{
			Resource: CollectionResource{ID: "collection-001"},
			Name:     "Updated suite",
		}))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.PatchCollection(context.Background(), "collection-001", "my-ns", []CollectionPatchOperation{{
		Op: "replace", Path: "/name", Value: json.RawMessage(`"Updated suite"`),
	}})

	require.NoError(t, err)
	assert.Equal(t, "Updated suite", result.Name)
}

func TestEvalHubClient_PatchCollection_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	_, err := client.PatchCollection(context.Background(), "collection-001", "", nil)

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_DeleteCollection_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	err := client.DeleteCollection(context.Background(), "collection-001", "")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_ListCollections_EmptyItems(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.Header().Set("Content-Type", "application/json")
		if _, err := w.Write([]byte(`{}`)); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
		}
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "test-ns"})

	require.NoError(t, err)
	assert.NotNil(t, result.Items, "Items should be an empty slice, not nil")
	assert.Empty(t, result.Items)
}

func TestEvalHubClient_ListCollections_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: ""})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
	assert.NotNil(t, result.Items, "Items should be an empty slice even on error")
	assert.Empty(t, result.Items)
}

func TestEvalHubClient_ListCollections_ServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusInternalServerError)
		if _, err := w.Write([]byte("internal error")); err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
		}
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.ListCollections(context.Background(), ListCollectionsParams{Namespace: "test-ns"})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInternalError, ehErr.Code)
	assert.NotNil(t, result.Items, "Items should be an empty slice even on error")
	assert.Empty(t, result.Items)
}

func TestEvalHubClient_CreateCollection(t *testing.T) {
	request := CreateCollectionRequest{
		Name:              "My New Suite",
		Description:       "A custom suite",
		Domains:           []string{"trustworthiness"},
		Tasks:             []string{"classification"},
		Modalities:        []string{"text"},
		Industries:        []string{"technology"},
		EvaluationTargets: []string{"agent"},
		Benchmarks:        []CollectionBenchmark{{ID: "benchmark-001"}},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections", r.URL.Path)
		assert.Equal(t, "test-namespace", r.Header.Get("X-Tenant"))

		body, err := io.ReadAll(r.Body)
		if !assert.NoError(t, err) {
			return
		}
		assert.JSONEq(t, `{
			"name": "My New Suite",
			"description": "A custom suite",
			"domains": ["trustworthiness"],
			"tasks": ["classification"],
			"modalities": ["text"],
			"industries": ["technology"],
			"evaluation_targets": ["agent"],
			"benchmarks": [{"id": "benchmark-001"}]
		}`, string(body))

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(Collection{
			Resource:          CollectionResource{ID: "collection-001"},
			Name:              request.Name,
			Description:       request.Description,
			Domains:           request.Domains,
			Tasks:             request.Tasks,
			Modalities:        request.Modalities,
			Industries:        request.Industries,
			EvaluationTargets: request.EvaluationTargets,
			Benchmarks:        request.Benchmarks,
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.CreateCollection(context.Background(), "test-namespace", request)

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, "collection-001", result.Resource.ID)
	assert.Equal(t, request.Name, result.Name)
	assert.Equal(t, request.EvaluationTargets, result.EvaluationTargets)
}

func TestEvalHubClient_CreateCollection_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")

	_, err := client.CreateCollection(context.Background(), "", CreateCollectionRequest{
		Name:       "Suite",
		Benchmarks: []CollectionBenchmark{{ID: "benchmark-001"}},
	})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_CreateCollection_ServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("internal error"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.CreateCollection(context.Background(), "test-ns", CreateCollectionRequest{
		Name:       "Suite",
		Benchmarks: []CollectionBenchmark{{ID: "benchmark-001"}},
	})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInternalError, ehErr.Code)
}

func TestEvalHubClient_ConnectionError(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	_, err := client.HealthCheck(context.Background(), "my-ns")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeConnectionFailed, ehErr.Code)
}

func TestEvalHubClient_NotFoundError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte("not found"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "test-ns"})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeNotFound, ehErr.Code)
}

func TestEvalHubClient_UnauthorizedError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "test-ns", r.Header.Get("X-Tenant"))
		w.WriteHeader(http.StatusUnauthorized)
		_, _ = w.Write([]byte("unauthorized"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.ListEvaluationJobs(context.Background(), ListEvaluationJobsParams{Namespace: "test-ns"})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeUnauthorized, ehErr.Code)
}

func TestEvalHubClient_GetEvaluationJobLogs(t *testing.T) {
	logContent := "=== Job Logs ===\n[2026-03-01] Starting evaluation...\n[2026-03-01] Done.\n"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs/job-1/logs", r.URL.Path)
		assert.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "text/plain", r.Header.Get("Accept"))
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("X-Log-Truncated", "true")
		_, _ = w.Write([]byte(logContent))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{})

	require.NoError(t, err)
	assert.Equal(t, logContent, result.Logs)
	assert.True(t, result.Truncated)
}

func TestEvalHubClient_GetEvaluationJobLogs_ReadsTruncationTrailer(t *testing.T) {
	logContent := "=== Job Logs ===\n[2026-03-01] Starting evaluation...\n[2026-03-01] Done.\n"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Trailer", "X-Log-Truncated")
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(logContent))
		w.Header().Set("X-Log-Truncated", "true")
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{})

	require.NoError(t, err)
	assert.Equal(t, logContent, result.Logs)
	assert.True(t, result.Truncated)
}

func TestEvalHubClient_GetEvaluationJobLogs_WithParams(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs/job-1/logs", r.URL.Path)
		assert.Equal(t, "50", r.URL.Query().Get("tail_lines"))
		assert.Equal(t, "true", r.URL.Query().Get("timestamps"))
		assert.Equal(t, "300", r.URL.Query().Get("since_seconds"))
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte("logs"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{
		TailLines:    "50",
		Timestamps:   "true",
		SinceSeconds: "300",
	})

	require.NoError(t, err)
	assert.Equal(t, "logs", result.Logs)
	assert.False(t, result.Truncated)
}

func TestEvalHubClient_GetEvaluationJobLogs_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	_, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "", GetJobLogsParams{})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_GetEvaluationJobLogs_ServerError(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusInternalServerError)
		_, _ = w.Write([]byte("internal error"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInternalError, ehErr.Code)
}

func TestEvalHubClient_GetEvaluationJobLogs_NotFound(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write([]byte("not found"))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.GetEvaluationJobLogs(context.Background(), "nonexistent", "my-ns", GetJobLogsParams{})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeNotFound, ehErr.Code)
}

func TestEvalHubClient_GetEvaluationJobBenchmarkLogs(t *testing.T) {
	logContent := "=== Benchmark 0 Logs ===\nRunning benchmark...\nDone.\n"

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/jobs/job-1/benchmarks/0/logs", r.URL.Path)
		assert.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		assert.Equal(t, "text/plain", r.Header.Get("Accept"))
		w.Header().Set("Content-Type", "text/plain")
		w.Header().Set("X-Log-Truncated", "false")
		_, _ = w.Write([]byte(logContent))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	result, err := client.GetEvaluationJobBenchmarkLogs(context.Background(), "job-1", 0, "my-ns", GetJobLogsParams{})

	require.NoError(t, err)
	assert.Equal(t, logContent, result.Logs)
	assert.False(t, result.Truncated)
}

func TestEvalHubClient_GetEvaluationJobBenchmarkLogs_EmptyNamespace(t *testing.T) {
	client := NewEvalHubClient("http://localhost:1", "", false, nil, "/api/v1")
	_, err := client.GetEvaluationJobBenchmarkLogs(context.Background(), "job-1", 0, "", GetJobLogsParams{})

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_CreateEvaluationJob_WithCollectionBenchmarks(t *testing.T) {
	request := CreateEvaluationJobRequest{
		Name: "Collection evaluation",
		Model: JobModel{
			URL:  "http://model.example.test/v1",
			Name: "test-model",
		},
		Collection: &JobCollectionID{
			ID: "collection-001-clone",
			Benchmarks: []JobBenchmark{
				{
					ID:         "arc_challenge",
					ProviderID: "lm_evaluation_harness",
					Parameters: map[string]any{"num_few_shot": 5},
				},
			},
		},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/api/v1/evaluations/jobs", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))

		body, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		assert.JSONEq(t, `{
			"name": "Collection evaluation",
			"model": {"url": "http://model.example.test/v1", "name": "test-model"},
			"collection": {
				"id": "collection-001-clone",
				"benchmarks": [{
					"id": "arc_challenge",
					"provider_id": "lm_evaluation_harness",
					"parameters": {"num_few_shot": 5}
				}]
			}
		}`, string(body))

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(EvaluationJob{
			Resource:   JobResource{ID: "eval-job-collection"},
			Status:     JobStatus{State: "pending"},
			Results:    JobResults{},
			Model:      request.Model,
			Collection: request.Collection,
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.CreateEvaluationJob(context.Background(), "my-ns", request)

	require.NoError(t, err)
	require.NotNil(t, result.Collection)
	assert.Equal(t, "collection-001-clone", result.Collection.ID)
	require.Len(t, result.Collection.Benchmarks, 1)
	assert.Equal(t, "arc_challenge", result.Collection.Benchmarks[0].ID)
}

func TestEvalHubClient_CreateEvaluationJob_WithHardwareConfig(t *testing.T) {
	request := CreateEvaluationJobRequest{
		Name: "Hardware profile evaluation",
		Model: JobModel{
			URL:  "http://model.example.test/v1",
			Name: "test-model",
		},
		Benchmarks: []JobBenchmark{{
			ID:         "arc_challenge",
			ProviderID: "lm_evaluation_harness",
		}},
		HardwareConfig: &HardwareConfig{HardwareProfileName: "gpu-small"},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		assert.JSONEq(t, `{
			"name": "Hardware profile evaluation",
			"model": {"url": "http://model.example.test/v1", "name": "test-model"},
			"benchmarks": [{
				"id": "arc_challenge",
				"provider_id": "lm_evaluation_harness"
			}],
			"hardware_config": {"hardware_profile_name": "gpu-small"}
		}`, string(body))

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(EvaluationJob{
			Resource: JobResource{ID: "job-1"},
			Status:   JobStatus{State: "pending"},
			Results:  JobResults{},
			Model:    request.Model,
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	_, err := client.CreateEvaluationJob(context.Background(), "my-ns", request)

	require.NoError(t, err)
}

func TestEvalHubClient_CreateEvaluationJob_WithDeprecatedQueueObject(t *testing.T) {
	request := CreateEvaluationJobRequest{
		Name: "Legacy queue evaluation",
		Model: JobModel{
			URL:  "http://model.example.test/v1",
			Name: "test-model",
		},
		Benchmarks: []JobBenchmark{{
			ID:         "arc_challenge",
			ProviderID: "lm_evaluation_harness",
		}},
		Queue: &HardwareQueueConfig{Kind: "kueue", Name: "gpu-default"},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		assert.JSONEq(t, `{
			"name": "Legacy queue evaluation",
			"model": {"url": "http://model.example.test/v1", "name": "test-model"},
			"benchmarks": [{
				"id": "arc_challenge",
				"provider_id": "lm_evaluation_harness"
			}],
			"queue": {"kind": "kueue", "name": "gpu-default"}
		}`, string(body))

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(EvaluationJob{
			Resource: JobResource{ID: "job-legacy-queue"},
			Status:   JobStatus{State: "pending"},
			Results:  JobResults{},
			Model:    request.Model,
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.CreateEvaluationJob(context.Background(), "my-ns", request)

	require.NoError(t, err)
}

func TestEvalHubClient_GetEvaluationJobLogs_RejectsOversizedResponse(t *testing.T) {
	oversizedBody := strings.Repeat("x", maxLogResponseSize+1)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(oversizedBody))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "exceeds maximum allowed size")
}

func TestEvalHubClient_CloneCollection_WithCustomMetadata(t *testing.T) {
	domains := []string{"trustworthiness", "knowledge_and_reasoning"}
	tasks := []string{"classification"}
	modalities := []string{"text"}
	industries := []string{"technology"}
	evaluationTargets := []string{"agent"}
	request := CloneCollectionRequest{
		Name:              "My Cloned Suite",
		Description:       "Custom collection settings",
		Category:          "Safety",
		Tags:              []string{"custom", "agent"},
		Domains:           &domains,
		Tasks:             &tasks,
		Modalities:        &modalities,
		Industries:        &industries,
		EvaluationTargets: &evaluationTargets,
		Custom: map[string]any{
			"source": "copy-suite",
		},
		PassCriteria: &CollectionPassCriteria{Threshold: 0.8},
		Benchmarks: []CollectionBenchmark{
			{
				ID:         "arc_challenge",
				ProviderID: "lm_evaluation_harness",
				Weight:     weightPtr(0.8),
				Parameters: map[string]any{"num_few_shot": 5},
			},
		},
	}

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/api/v1/evaluations/collections/collection-001/clones", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))

		body, err := io.ReadAll(r.Body)
		require.NoError(t, err)
		assert.JSONEq(t, `{
			"name": "My Cloned Suite",
			"description": "Custom collection settings",
			"category": "Safety",
			"tags": ["custom", "agent"],
			"domains": ["trustworthiness", "knowledge_and_reasoning"],
			"tasks": ["classification"],
			"modalities": ["text"],
			"industries": ["technology"],
			"evaluation_targets": ["agent"],
			"custom": {"source": "copy-suite"},
			"pass_criteria": {"threshold": 0.8},
			"benchmarks": [{
				"id": "arc_challenge",
				"provider_id": "lm_evaluation_harness",
				"weight": 0.8,
				"parameters": {"num_few_shot": 5}
			}]
		}`, string(body))

		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(Collection{
			Resource:          CollectionResource{ID: "collection-001-clone"},
			Name:              request.Name,
			Description:       request.Description,
			Category:          request.Category,
			Tags:              request.Tags,
			Domains:           *request.Domains,
			Tasks:             *request.Tasks,
			Modalities:        *request.Modalities,
			Industries:        *request.Industries,
			EvaluationTargets: *request.EvaluationTargets,
			Custom:            request.Custom,
			PassCriteria:      request.PassCriteria,
			Benchmarks:        request.Benchmarks,
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.CloneCollection(context.Background(), "collection-001", "my-ns", request)

	require.NoError(t, err)
	assert.Equal(t, "collection-001-clone", result.Resource.ID)
	assert.Equal(t, []string{"custom", "agent"}, result.Tags)
	assert.Equal(t, []string{"trustworthiness", "knowledge_and_reasoning"}, result.Domains)
	assert.Equal(t, []string{"classification"}, result.Tasks)
	assert.Equal(t, []string{"text"}, result.Modalities)
	assert.Equal(t, []string{"technology"}, result.Industries)
	assert.Equal(t, []string{"agent"}, result.EvaluationTargets)
}

func TestEvalHubClient_GetEvaluationJobLogs_AcceptsResponseOverUpstreamLimit(t *testing.T) {
	const upstreamMaxLogResponseSize = 50 * 1024 * 1024
	body := strings.Repeat("x", upstreamMaxLogResponseSize+1)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/plain")
		_, _ = w.Write([]byte(body))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, err := client.GetEvaluationJobLogs(context.Background(), "job-1", "my-ns", GetJobLogsParams{})

	require.NoError(t, err)
	assert.Equal(t, body, result.Logs)
}

func TestEvalHubClient_CloneCollection_PreservesMetadataFieldPresence(t *testing.T) {
	empty := []string{}
	tests := []struct {
		name          string
		request       CloneCollectionRequest
		presentFields []string
		absentFields  []string
	}{
		{
			name: "omitted metadata fields are omitted from the request",
			request: CloneCollectionRequest{
				Name: "Inherited metadata",
			},
			absentFields: []string{"domains", "tasks", "modalities", "industries", "evaluation_targets"},
		},
		{
			name: "empty metadata fields are sent to clear inherited values",
			request: CloneCollectionRequest{
				Name:              "Cleared metadata",
				Domains:           &empty,
				Tasks:             &empty,
				Modalities:        &empty,
				Industries:        &empty,
				EvaluationTargets: &empty,
			},
			presentFields: []string{"domains", "tasks", "modalities", "industries", "evaluation_targets"},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				body, err := io.ReadAll(r.Body)
				if !assert.NoError(t, err) {
					return
				}

				var payload map[string]json.RawMessage
				if !assert.NoError(t, json.Unmarshal(body, &payload)) {
					return
				}
				for _, field := range tt.presentFields {
					assert.JSONEq(t, `[]`, string(payload[field]))
				}
				for _, field := range tt.absentFields {
					assert.NotContains(t, payload, field)
				}

				w.Header().Set("Content-Type", "application/json")
				_ = json.NewEncoder(w).Encode(Collection{
					Resource: CollectionResource{ID: "collection-001-clone"},
					Name:     tt.request.Name,
				})
			}))
			defer server.Close()

			client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
			_, err := client.CloneCollection(context.Background(), "collection-001", "my-ns", tt.request)
			require.NoError(t, err)
		})
	}
}

func TestEvalHubClient_CloneCollection_RejectsOversizedResponse(t *testing.T) {
	oversizedBody := strings.Repeat("x", maxGetResponseSize+1)

	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(oversizedBody))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.CloneCollection(context.Background(), "collection-1", "my-ns", CloneCollectionRequest{})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "exceeds maximum allowed size")
}

func TestEvalHubClient_CreateEvaluationJob_RejectsOversizedResponse(t *testing.T) {
	oversizedBody := strings.Repeat("x", maxPostResponseSize+1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(oversizedBody))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	_, err := client.CreateEvaluationJob(context.Background(), "my-ns", CreateEvaluationJobRequest{})

	require.Error(t, err)
	assert.Contains(t, err.Error(), "exceeds maximum allowed size")
}

func TestEvalHubClient_CancelEvaluationJob_RejectsOversizedResponse(t *testing.T) {
	oversizedBody := strings.Repeat("x", maxDeleteResponseSize+1)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(oversizedBody))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	err := client.CancelEvaluationJob(context.Background(), "job-1", "my-ns", false)

	require.Error(t, err)
	assert.Contains(t, err.Error(), "exceeds maximum allowed size")
}

func TestEvalHubClient_GetCollection_ParsesStatus(t *testing.T) {
	// Exact shape returned by a live EvalHub instance: run count under a
	// top-level `status` object, `derived_from` top-level, no `state` key.
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/evaluations/collections/332c3b1c", r.URL.Path)
		assert.Equal(t, "tenant", r.Header.Get("X-Tenant"))
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{
			"resource": {"id": "332c3b1c", "tenant": "tenant", "owner": "cluster-admin"},
			"name": "Tool Use v1 - Oct 22, 2026, 2:42 PM",
			"derived_from": "tool-use-v1",
			"status": {"run_count": 1},
			"benchmarks": [{"id": "inspect/bfcl", "provider_id": "inspect"}]
		}`))
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	result, raw, err := client.GetCollection(context.Background(), "332c3b1c", "tenant")

	require.NoError(t, err)
	require.NotNil(t, result)
	assert.Equal(t, "tool-use-v1", result.DerivedFrom)
	require.NotNil(t, result.Status)
	assert.Equal(t, 1, result.Status.RunCount)
	assert.Contains(t, string(raw), `"derived_from": "tool-use-v1"`)
}

func TestEvalHubClient_GetInfo(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/info", r.URL.Path)
		assert.Equal(t, "my-ns", r.Header.Get("X-Tenant"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(InfoResponse{
			Version: "1.2.3",
			HardwareProfiles: []HardwareProfileInfo{
				{
					Name:              "gpu-small",
					SchedulingType:    "queue",
					QueueName:         "gpu",
					PriorityClassName: "high",
					Identifiers: []HardwareProfileIdentifier{
						{Identifier: "cpu", ResourceType: "cpu", DefaultCount: "4", MinCount: "2", MaxCount: "8"},
					},
					QueueAvailability: &QueueAvailability{Status: "active", Reason: "Ready"},
				},
				{
					Name:           "cpu-direct",
					SchedulingType: "node",
					Identifiers: []HardwareProfileIdentifier{
						{Identifier: "cpu", ResourceType: "cpu", DefaultCount: "1"},
					},
				},
			},
		})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	resp, err := client.GetInfo(context.Background(), "my-ns")

	require.NoError(t, err)
	assert.Equal(t, "1.2.3", resp.Version)
	require.Len(t, resp.HardwareProfiles, 2)
	queueProfile := resp.HardwareProfiles[0]
	assert.Equal(t, "gpu-small", queueProfile.Name)
	assert.Equal(t, "queue", queueProfile.SchedulingType)
	assert.Equal(t, "gpu", queueProfile.QueueName)
	assert.Equal(t, "high", queueProfile.PriorityClassName)
	require.Len(t, queueProfile.Identifiers, 1)
	assert.Equal(t, "4", queueProfile.Identifiers[0].DefaultCount)
	require.NotNil(t, queueProfile.QueueAvailability)
	assert.Equal(t, "active", queueProfile.QueueAvailability.Status)
	nodeProfile := resp.HardwareProfiles[1]
	assert.Equal(t, "node", nodeProfile.SchedulingType)
	assert.Nil(t, nodeProfile.QueueAvailability)
}

func TestEvalHubClient_GetInfo_NormalizesNilHardwareProfiles(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/info", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"version":"1.2.3"}`)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	resp, err := client.GetInfo(context.Background(), "my-ns")

	require.NoError(t, err)
	require.NotNil(t, resp.HardwareProfiles)
	assert.Empty(t, resp.HardwareProfiles)
}

func TestEvalHubClient_GetInfo_NormalizesNilIdentifiers(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/api/v1/info", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"version":"1.2.3","hardware_profiles":[{"name":"cpu-direct","scheduling_type":"node"}]}`)
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "", false, nil, "/api/v1")
	resp, err := client.GetInfo(context.Background(), "my-ns")

	require.NoError(t, err)
	require.Len(t, resp.HardwareProfiles, 1)
	require.NotNil(t, resp.HardwareProfiles[0].Identifiers)
	assert.Empty(t, resp.HardwareProfiles[0].Identifiers)
}

func TestEvalHubClient_GetInfo_RequiresNamespace(t *testing.T) {
	client := NewEvalHubClient("http://example.invalid", "", false, nil, "/api/v1")
	_, err := client.GetInfo(context.Background(), "")

	require.Error(t, err)
	var ehErr *EvalHubError
	require.ErrorAs(t, err, &ehErr)
	assert.Equal(t, ErrCodeInvalidRequest, ehErr.Code)
}

func TestEvalHubClient_GetInfo_ForwardsBearerToken(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "Bearer test-token", r.Header.Get("Authorization"))
		w.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(w).Encode(InfoResponse{HardwareProfiles: []HardwareProfileInfo{}})
	}))
	defer server.Close()

	client := NewEvalHubClient(server.URL, "test-token", false, nil, "/api/v1")
	_, err := client.GetInfo(context.Background(), "my-ns")

	require.NoError(t, err)
}
