package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	sdkmlflow "github.com/opendatahub-io/mlflow-go/mlflow"
	"github.com/opendatahub-io/mlflow-go/mlflow/promptregistry"
	mlflowpkg "github.com/opendatahub-io/mlflow/bff/internal/integrations/mlflow"
	"github.com/opendatahub-io/mlflow/bff/internal/models"
	"github.com/stretchr/testify/assert"
	tmock "github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"
)

func TestListAllPromptsCollectsPages(t *testing.T) {
	mockClient := &mlflowpkg.MockClient{}
	now := time.Date(2026, 1, 15, 10, 30, 0, 0, time.UTC)
	mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{
			Prompts: []promptregistry.Prompt{{
				Name:              "greeting",
				Description:       "A greeting prompt",
				LatestVersion:     3,
				ModelConfig:       &promptregistry.PromptModelConfig{Provider: "openai", ModelName: "gpt-4o"},
				Tags:              map[string]string{"team": "support"},
				CreationTimestamp: now,
			}},
			NextPageToken: "second-page",
		}, nil).Once()
	mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{
			Prompts: []promptregistry.Prompt{{
				Name:              "summary",
				Description:       "A summary prompt without model config",
				LatestVersion:     1,
				CreationTimestamp: now.Add(time.Hour),
			}},
		}, nil).Once()

	result, truncated, err := NewPromptsRepository().ListAllPrompts(contextWithMockClient(mockClient), "")

	require.NoError(t, err)
	assert.False(t, truncated)
	require.NotNil(t, result)
	assert.Equal(t, []models.Prompt{
		{
			Name:              "greeting",
			Description:       "A greeting prompt",
			LatestVersion:     3,
			ModelConfig:       &models.PromptModelConfig{Provider: "openai", ModelName: "gpt-4o"},
			Tags:              map[string]string{"team": "support"},
			CreationTimestamp: now,
		},
		{
			Name:              "summary",
			Description:       "A summary prompt without model config",
			LatestVersion:     1,
			CreationTimestamp: now.Add(time.Hour),
		},
	}, result.Prompts)
	mockClient.AssertExpectations(t)
	mockClient.AssertNumberOfCalls(t, "ListPrompts", 2)
}

func TestListAllPromptsEmpty(t *testing.T) {
	mockClient := &mlflowpkg.MockClient{}
	mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{}, nil).Once()

	result, truncated, err := NewPromptsRepository().ListAllPromptsWithClient(context.Background(), mockClient, "")

	require.NoError(t, err)
	assert.False(t, truncated)
	require.NotNil(t, result)
	assert.Empty(t, result.Prompts)
	mockClient.AssertExpectations(t)
}

func TestListAllPromptsMissingContextClient(t *testing.T) {
	result, truncated, err := NewPromptsRepository().ListAllPrompts(context.Background(), "")

	require.ErrorContains(t, err, "missing MLflow client in context")
	assert.Nil(t, result)
	assert.False(t, truncated)
}

func TestListAllPromptsPageError(t *testing.T) {
	upstreamErr := errors.New("upstream unavailable")
	for _, tt := range []struct {
		name      string
		firstPage bool
		err       error
	}{
		{name: "first page", firstPage: true, err: upstreamErr},
		{name: "later page", err: upstreamErr},
		{name: "later page canceled", err: context.Canceled},
		{name: "later page deadline exceeded", err: context.DeadlineExceeded},
	} {
		t.Run(tt.name, func(t *testing.T) {
			mockClient := &mlflowpkg.MockClient{}
			if !tt.firstPage {
				mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
					Return(&promptregistry.PromptList{
						Prompts:       []promptregistry.Prompt{{Name: "partial-result"}},
						NextPageToken: "second-page",
					}, nil).Once()
			}
			mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
				Return(nil, tt.err).Once()

			result, truncated, err := NewPromptsRepository().ListAllPromptsWithClient(context.Background(), mockClient, "")

			require.ErrorIs(t, err, tt.err)
			assert.NotEqual(t, tt.err.Error(), err.Error(), "the upstream error should be wrapped")
			assert.Nil(t, result, "a failed page must not return partial results")
			assert.False(t, truncated)
			mockClient.AssertExpectations(t)
		})
	}
}

