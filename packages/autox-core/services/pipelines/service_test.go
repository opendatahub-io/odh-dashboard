package pipelines

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"

	k8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
	"k8s.io/apimachinery/pkg/runtime/schema"
	"k8s.io/apimachinery/pkg/types"
)

// mockPipelineClient implements Client for service tests.
type mockPipelineClient struct {
	createPipelineRunFn     func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error)
	getPipelineRunFn        func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error)
	getPipelineRunFullFn    func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error)
	listPipelineRunsFn      func(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error)
	terminateRunFn          func(ctx context.Context, baseURL string, runID string) error
	retryRunFn              func(ctx context.Context, baseURL string, runID string) error
	deleteRunFn             func(ctx context.Context, baseURL string, runID string) error
	listPipelinesFn         func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error)
	getPipelineVersionFn    func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error)
	listPipelineVersionsFn  func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error)
	createPipelineFn        func(ctx context.Context, baseURL string, name string) (*Pipeline, error)
	uploadPipelineVersionFn func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error)
}

func (m *mockPipelineClient) CreatePipelineRun(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
	return m.createPipelineRunFn(ctx, baseURL, input)
}
func (m *mockPipelineClient) GetPipelineRun(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
	return m.getPipelineRunFn(ctx, baseURL, runID)
}
func (m *mockPipelineClient) GetPipelineRunFull(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
	if m.getPipelineRunFullFn != nil {
		return m.getPipelineRunFullFn(ctx, baseURL, runID)
	}
	return &PipelineRun{RunID: runID}, nil
}
func (m *mockPipelineClient) ListPipelineRuns(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error) {
	return m.listPipelineRunsFn(ctx, baseURL, params)
}
func (m *mockPipelineClient) TerminateRun(ctx context.Context, baseURL string, runID string) error {
	return m.terminateRunFn(ctx, baseURL, runID)
}
func (m *mockPipelineClient) RetryRun(ctx context.Context, baseURL string, runID string) error {
	return m.retryRunFn(ctx, baseURL, runID)
}
func (m *mockPipelineClient) DeleteRun(ctx context.Context, baseURL string, runID string) error {
	return m.deleteRunFn(ctx, baseURL, runID)
}
func (m *mockPipelineClient) ListPipelines(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
	return m.listPipelinesFn(ctx, baseURL, filter)
}
func (m *mockPipelineClient) GetPipelineVersion(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
	return m.getPipelineVersionFn(ctx, baseURL, pipelineID, versionID)
}
func (m *mockPipelineClient) ListPipelineVersions(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
	return m.listPipelineVersionsFn(ctx, baseURL, pipelineID)
}
func (m *mockPipelineClient) CreatePipeline(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
	return m.createPipelineFn(ctx, baseURL, name)
}
func (m *mockPipelineClient) UploadPipelineVersion(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
	return m.uploadPipelineVersionFn(ctx, baseURL, pipelineID, versionName, fileContent)
}

func newTestServiceWithMock(client *mockPipelineClient) *service {
	svc := &service{
		Client:                       client,
		Logger:                       slog.Default(),
		pipelineCache:                newPipelineCache(),
		pipelineInputParametersCache: newPipelineInputParametersCache(),
		dspaCache:                    newDSPACache(),
		inFlight:                     make(map[string]chan struct{}),
	}
	svc.dspaCache.set("test-ns", &DiscoveredDSPA{
		Name:         "dspa1",
		Namespace:    "test-ns",
		APIServerURL: "https://ds-pipeline.test-ns.svc:8443",
	})
	return svc
}

func testCtx() context.Context {
	return k8s.ContextWithIdentity(context.Background(), &k8s.RequestIdentity{Token: "tok"})
}

