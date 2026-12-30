package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	sdkmlflow "github.com/opendatahub-io/mlflow-go/mlflow"
	"github.com/opendatahub-io/mlflow-go/mlflow/promptregistry"
	mlflowpkg "github.com/opendatahub-io/mlflow/bff/internal/integrations/mlflow"
	"github.com/opendatahub-io/mlflow/bff/internal/models"
	"github.com/opendatahub-io/mlflow/bff/internal/repositories"
	"github.com/stretchr/testify/assert"
	tmock "github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func TestListPromptsCollectsWorkspaceAndGlobalPages(t *testing.T) {
	for _, nameFilter := range []string{"", "prompt"} {
		t.Run("filter_name="+nameFilter, func(t *testing.T) {
			userClient := &mlflowpkg.MockClient{}
			globalClient := &mlflowpkg.MockClient{}
			factory := &mlflowpkg.MockFactory{}
			factory.On("GetClient", tmock.Anything, "test-token", "global-ns").Return(globalClient, nil).Once()
			app := newTestAppWithGlobalNamespaces([]string{"global-ns"}, factory)

			optionCount := 1 // max_results
			if nameFilter != "" {
				optionCount++
			}
			firstPageOptions := tmock.MatchedBy(func(opts []promptregistry.ListPromptsOption) bool {
				return len(opts) == optionCount
			})
			secondPageOptions := tmock.MatchedBy(func(opts []promptregistry.ListPromptsOption) bool {
				return len(opts) == optionCount+1 // page_token
			})
			userClient.On("ListPrompts", tmock.Anything, firstPageOptions).
				Return(&promptregistry.PromptList{
					Prompts:       []promptregistry.Prompt{{Name: "prompt-shared"}},
					NextPageToken: "workspace-page-2",
				}, nil).Once()
			userClient.On("ListPrompts", tmock.Anything, secondPageOptions).
				Return(&promptregistry.PromptList{Prompts: []promptregistry.Prompt{{Name: "prompt-a"}}}, nil).Once()

			var globalContext context.Context
			globalClient.On("ListPrompts", tmock.Anything, firstPageOptions).
				Run(func(args tmock.Arguments) {
					globalContext = args.Get(0).(context.Context)
					deadline, ok := globalContext.Deadline()
					assert.True(t, ok)
					assert.InDelta(t, globalNamespaceFetchTimeout.Seconds(), time.Until(deadline).Seconds(), 1)
				}).Return(&promptregistry.PromptList{
				Prompts:       []promptregistry.Prompt{{Name: "prompt-shared"}},
				NextPageToken: "global-page-2",
			}, nil).Once()
			globalClient.On("ListPrompts", tmock.Anything, secondPageOptions).
				Run(func(args tmock.Arguments) {
					assert.Equal(t, globalContext, args.Get(0), "all pages must share the namespace deadline")
				}).Return(&promptregistry.PromptList{Prompts: []promptregistry.Prompt{{Name: "prompt-z"}}}, nil).Once()

			// Caller pagination parameters remain ignored: the endpoint returns the full list.
			req := httptest.NewRequest(http.MethodGet, "/api/v1/prompts?workspace=my-project&filter_name="+nameFilter+"&max_results=1&page_token=ignored", nil)
			req = requestWithMLflowClient(req, userClient)
			req = withWorkspace(withIdentityToken(req, "test-token"), "my-project")
			rr := httptest.NewRecorder()

			app.MLflowListPromptsHandler(rr, req, nil)

			require.Equal(t, http.StatusOK, rr.Code)
			var envelope PromptsEnvelope
			require.NoError(t, json.NewDecoder(rr.Body).Decode(&envelope))
			projectScope := models.PromptScope{Type: models.PromptScopeProject, Namespace: "my-project"}
			globalScope := models.PromptScope{Type: models.PromptScopeGlobal, Namespace: "global-ns"}
			assert.Equal(t, []models.Prompt{
				{Name: "prompt-a", Scope: projectScope},
				{Name: "prompt-shared", Scope: globalScope},
				{Name: "prompt-shared", Scope: projectScope},
				{Name: "prompt-z", Scope: globalScope},
			}, envelope.Data.Prompts)
			assert.Empty(t, envelope.Data.FailedNamespaces)
			userClient.AssertExpectations(t)
			globalClient.AssertExpectations(t)
			factory.AssertExpectations(t)
			userClient.AssertNumberOfCalls(t, "ListPrompts", 2)
			globalClient.AssertNumberOfCalls(t, "ListPrompts", 2)
		})
	}
}