func TestListAllPromptsRepeatedToken(t *testing.T) {
	mockClient := &mlflowpkg.MockClient{}
	mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{
			Prompts:       []promptregistry.Prompt{{Name: "first"}},
			NextPageToken: "same-page",
		}, nil).Once()
	mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
		Return(&promptregistry.PromptList{
			Prompts:       []promptregistry.Prompt{{Name: "second"}},
			NextPageToken: "same-page",
		}, nil).Once()

	result, truncated, err := NewPromptsRepository().ListAllPromptsWithClient(context.Background(), mockClient, "")

	require.NoError(t, err)
	assert.False(t, truncated)
	require.NotNil(t, result)
	require.Len(t, result.Prompts, 2)
	assert.Equal(t, "first", result.Prompts[0].Name)
	assert.Equal(t, "second", result.Prompts[1].Name)
	mockClient.AssertExpectations(t)
	mockClient.AssertNumberOfCalls(t, "ListPrompts", 2)
}

func TestListAllPromptsPageCap(t *testing.T) {
	require.Equal(t, 10, MaxPromptPages)
	for _, tt := range []struct {
		name       string
		finalToken string
		truncated  bool
	}{
		{name: "more pages remain", finalToken: "page-11", truncated: true},
		{name: "last page completes", finalToken: ""},
		{name: "last page repeats token", finalToken: "page-10"},
	} {
		t.Run(tt.name, func(t *testing.T) {
			mockClient := &mlflowpkg.MockClient{}
			for page := 1; page <= MaxPromptPages; page++ {
				nextToken := fmt.Sprintf("page-%d", page+1)
				if page == MaxPromptPages {
					nextToken = tt.finalToken
				}
				mockClient.On("ListPrompts", tmock.Anything, tmock.Anything).
					Return(&promptregistry.PromptList{
						Prompts:       []promptregistry.Prompt{{Name: fmt.Sprintf("prompt-%d", page)}},
						NextPageToken: nextToken,
					}, nil).Once()
			}

			result, truncated, err := NewPromptsRepository().ListAllPromptsWithClient(context.Background(), mockClient, "")

			require.NoError(t, err)
			assert.Equal(t, tt.truncated, truncated)
			require.NotNil(t, result)
			require.Len(t, result.Prompts, MaxPromptPages)
			for i, prompt := range result.Prompts {
				assert.Equal(t, fmt.Sprintf("prompt-%d", i+1), prompt.Name)
			}
			mockClient.AssertExpectations(t)
			mockClient.AssertNumberOfCalls(t, "ListPrompts", MaxPromptPages)
		})
	}
}

func TestListAllPromptsRequestOptions(t *testing.T) {
	for _, tt := range []struct {
		name       string
		nameFilter string
		wantFilter string
	}{
		{
			name:       "prefix filter on every page",
			nameFilter: "greeting",
			wantFilter: "tags.`mlflow.prompt.is_prompt` = 'true' AND name LIKE 'greeting%'",
		},
		{
			name:       "no name filter",
			wantFilter: "tags.`mlflow.prompt.is_prompt` = 'true'",
		},
	} {
		t.Run(tt.name, func(t *testing.T) {
			var calls atomic.Int32
			server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				page := calls.Add(1)
				assert.Equal(t, http.MethodGet, r.Method)
				assert.Equal(t, "/api/2.0/mlflow/registered-models/search", r.URL.Path)
				query := r.URL.Query()
				assert.Equal(t, "1000", query.Get("max_results"))
				assert.Equal(t, tt.wantFilter, query.Get("filter"))
				response := map[string]any{"registered_models": []any{}}
				switch page {
				case 1:
					assert.False(t, query.Has("page_token"), "the first request must omit page_token")
					response["next_page_token"] = "next-page"
				case 2:
					assert.Equal(t, "next-page", query.Get("page_token"))
				default:
					t.Errorf("unexpected page request %d", page)
				}
				w.Header().Set("Content-Type", "application/json")
				assert.NoError(t, json.NewEncoder(w).Encode(response))
			}))
			defer server.Close()
			client, err := mlflowpkg.NewClient(
				sdkmlflow.WithTrackingURI(server.URL),
				sdkmlflow.WithHTTPClient(server.Client()),
			)
			require.NoError(t, err)

			result, truncated, err := NewPromptsRepository().ListAllPromptsWithClient(context.Background(), client, tt.nameFilter)

			require.NoError(t, err)
			assert.False(t, truncated)
			require.NotNil(t, result)
			assert.Empty(t, result.Prompts)
			assert.EqualValues(t, 2, calls.Load())
		})
	}
}