func TestEnableManagedPipelines(t *testing.T) {
	const disableManagedPipelinesAnnotation = "datasciencepipelinesapplications.opendatahub.io/disable-managed-pipelines"

	dspaGVR := schema.GroupVersionResource{
		Group:    "datasciencepipelinesapplications.opendatahub.io",
		Version:  "v1",
		Resource: "datasciencepipelinesapplications",
	}
	tests := []struct {
		name        string
		resource    map[string]any
		wantAction  string
		wantPatch   string
		wantRestart bool
		wantError   string
	}{
		{
			name: "explicitly enables managed pipelines when disabled",
			resource: map[string]any{
				"spec": map[string]any{
					"apiServer": map[string]any{
						"managedPipelines": map[string]any{"enabled": false},
					},
				},
			},
			wantAction: "enabled",
			wantPatch:  `{"spec":{"apiServer":{"managedPipelines":{"enabled":true}}}}`,
		},
		{
			name: "restarts when managed pipelines are omitted and default enabled",
			resource: map[string]any{
				"spec": map[string]any{"apiServer": map[string]any{}},
			},
			wantAction:  "restarted",
			wantRestart: true,
		},
		{
			name: "restarts when enabled is omitted",
			resource: map[string]any{
				"spec": map[string]any{
					"apiServer": map[string]any{"managedPipelines": map[string]any{}},
				},
			},
			wantAction:  "restarted",
			wantRestart: true,
		},
		{
			name: "rejects opt-out annotation before restart",
			resource: map[string]any{
				"metadata": map[string]any{
					"annotations": map[string]any{disableManagedPipelinesAnnotation: "true"},
				},
				"spec": map[string]any{
					"apiServer": map[string]any{
						"managedPipelines": map[string]any{"enabled": true},
					},
				},
			},
			wantError: "remove it from the DSPA to enable them",
		},
		{
			name: "rejects opt-out annotation before enabling",
			resource: map[string]any{
				"metadata": map[string]any{
					"annotations": map[string]any{disableManagedPipelinesAnnotation: "true"},
				},
				"spec": map[string]any{
					"apiServer": map[string]any{
						"managedPipelines": map[string]any{"enabled": false},
					},
				},
			},
			wantError: "remove it from the DSPA to enable them",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			var patchType types.PatchType
			var patchData []byte
			patchResourceCalled := false
			deploymentRestarted := false

			k8sClient := &mockK8sClient{
				discoverResourceGVRFn: func(_ context.Context, _, _, _ string, _ []string) (schema.GroupVersionResource, error) {
					return dspaGVR, nil
				},
				getResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _, _ string) (*unstructured.Unstructured, error) {
					return &unstructured.Unstructured{Object: tt.resource}, nil
				},
				patchResourceFn: func(_ context.Context, _ schema.GroupVersionResource, _, _ string, gotPatchType types.PatchType, gotPatchData []byte) (*unstructured.Unstructured, error) {
					patchType = gotPatchType
					patchData = gotPatchData
					patchResourceCalled = true
					return nil, nil
				},
				patchDeploymentFn: func(context.Context, string, string, types.PatchType, []byte) error {
					deploymentRestarted = true
					return nil
				},
			}

			svc := newTestPipelineServiceForDiscovery(k8sClient)
			svc.dspaCache.set("test-ns", &DiscoveredDSPA{Name: "dspa1", Namespace: "test-ns"})

			result, err := svc.EnableManagedPipelines(testCtx(), "test-ns")
			if tt.wantError != "" {
				if err == nil || !errors.Is(err, ErrInvalidInput) || !strings.Contains(err.Error(), tt.wantError) {
					t.Fatalf("EnableManagedPipelines() error = %v, want invalid-input error containing %q", err, tt.wantError)
				}
				if result != nil {
					t.Errorf("EnableManagedPipelines() result = %#v, want nil", result)
				}
			} else {
				if err != nil {
					t.Fatalf("EnableManagedPipelines() error = %v", err)
				}
				if result.Action != tt.wantAction {
					t.Errorf("EnableManagedPipelines() action = %q, want %q", result.Action, tt.wantAction)
				}
			}

			if tt.wantPatch != "" {
				if !patchResourceCalled {
					t.Fatal("PatchResource() was not called")
				}
				if patchType != types.MergePatchType {
					t.Errorf("PatchResource() patch type = %q, want %q", patchType, types.MergePatchType)
				}
				if got := string(patchData); got != tt.wantPatch {
					t.Errorf("PatchResource() patch = %s, want %s", got, tt.wantPatch)
				}
			} else if patchResourceCalled {
				t.Error("PatchResource() called unexpectedly")
			}

			if deploymentRestarted != tt.wantRestart {
				t.Errorf("PatchDeployment() called = %t, want %t", deploymentRestarted, tt.wantRestart)
			}
		})
	}
}

// --- State Validation Tests ---

func TestService_TerminateRun_StateValidation(t *testing.T) {
	for _, tt := range []struct {
		state   RunState
		wantErr bool
	}{
		{"PENDING", false},
		{"RUNNING", false},
		{"PAUSED", false},
		{"SUCCEEDED", true},
		{"FAILED", true},
		{"CANCELED", true},
	} {
		t.Run(string(tt.state), func(t *testing.T) {
			client := &mockPipelineClient{
				getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
					return &PipelineRun{RunID: "r1", State: tt.state}, nil
				},
				terminateRunFn: func(ctx context.Context, baseURL string, runID string) error {
					return nil
				},
			}
			svc := newTestServiceWithMock(client)

			err := svc.TerminateRun(testCtx(), "test-ns", "r1")
			if (err != nil) != tt.wantErr {
				t.Errorf("TerminateRun() error = %v, wantErr %v", err, tt.wantErr)
			}
			if tt.wantErr && !errors.Is(err, ErrInvalidRunState) {
				t.Errorf("expected ErrInvalidRunState, got %v", err)
			}
		})
	}

	t.Run("run not found", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return nil, fmt.Errorf("%w: test", ErrPipelineNotFound)
			},
		}
		svc := newTestServiceWithMock(client)

		err := svc.TerminateRun(testCtx(), "test-ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
		}
	})
}