func TestListPromptsPageCapWarning(t *testing.T) {
	for _, scope := range []string{"workspace", "global"} {
		t.Run(scope, func(t *testing.T) {
			userClient := &mlflowpkg.MockClient{}
			cappedClient := userClient
			app := newTestAppWithPromptsRepos()
			namespace := "my-project"
			logKey := "workspace"
			wantScope := models.PromptScopeProject
			if scope == "global" {
				cappedClient = &mlflowpkg.MockClient{}
				factory := &mlflowpkg.MockFactory{}
				factory.On("GetClient", tmock.Anything, "test-token", "global-ns").Return(cappedClient, nil).Once()
				app = newTestAppWithGlobalNamespaces([]string{"global-ns"}, factory)
				userClient.On("ListPrompts", tmock.Anything, tmock.Anything).Return(&promptregistry.PromptList{}, nil).Once()
				namespace, logKey = "global-ns", "namespace"
				wantScope = models.PromptScopeGlobal
				t.Cleanup(func() { factory.AssertExpectations(t) })
			}
			var logs bytes.Buffer
			app.logger = slog.New(slog.NewJSONHandler(&logs, nil))
			for page := 1; page <= 10; page++ {
				cappedClient.On("ListPrompts", tmock.Anything, tmock.Anything).
					Return(&promptregistry.PromptList{
						Prompts:       []promptregistry.Prompt{{Name: fmt.Sprintf("prompt-%02d", page)}},
						NextPageToken: fmt.Sprintf("page-%d", page+1),
					}, nil).Once()
			}
			req := httptest.NewRequest(http.MethodGet, "/api/v1/prompts?workspace=my-project", nil)
			req = requestWithMLflowClient(req, userClient)
			req = withWorkspace(withIdentityToken(req, "test-token"), "my-project")
			rr := httptest.NewRecorder()

			app.MLflowListPromptsHandler(rr, req, nil)

			require.Equal(t, http.StatusOK, rr.Code)
			var envelope PromptsEnvelope
			require.NoError(t, json.NewDecoder(rr.Body).Decode(&envelope))
			require.Len(t, envelope.Data.Prompts, 10)
			for i, prompt := range envelope.Data.Prompts {
				assert.Equal(t, fmt.Sprintf("prompt-%02d", i+1), prompt.Name)
				assert.Equal(t, models.PromptScope{Type: wantScope, Namespace: namespace}, prompt.Scope)
			}
			assert.Empty(t, envelope.Data.FailedNamespaces)
			var warning map[string]any
			require.NoError(t, json.NewDecoder(&logs).Decode(&warning))
			assert.Equal(t, "WARN", warning["level"])
			assert.Equal(t, namespace, warning[logKey])
			assert.EqualValues(t, repositories.MaxPromptPages, warning["pages_fetched"])
			assert.EqualValues(t, 10, warning["prompt_count"])
			cappedClient.AssertNumberOfCalls(t, "ListPrompts", 10)
			cappedClient.AssertExpectations(t)
			userClient.AssertExpectations(t)
		})
	}
}

func TestListPromptsWorkspaceLaterPageError(t *testing.T) {
	app := newTestAppWithPromptsRepos()
	client := &mlflowpkg.MockClient{}
	client.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{
			Prompts:       []promptregistry.Prompt{{Name: "partial-workspace"}},
			NextPageToken: "page-2",
		}, nil).Once()
	client.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(nil, &sdkmlflow.APIError{StatusCode: http.StatusForbidden, Message: "access denied"}).Once()
	req := requestWithMLflowClient(httptest.NewRequest(http.MethodGet, "/api/v1/prompts", nil), client)
	rr := httptest.NewRecorder()

	app.MLflowListPromptsHandler(rr, req, nil)

	assert.Equal(t, http.StatusForbidden, rr.Code)
	assert.NotContains(t, rr.Body.String(), "partial-workspace")
	client.AssertExpectations(t)
	client.AssertNumberOfCalls(t, "ListPrompts", 2)
}

func TestListPromptsGlobalLaterPageError(t *testing.T) {
	for _, tt := range []struct {
		name string
		err  error
	}{
		{name: "upstream failure", err: fmt.Errorf("connection refused")},
		{name: "namespace timeout", err: context.DeadlineExceeded},
	} {
		t.Run(tt.name, func(t *testing.T) {
			userClient := &mlflowpkg.MockClient{}
			userClient.On("ListPrompts", tmock.Anything, tmock.Anything).
				Return(&promptregistry.PromptList{Prompts: []promptregistry.Prompt{{Name: "workspace-prompt"}}}, nil).Once()
			globalClient := &mlflowpkg.MockClient{}
			globalClient.On("ListPrompts", tmock.Anything, tmock.Anything).
				Return(&promptregistry.PromptList{
					Prompts:       []promptregistry.Prompt{{Name: "partial-global"}},
					NextPageToken: "page-2",
				}, nil).Once()
			globalClient.On("ListPrompts", tmock.Anything, tmock.Anything).Return(nil, tt.err).Once()
			factory := &mlflowpkg.MockFactory{}
			factory.On("GetClient", tmock.Anything, "test-token", "global-ns").Return(globalClient, nil).Once()
			app := newTestAppWithGlobalNamespaces([]string{"global-ns"}, factory)
			req := httptest.NewRequest(http.MethodGet, "/api/v1/prompts?workspace=my-project", nil)
			req = requestWithMLflowClient(req, userClient)
			req = withWorkspace(withIdentityToken(req, "test-token"), "my-project")
			rr := httptest.NewRecorder()

			app.MLflowListPromptsHandler(rr, req, nil)

			require.Equal(t, http.StatusOK, rr.Code)
			var envelope PromptsEnvelope
			require.NoError(t, json.NewDecoder(rr.Body).Decode(&envelope))
			require.Len(t, envelope.Data.Prompts, 1)
			assert.Equal(t, "workspace-prompt", envelope.Data.Prompts[0].Name)
			assert.Equal(t, []string{"global-ns"}, envelope.Data.FailedNamespaces)
			userClient.AssertExpectations(t)
			globalClient.AssertExpectations(t)
			factory.AssertExpectations(t)
			globalClient.AssertNumberOfCalls(t, "ListPrompts", 2)
		})
	}
}