func TestService_RetryRun_StateValidation(t *testing.T) {
	for _, tt := range []struct {
		state   RunState
		wantErr bool
	}{
		{"FAILED", false},
		{"CANCELED", false},
		{"RUNNING", true},
		{"SUCCEEDED", true},
	} {
		t.Run(string(tt.state), func(t *testing.T) {
			client := &mockPipelineClient{
				getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
					return &PipelineRun{RunID: "r1", State: tt.state}, nil
				},
				retryRunFn: func(ctx context.Context, baseURL string, runID string) error { return nil },
			}
			svc := newTestServiceWithMock(client)

			err := svc.RetryRun(testCtx(), "test-ns", "r1")
			if (err != nil) != tt.wantErr {
				t.Errorf("RetryRun() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

func TestService_DeleteRun_StateValidation(t *testing.T) {
	for _, tt := range []struct {
		state   RunState
		wantErr bool
	}{
		{"SUCCEEDED", false},
		{"FAILED", false},
		{"CANCELED", false},
		{"RUNNING", true},
		{"PENDING", true},
	} {
		t.Run(string(tt.state), func(t *testing.T) {
			client := &mockPipelineClient{
				getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
					return &PipelineRun{RunID: "r1", State: tt.state}, nil
				},
				deleteRunFn: func(ctx context.Context, baseURL string, runID string) error { return nil },
			}
			svc := newTestServiceWithMock(client)

			err := svc.DeleteRun(testCtx(), "test-ns", "r1")
			if (err != nil) != tt.wantErr {
				t.Errorf("DeleteRun() error = %v, wantErr %v", err, tt.wantErr)
			}
		})
	}
}

// --- Case insensitivity ---

func TestService_TerminateRun_CaseInsensitive(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return &PipelineRun{RunID: "r1", State: "running"}, nil
		},
		terminateRunFn: func(ctx context.Context, baseURL string, runID string) error { return nil },
	}
	svc := newTestServiceWithMock(client)

	if err := svc.TerminateRun(testCtx(), "test-ns", "r1"); err != nil {
		t.Errorf("lowercase 'running' should be terminatable: %v", err)
	}
}

// --- Discovery ---

func TestService_DiscoverPipelineByName(t *testing.T) {
	t.Run("finds pipeline and version", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{
						{PipelineID: "p1", DisplayName: "my-pipeline", Namespace: "test-ns"},
					},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "v2", DisplayName: "my-pipeline-2.0"},
						{PipelineVersionID: "v1", DisplayName: "my-pipeline-1.0"},
					},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.DiscoverPipelineByName(testCtx(), "test-ns", "my-pipeline", "my-pipeline-1.0")
		if err != nil {
			t.Fatal(err)
		}
		if dp == nil {
			t.Fatal("expected non-nil result")
		}
		if dp.PipelineID != "p1" || dp.PipelineVersionID != "v1" {
			t.Errorf("unexpected: %+v", dp)
		}
		if len(dp.AllVersionIDs) != 2 {
			t.Errorf("expected 2 version IDs, got %d", len(dp.AllVersionIDs))
		}
	})

	t.Run("no matching pipeline returns nil", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.DiscoverPipelineByName(testCtx(), "test-ns", "missing", "")
		if err != nil {
			t.Fatal(err)
		}
		if dp != nil {
			t.Error("expected nil for no match")
		}
	})

	t.Run("empty name returns error", func(t *testing.T) {
		svc := newTestServiceWithMock(&mockPipelineClient{})
		_, err := svc.DiscoverPipelineByName(testCtx(), "test-ns", "", "")
		if !errors.Is(err, ErrInvalidInput) {
			t.Errorf("expected ErrInvalidInput, got %v", err)
		}
	})

	t.Run("latest version when versionName is empty", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipe"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "latest", DisplayName: "latest-version"},
						{PipelineVersionID: "old", DisplayName: "old-version"},
					},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.DiscoverPipelineByName(testCtx(), "test-ns", "pipe", "")
		if err != nil {
			t.Fatal(err)
		}
		if dp.PipelineVersionID != "latest" {
			t.Errorf("expected latest version, got %q", dp.PipelineVersionID)
		}
	})

	t.Run("case-insensitive pipeline name match", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "My-Pipeline"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{{PipelineVersionID: "v1"}},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.DiscoverPipelineByName(testCtx(), "test-ns", "my-pipeline", "")
		if err != nil {
			t.Fatal(err)
		}
		if dp == nil {
			t.Error("expected case-insensitive match")
		}
	})
}

// --- GetPipelineRunWithSpec ---

func TestService_GetPipelineRunWithSpec(t *testing.T) {
	t.Run("enriches with pipeline spec", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{
					RunID: "r1",
					PipelineVersionReference: &PipelineVersionReference{
						PipelineID:        "p1",
						PipelineVersionID: "v1",
					},
				}, nil
			},
			getPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
				return &PipelineVersion{
					PipelineSpec: []byte(`{"components": {}}`),
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		run, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if err != nil {
			t.Fatal(err)
		}
		if len(run.PipelineSpec) == 0 {
			t.Error("expected PipelineSpec to be set")
		}
	})

	t.Run("best-effort: version fetch failure still returns run", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{
					RunID:                    "r1",
					PipelineVersionReference: &PipelineVersionReference{PipelineID: "p1", PipelineVersionID: "v1"},
				}, nil
			},
			getPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
				return nil, fmt.Errorf("version fetch failed")
			},
		}
		svc := newTestServiceWithMock(client)

		run, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if err != nil {
			t.Fatal(err)
		}
		if run.RunID != "r1" {
			t.Error("expected run to be returned despite version failure")
		}
	})

	t.Run("no version reference skips enrichment", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{RunID: "r1"}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		run, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if err != nil {
			t.Fatal(err)
		}
		if run.PipelineSpec != nil {
			t.Error("expected nil PipelineSpec when no version ref")
		}
	})

	t.Run("merges tasks from the full view and keeps the version reference", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{
					RunID: "r1",
					PipelineVersionReference: &PipelineVersionReference{
						PipelineID:        "p1",
						PipelineVersionID: "v1",
					},
				}, nil
			},
			getPipelineRunFullFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{
					RunID: "r1",
					Tasks: []PipelineTask{{
						TaskID: "task-1",
						Name:   "publish-component-stage-map",
						State:  RunStateSucceeded,
					}},
				}, nil
			},
			getPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
				return &PipelineVersion{PipelineSpec: []byte(`{"root":{}}`)}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		run, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if err != nil {
			t.Fatal(err)
		}
		if run.PipelineVersionReference == nil || run.PipelineVersionReference.PipelineID != "p1" {
			t.Fatalf("reference = %+v", run.PipelineVersionReference)
		}
		if len(run.Tasks) != 1 || run.Tasks[0].Name != "publish-component-stage-map" {
			t.Fatalf("tasks = %+v", run.Tasks)
		}
	})

	t.Run("full view failure is returned", func(t *testing.T) {
		fullErr := fmt.Errorf("temporary failure")
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{RunID: "r1", State: RunStateFailed}, nil
			},
			getPipelineRunFullFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return nil, fullErr
			},
		}
		svc := newTestServiceWithMock(client)

		run, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if !errors.Is(err, fullErr) {
			t.Fatalf("err = %v, want full view failure", err)
		}
		if run != nil {
			t.Fatalf("run = %+v, want nil", run)
		}
	})

	t.Run("full view not found is a missing run", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return &PipelineRun{RunID: "r1"}, nil
			},
			getPipelineRunFullFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return nil, fmt.Errorf("%w: missing", ErrPipelineNotFound)
			},
		}
		svc := newTestServiceWithMock(client)

		_, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Fatalf("err = %v, want ErrPipelineRunNotFound", err)
		}
	})

	t.Run("run not found", func(t *testing.T) {
		client := &mockPipelineClient{
			getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
				return nil, fmt.Errorf("%w: missing", ErrPipelineNotFound)
			},
		}
		svc := newTestServiceWithMock(client)

		_, err := svc.GetPipelineRunWithSpec(testCtx(), "test-ns", "r1")
		if !errors.Is(err, ErrPipelineRunNotFound) {
			t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
		}
	})
}

// --- GetAllPipelineRuns ---

func TestService_GetAllPipelineRuns(t *testing.T) {
	t.Run("auto-paginates across version IDs", func(t *testing.T) {
		pageCount := 0
		client := &mockPipelineClient{
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "v1"},
						{PipelineVersionID: "v2"},
					},
				}, nil
			},
			listPipelineRunsFn: func(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error) {
				pageCount++
				if pageCount == 1 {
					return &PipelineRunResponse{
						Runs:          []PipelineRun{{RunID: "r1"}, {RunID: "r2"}},
						NextPageToken: "page2",
					}, nil
				}
				return &PipelineRunResponse{
					Runs: []PipelineRun{{RunID: "r3"}},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		runs, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "p1")
		if err != nil {
			t.Fatal(err)
		}
		if len(runs) != 3 {
			t.Errorf("expected 3 runs, got %d", len(runs))
		}
	})

	t.Run("no versions returns nil", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		runs, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "p1")
		if err != nil {
			t.Fatal(err)
		}
		if runs != nil {
			t.Errorf("expected nil, got %d runs", len(runs))
		}
	})

	t.Run("uses cached version IDs", func(t *testing.T) {
		listVersionsCalled := false
		client := &mockPipelineClient{
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				listVersionsCalled = true
				return nil, nil
			},
			listPipelineRunsFn: func(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error) {
				return &PipelineRunResponse{Runs: []PipelineRun{{RunID: "r1"}}}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		// Pre-populate pipeline cache
		svc.pipelineCache.set("test-ns", map[string]*DiscoveredPipeline{
			"type": {PipelineID: "p1", AllVersionIDs: []string{"v1", "v2"}},
		})

		runs, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "p1")
		if err != nil {
			t.Fatal(err)
		}
		if len(runs) != 1 {
			t.Errorf("expected 1 run, got %d", len(runs))
		}
		if listVersionsCalled {
			t.Error("should have used cached version IDs")
		}
	})

	t.Run("empty pipelineID returns nil", func(t *testing.T) {
		svc := newTestServiceWithMock(&mockPipelineClient{})
		runs, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "")
		if err != nil {
			t.Fatal(err)
		}
		if runs != nil {
			t.Errorf("expected nil for empty pipelineID, got %d runs", len(runs))
		}
	})

	t.Run("filters empty version IDs from API response", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "v1"},
						{PipelineVersionID: ""},
						{PipelineVersionID: "  "},
						{PipelineVersionID: "v2"},
					},
				}, nil
			},
			listPipelineRunsFn: func(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error) {
				return &PipelineRunResponse{Runs: []PipelineRun{{RunID: "r1"}}}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		runs, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "p1")
		if err != nil {
			t.Fatal(err)
		}
		if len(runs) != 1 {
			t.Errorf("expected 1 run, got %d", len(runs))
		}
	})

	t.Run("version list error propagated", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return nil, fmt.Errorf("connection refused")
			},
		}
		svc := newTestServiceWithMock(client)

		_, err := svc.GetAllPipelineRuns(testCtx(), "test-ns", "p1")
		if err == nil {
			t.Error("expected error")
		}
	})
}

// --- EnsurePipeline ---

func TestService_EnsurePipeline(t *testing.T) {
	t.Run("already exists", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipe"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{{PipelineVersionID: "v1", DisplayName: "pipe-1.0"}},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{
			Name:        "pipe",
			Version:     "1.0",
			FileContent: []byte("yaml"),
		})
		if err != nil {
			t.Fatal(err)
		}
		if dp.PipelineID != "p1" {
			t.Errorf("PipelineID = %q", dp.PipelineID)
		}
	})

	t.Run("creates new pipeline and version", func(t *testing.T) {
		discoverCount := 0
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				discoverCount++
				if discoverCount <= 3 {
					return &PipelinesResponse{}, nil
				}
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "new-p", DisplayName: "pipe"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{}, nil
			},
			createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
				return &Pipeline{PipelineID: "new-p", DisplayName: name}, nil
			},
			uploadPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
				return &PipelineVersion{PipelineVersionID: "new-v"}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		dp, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{
			Name:        "pipe",
			Version:     "1.0",
			FileContent: []byte("yaml"),
		})
		if err != nil {
			t.Fatal(err)
		}
		if dp.PipelineVersionID != "new-v" {
			t.Errorf("PipelineVersionID = %q", dp.PipelineVersionID)
		}
	})

	t.Run("missing name", func(t *testing.T) {
		svc := newTestServiceWithMock(&mockPipelineClient{})
		_, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{Version: "1.0", FileContent: []byte("x")})
		if !errors.Is(err, ErrInvalidInput) {
			t.Errorf("expected ErrInvalidInput, got %v", err)
		}
	})

	t.Run("missing version", func(t *testing.T) {
		svc := newTestServiceWithMock(&mockPipelineClient{})
		_, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{Name: "pipe", FileContent: []byte("x")})
		if !errors.Is(err, ErrInvalidInput) {
			t.Errorf("expected ErrInvalidInput, got %v", err)
		}
	})

	t.Run("no file content and not found errors", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		_, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{Name: "pipe", Version: "1.0"})
		if err == nil {
			t.Error("expected error when no file content and not found")
		}
	})
}

// --- DiscoverNamedPipelines ---

func TestService_DiscoverNamedPipelines(t *testing.T) {
	t.Run("prefers exact default version display name", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipeline-a"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "v-newest", DisplayName: "3.6.0", CreatedAt: "2026-08-01T00:00:00Z"},
						{PipelineVersionID: "v-preferred", DisplayName: "3.5.0", CreatedAt: "2026-01-01T00:00:00Z"},
					},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		result, err := svc.DiscoverNamedPipelines(testCtx(), "test-ns", "3.5.0", map[string]string{
			"type-a": "pipeline-a",
		})
		if err != nil {
			t.Fatal(err)
		}
		if result["type-a"] == nil {
			t.Fatal("expected type-a to be discovered")
		}
		if result["type-a"].PipelineVersionID != "v-preferred" {
			t.Errorf("expected preferred version 3.5.0, got %q", result["type-a"].PipelineVersionID)
		}
	})

	t.Run("uses most recently created version when no version is pinned", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipeline-a"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{
						{PipelineVersionID: "v-latest", DisplayName: "pipeline-a-old"},
					},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		result, err := svc.DiscoverNamedPipelines(testCtx(), "test-ns", "", map[string]string{
			"type-a": "pipeline-a",
		})
		if err != nil {
			t.Fatal(err)
		}
		if result["type-a"] == nil {
			t.Fatal("expected type-a to be discovered")
		}
		if result["type-a"].PipelineVersionID != "v-latest" {
			t.Errorf("expected newest version, got %q", result["type-a"].PipelineVersionID)
		}
	})

	t.Run("does not fall back when a pinned version is unavailable", func(t *testing.T) {
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipeline-a"}}}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{PipelineVersions: []PipelineVersion{
					{PipelineVersionID: "v-newest", DisplayName: "3.6.0"},
				}}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		result, err := svc.DiscoverNamedPipelines(testCtx(), "test-ns", "3.5.0", map[string]string{
			"type-a": "pipeline-a",
		})
		if err != nil {
			t.Fatal(err)
		}
		if result["type-a"] != nil {
			t.Errorf("expected no discovery for unavailable pinned version, got %+v", result["type-a"])
		}
	})

	t.Run("empty namespace returns error", func(t *testing.T) {
		svc := newTestServiceWithMock(&mockPipelineClient{})
		_, err := svc.DiscoverNamedPipelines(testCtx(), "", "1.0", map[string]string{"a": "b"})
		if !errors.Is(err, ErrInvalidInput) {
			t.Errorf("expected ErrInvalidInput, got %v", err)
		}
	})

	t.Run("uses cache on second call", func(t *testing.T) {
		callCount := 0
		client := &mockPipelineClient{
			listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
				callCount++
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipe"}},
				}, nil
			},
			listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
				return &PipelineVersionsResponse{
					PipelineVersions: []PipelineVersion{{PipelineVersionID: "v1", DisplayName: "1.0"}},
				}, nil
			},
		}
		svc := newTestServiceWithMock(client)

		defs := map[string]string{"type": "pipe"}
		_, err := svc.DiscoverNamedPipelines(testCtx(), "test-ns", "1.0", defs)
		if err != nil {
			t.Fatal(err)
		}
		firstCount := callCount

		_, err = svc.DiscoverNamedPipelines(testCtx(), "test-ns", "1.0", defs)
		if err != nil {
			t.Fatal(err)
		}

		if callCount != firstCount {
			t.Errorf("expected cache hit, but API was called %d times after first call", callCount-firstCount)
		}
	})
}

// --- findOrCreatePipeline ---

func TestService_findOrCreatePipeline_ConflictRetry(t *testing.T) {
	attempt := 0
	client := &mockPipelineClient{
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			attempt++
			if attempt >= 3 {
				return &PipelinesResponse{
					Pipelines: []Pipeline{{PipelineID: "p1", DisplayName: "pipe"}},
				}, nil
			}
			return &PipelinesResponse{}, nil
		},
		createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
			return nil, fmt.Errorf("%w: already exists", k8s.ErrConflict)
		},
	}
	svc := newTestServiceWithMock(client)

	id, err := svc.findOrCreatePipeline(testCtx(), "https://ds-pipeline.svc", "pipe")
	if err != nil {
		t.Fatal(err)
	}
	if id != "p1" {
		t.Errorf("expected p1, got %q", id)
	}
}

// --- Service pass-through method tests ---

func TestService_ListPipelines(t *testing.T) {
	client := &mockPipelineClient{
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "p1"}}}, nil
		},
	}
	svc := newTestServiceWithMock(client)

	resp, err := svc.ListPipelines(testCtx(), "test-ns", "")
	if err != nil {
		t.Fatal(err)
	}
	if len(resp.Pipelines) != 1 {
		t.Errorf("expected 1 pipeline, got %d", len(resp.Pipelines))
	}
}

func TestService_ListPipelines_Error(t *testing.T) {
	client := &mockPipelineClient{
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			return nil, fmt.Errorf("timeout")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.ListPipelines(testCtx(), "test-ns", "")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_GetPipelineVersion(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
			return &PipelineVersion{PipelineVersionID: "v1"}, nil
		},
	}
	svc := newTestServiceWithMock(client)

	v, err := svc.GetPipelineVersion(testCtx(), "test-ns", "p1", "v1")
	if err != nil {
		t.Fatal(err)
	}
	if v.PipelineVersionID != "v1" {
		t.Errorf("VersionID = %q", v.PipelineVersionID)
	}
}

func TestService_GetPipelineVersion_Error(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionID string) (*PipelineVersion, error) {
			return nil, fmt.Errorf("not found")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.GetPipelineVersion(testCtx(), "test-ns", "p1", "v1")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_ListPipelineVersions(t *testing.T) {
	client := &mockPipelineClient{
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return &PipelineVersionsResponse{PipelineVersions: []PipelineVersion{{PipelineVersionID: "v1"}}}, nil
		},
	}
	svc := newTestServiceWithMock(client)

	resp, err := svc.ListPipelineVersions(testCtx(), "test-ns", "p1")
	if err != nil {
		t.Fatal(err)
	}
	if len(resp.PipelineVersions) != 1 {
		t.Errorf("expected 1 version, got %d", len(resp.PipelineVersions))
	}
}

func TestService_ListPipelineVersions_Error(t *testing.T) {
	client := &mockPipelineClient{
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return nil, fmt.Errorf("timeout")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.ListPipelineVersions(testCtx(), "test-ns", "p1")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_CreatePipeline(t *testing.T) {
	client := &mockPipelineClient{
		createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
			return &Pipeline{PipelineID: "new-p"}, nil
		},
	}
	svc := newTestServiceWithMock(client)

	p, err := svc.CreatePipeline(testCtx(), "test-ns", "my-pipe")
	if err != nil {
		t.Fatal(err)
	}
	if p.PipelineID != "new-p" {
		t.Errorf("PipelineID = %q", p.PipelineID)
	}
}

func TestService_CreatePipeline_Error(t *testing.T) {
	client := &mockPipelineClient{
		createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
			return nil, fmt.Errorf("conflict")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.CreatePipeline(testCtx(), "test-ns", "my-pipe")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_UploadPipelineVersion(t *testing.T) {
	client := &mockPipelineClient{
		uploadPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
			return &PipelineVersion{PipelineVersionID: "v-new"}, nil
		},
	}
	svc := newTestServiceWithMock(client)

	v, err := svc.UploadPipelineVersion(testCtx(), "test-ns", "p1", "v1.0", []byte("yaml"))
	if err != nil {
		t.Fatal(err)
	}
	if v.PipelineVersionID != "v-new" {
		t.Errorf("VersionID = %q", v.PipelineVersionID)
	}
}

func TestService_UploadPipelineVersion_Error(t *testing.T) {
	client := &mockPipelineClient{
		uploadPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
			return nil, fmt.Errorf("upload failed")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.UploadPipelineVersion(testCtx(), "test-ns", "p1", "v1.0", []byte("yaml"))
	if err == nil {
		t.Error("expected error")
	}
}

// --- ensurePipelineAndVersion conflict recovery edge case ---

func TestService_EnsurePipeline_UploadConflictRediscoverFail(t *testing.T) {
	client := &mockPipelineClient{
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			return &PipelinesResponse{}, nil
		},
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return &PipelineVersionsResponse{}, nil
		},
		createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
			return &Pipeline{PipelineID: "p1"}, nil
		},
		uploadPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
			return nil, fmt.Errorf("%w: version exists", k8s.ErrConflict)
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{
		Name:        "pipe",
		Version:     "1.0",
		FileContent: []byte("yaml"),
	})
	if err == nil {
		t.Error("expected error when conflict + rediscover finds nothing")
	}
}

func TestService_EnsurePipeline_UploadNonConflictError(t *testing.T) {
	client := &mockPipelineClient{
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			return &PipelinesResponse{}, nil
		},
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return &PipelineVersionsResponse{}, nil
		},
		createPipelineFn: func(ctx context.Context, baseURL string, name string) (*Pipeline, error) {
			return &Pipeline{PipelineID: "p1"}, nil
		},
		uploadPipelineVersionFn: func(ctx context.Context, baseURL string, pipelineID, versionName string, fileContent []byte) (*PipelineVersion, error) {
			return nil, fmt.Errorf("server error")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.EnsurePipeline(testCtx(), "test-ns", PipelineDefinition{
		Name:        "pipe",
		Version:     "1.0",
		FileContent: []byte("yaml"),
	})
	if err == nil {
		t.Error("expected error")
	}
}

// --- RetryRun / DeleteRun additional error paths ---

func TestService_RetryRun_RunNotFound(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return nil, fmt.Errorf("%w: missing", ErrPipelineNotFound)
		},
	}
	svc := newTestServiceWithMock(client)

	err := svc.RetryRun(testCtx(), "test-ns", "r1")
	if !errors.Is(err, ErrPipelineRunNotFound) {
		t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
	}
}

func TestService_DeleteRun_RunNotFound(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return nil, fmt.Errorf("%w: missing", ErrPipelineNotFound)
		},
	}
	svc := newTestServiceWithMock(client)

	err := svc.DeleteRun(testCtx(), "test-ns", "r1")
	if !errors.Is(err, ErrPipelineRunNotFound) {
		t.Errorf("expected ErrPipelineRunNotFound, got %v", err)
	}
}

func TestService_RetryRun_ClientError(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return &PipelineRun{RunID: "r1", State: "FAILED"}, nil
		},
		retryRunFn: func(ctx context.Context, baseURL string, runID string) error {
			return fmt.Errorf("server error")
		},
	}
	svc := newTestServiceWithMock(client)

	err := svc.RetryRun(testCtx(), "test-ns", "r1")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_DeleteRun_ClientError(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return &PipelineRun{RunID: "r1", State: "SUCCEEDED"}, nil
		},
		deleteRunFn: func(ctx context.Context, baseURL string, runID string) error {
			return fmt.Errorf("server error")
		},
	}
	svc := newTestServiceWithMock(client)

	err := svc.DeleteRun(testCtx(), "test-ns", "r1")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_CreatePipelineRun_Error(t *testing.T) {
	client := &mockPipelineClient{
		createPipelineRunFn: func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
			return nil, fmt.Errorf("server error")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.CreatePipelineRun(testCtx(), "test-ns", &CreatePipelineRunInput{DisplayName: "test"})
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_CreatePipelineRun_RefreshesStalePipelineVersion(t *testing.T) {
	createCalls := 0
	listPipelinesCalls := 0
	listVersionsCalls := 0
	client := &mockPipelineClient{
		createPipelineRunFn: func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
			createCalls++
			if createCalls == 1 {
				return nil, fmt.Errorf("%w: PipelineVersion stale-version not found", ErrPipelineVersionNotFound)
			}
			if input.PipelineVersionReference.PipelineVersionID != "fresh-version" {
				t.Errorf("retry used version %q, want fresh-version", input.PipelineVersionReference.PipelineVersionID)
			}
			return &PipelineRun{RunID: "run-1"}, nil
		},
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			listPipelinesCalls++
			return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "pipeline-1", DisplayName: "managed-pipeline"}}}, nil
		},
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			listVersionsCalls++
			return &PipelineVersionsResponse{PipelineVersions: []PipelineVersion{{
				PipelineVersionID: "fresh-version",
				DisplayName:       "1.0",
			}}}, nil
		},
	}
	svc := newTestServiceWithMock(client)
	svc.pipelineCache.set("test-ns", map[string]*DiscoveredPipeline{
		"managed": {
			PipelineID:          "pipeline-1",
			PipelineVersionID:   "stale-version",
			PipelineVersionName: "1.0",
			PipelineName:        "managed-pipeline",
		},
	})

	run, err := svc.CreatePipelineRun(testCtx(), "test-ns", &CreatePipelineRunInput{
		PipelineVersionReference: &PipelineVersionReference{PipelineID: "pipeline-1", PipelineVersionID: "stale-version"},
	})
	if err != nil {
		t.Fatal(err)
	}
	if run.RunID != "run-1" {
		t.Errorf("RunID = %q, want run-1", run.RunID)
	}
	if createCalls != 2 || listPipelinesCalls != 1 || listVersionsCalls != 1 {
		t.Errorf("calls = create:%d listPipelines:%d listVersions:%d, want 2/1/1", createCalls, listPipelinesCalls, listVersionsCalls)
	}
	if _, ok := svc.pipelineCache.get("test-ns"); ok {
		t.Error("expected stale-version recovery to leave the namespace cache empty")
	}
}

func TestService_CreatePipelineRun_StaleRecoveryLeavesFullDiscoveryToNextCall(t *testing.T) {
	createCalls := 0
	listPipelinesCalls := 0
	client := &mockPipelineClient{
		createPipelineRunFn: func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
			createCalls++
			if createCalls == 1 {
				return nil, fmt.Errorf("%w: PipelineVersion stale-version not found", ErrPipelineVersionNotFound)
			}
			return &PipelineRun{RunID: "run-1"}, nil
		},
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			listPipelinesCalls++
			if strings.Contains(filter, "pipeline-b") {
				return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "pipeline-b", DisplayName: "pipeline-b"}}}, nil
			}
			return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "pipeline-a", DisplayName: "pipeline-a"}}}, nil
		},
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return &PipelineVersionsResponse{PipelineVersions: []PipelineVersion{{
				PipelineVersionID: "fresh-" + pipelineID,
				DisplayName:       "1.0",
			}}}, nil
		},
	}
	svc := newTestServiceWithMock(client)
	svc.pipelineCache.set("test-ns", map[string]*DiscoveredPipeline{
		"type-a": {PipelineID: "pipeline-a", PipelineVersionID: "stale-version", PipelineVersionName: "1.0", PipelineName: "pipeline-a"},
	})

	_, err := svc.CreatePipelineRun(testCtx(), "test-ns", &CreatePipelineRunInput{
		PipelineVersionReference: &PipelineVersionReference{PipelineID: "pipeline-a", PipelineVersionID: "stale-version"},
	})
	if err != nil {
		t.Fatal(err)
	}

	result, err := svc.DiscoverNamedPipelines(testCtx(), "test-ns", "1.0", map[string]string{
		"type-a": "pipeline-a",
		"type-b": "pipeline-b",
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(result) != 2 || result["type-a"] == nil || result["type-b"] == nil {
		t.Errorf("expected both named pipelines after recovery, got %+v", result)
	}
	if listPipelinesCalls != 3 {
		t.Errorf("list pipelines calls = %d, want recovery plus both next-discovery calls", listPipelinesCalls)
	}
}

func TestService_CreatePipelineRun_StalePipelineVersionReturnsSecondError(t *testing.T) {
	createCalls := 0
	secondErr := errors.New("second create failed")
	client := &mockPipelineClient{
		createPipelineRunFn: func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
			createCalls++
			if createCalls == 1 {
				return nil, fmt.Errorf("%w: PipelineVersion stale-version not found", ErrPipelineVersionNotFound)
			}
			return nil, secondErr
		},
		listPipelinesFn: func(ctx context.Context, baseURL string, filter string) (*PipelinesResponse, error) {
			return &PipelinesResponse{Pipelines: []Pipeline{{PipelineID: "pipeline-1", DisplayName: "managed-pipeline"}}}, nil
		},
		listPipelineVersionsFn: func(ctx context.Context, baseURL string, pipelineID string) (*PipelineVersionsResponse, error) {
			return &PipelineVersionsResponse{PipelineVersions: []PipelineVersion{{PipelineVersionID: "fresh-version", DisplayName: "1.0"}}}, nil
		},
	}
	svc := newTestServiceWithMock(client)
	svc.pipelineCache.set("test-ns", map[string]*DiscoveredPipeline{
		"managed": {PipelineID: "pipeline-1", PipelineVersionID: "stale-version", PipelineVersionName: "1.0", PipelineName: "managed-pipeline"},
	})

	_, err := svc.CreatePipelineRun(testCtx(), "test-ns", &CreatePipelineRunInput{
		PipelineVersionReference: &PipelineVersionReference{PipelineID: "pipeline-1", PipelineVersionID: "stale-version"},
	})
	if err != secondErr {
		t.Errorf("error = %v, want second create error", err)
	}
	if createCalls != 2 {
		t.Errorf("create calls = %d, want 2", createCalls)
	}
}

func TestService_CreatePipelineRun_UnrelatedErrorDoesNotRetry(t *testing.T) {
	createCalls := 0
	originalErr := errors.New("pipeline server unavailable")
	client := &mockPipelineClient{
		createPipelineRunFn: func(ctx context.Context, baseURL string, input *CreatePipelineRunInput) (*PipelineRun, error) {
			createCalls++
			return nil, originalErr
		},
	}
	svc := newTestServiceWithMock(client)
	svc.pipelineCache.set("test-ns", map[string]*DiscoveredPipeline{
		"managed": {PipelineID: "pipeline-1", PipelineVersionID: "stale-version", PipelineVersionName: "1.0", PipelineName: "managed-pipeline"},
	})

	_, err := svc.CreatePipelineRun(testCtx(), "test-ns", &CreatePipelineRunInput{
		PipelineVersionReference: &PipelineVersionReference{PipelineID: "pipeline-1", PipelineVersionID: "stale-version"},
	})
	if !errors.Is(err, originalErr) {
		t.Errorf("error = %v, want original error", err)
	}
	if createCalls != 1 {
		t.Errorf("create calls = %d, want 1", createCalls)
	}
	if _, _, ok := svc.pipelineCache.getCachedPipeline("test-ns", "pipeline-1", "stale-version"); !ok {
		t.Error("unrelated error should not invalidate the pipeline cache")
	}
}

func TestService_GetPipelineRun_Error(t *testing.T) {
	client := &mockPipelineClient{
		getPipelineRunFn: func(ctx context.Context, baseURL string, runID string) (*PipelineRun, error) {
			return nil, fmt.Errorf("not found")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.GetPipelineRun(testCtx(), "test-ns", "r1")
	if err == nil {
		t.Error("expected error")
	}
}

func TestService_ListPipelineRuns_Error(t *testing.T) {
	client := &mockPipelineClient{
		listPipelineRunsFn: func(ctx context.Context, baseURL string, params *ListRunsParams) (*PipelineRunResponse, error) {
			return nil, fmt.Errorf("timeout")
		},
	}
	svc := newTestServiceWithMock(client)

	_, err := svc.ListPipelineRuns(testCtx(), "test-ns", nil)
	if err == nil {
		t.Error("expected error")
	}
}
