package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"testing"

	httpclient "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/httpclient"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/models"
	"github.com/stretchr/testify/require"
)

func TestListConnectionsValidatesEveryItem(t *testing.T) {
	var valid models.Connection
	require.NoError(t, json.Unmarshal([]byte(`{
		"metadata":{"id":"550e8400-e29b-41d4-a716-446655440001"},
		"resource":{"name":"warehouse","data_connection_type_id":"550e8400-e29b-41d4-a716-446655440003","format":"tabular"},
		"status":{"state":"ready"}
	}`), &valid))
	for _, tc := range []struct {
		name   string
		mutate func(map[string]any)
	}{
		{"missing id", func(c map[string]any) { delete(c["metadata"].(map[string]any), "id") }},
		{"missing name", func(c map[string]any) { delete(c["resource"].(map[string]any), "name") }},
		{"missing type id", func(c map[string]any) { delete(c["resource"].(map[string]any), "data_connection_type_id") }},
		{"missing format", func(c map[string]any) { delete(c["resource"].(map[string]any), "format") }},
		{"invalid format", func(c map[string]any) { c["resource"].(map[string]any)["format"] = "unsupported" }},
		{"missing state", func(c map[string]any) { delete(c["status"].(map[string]any), "state") }},
		{"unsupported state", func(c map[string]any) { c["status"].(map[string]any)["state"] = "pending" }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body, err := json.Marshal(valid)
			require.NoError(t, err)
			var invalid map[string]any
			require.NoError(t, json.Unmarshal(body, &invalid))
			tc.mutate(invalid)
			// A valid first entry must not escape as a partial result.
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				require.NoError(t, json.NewEncoder(w).Encode(map[string]any{"items": []any{valid, invalid}}))
			}))
			defer upstream.Close()
			client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
			require.NoError(t, err)
			connections, err := NewDataConnectHubRepository(client, slog.Default(), nil, "").ListConnections(context.Background())
			var invalidResponse *InvalidUpstreamResponseError
			require.ErrorAs(t, err, &invalidResponse)
			require.Nil(t, connections)
		})
	}
}

func TestGetConnectionRejectsInvalidUpstreamConnection(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := w.Write([]byte(`{}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()
	client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
	require.NoError(t, err)
	_, err = NewDataConnectHubRepository(client, slog.Default(), nil, "").GetConnection(context.Background(), "550e8400-e29b-41d4-a716-446655440001")
	var invalidResponse *InvalidUpstreamResponseError
	require.ErrorAs(t, err, &invalidResponse)
}

func TestGetConnectionTypeValidatesReturnedID(t *testing.T) {
	for _, tc := range []struct {
		name      string
		id        string
		wantError bool
	}{
		{"same UUID", "550e8400-e29b-41d4-a716-446655440003", false},
		{"equivalent uppercase UUID", "550E8400-E29B-41D4-A716-446655440003", false},
		{"different UUID", "550e8400-e29b-41d4-a716-446655440007", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, err := w.Write([]byte(`{
					"metadata":{"id":"` + tc.id + `","created_at":"2026-09-08T16:00:00Z","updated_at":"2026-09-09T16:00:00Z"},
					"resource":{"name":"Provider type","provider":"provider","credentials_fields":[]},
					"status":{"flight_ready":true}
				}`))
				require.NoError(t, err)
			}))
			defer upstream.Close()
			client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
			require.NoError(t, err)
			connectionType, err := NewDataConnectHubRepository(client, slog.Default(), nil, "").GetConnectionType(context.Background(), "550e8400-e29b-41d4-a716-446655440003")
			if tc.wantError {
				var invalidResponse *InvalidUpstreamResponseError
				require.ErrorAs(t, err, &invalidResponse)
				require.ErrorContains(t, err, "connection type response ID does not match the requested ID")
				return
			}
			require.NoError(t, err)
			require.Equal(t, tc.id, connectionType.Metadata.ID)
		})
	}
}

func TestListConnectionsPreservesEmptyList(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, err := w.Write([]byte(`{"items":[]}`))
		require.NoError(t, err)
	}))
	defer upstream.Close()
	client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
	require.NoError(t, err)
	connections, err := NewDataConnectHubRepository(client, slog.Default(), nil, "").ListConnections(context.Background())
	require.NoError(t, err)
	require.NotNil(t, connections)
	require.Empty(t, connections)
}

func TestDataConnectHubListsValidateEnvelope(t *testing.T) {
	for _, body := range []string{`{"items":[]}`, `{"items":null}`, `{}`, `{"items":false}`, `{"items":{}}`, `{"items":[`, `null`, `[]`} {
		t.Run(body, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				_, err := w.Write([]byte(body))
				require.NoError(t, err)
			}))
			defer upstream.Close()
			client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
			require.NoError(t, err)
			repository := NewDataConnectHubRepository(client, slog.Default(), nil, "")
			for name, list := range map[string]func() (any, error){
				"connections":      func() (any, error) { return repository.ListConnections(context.Background()) },
				"connection types": func() (any, error) { return repository.ListConnectionTypes(context.Background()) },
				"referenced connection types": func() (any, error) {
					return repository.ListConnectionTypesByIDs(context.Background(), []string{"550e8400-e29b-41d4-a716-446655440003"})
				},
			} {
				t.Run(name, func(t *testing.T) {
					items, err := list()
					if body == `{"items":[]}` {
						require.NoError(t, err)
						require.NotNil(t, items)
						require.Empty(t, items)
						return
					}
					var invalidResponse *InvalidUpstreamResponseError
					require.ErrorAs(t, err, &invalidResponse)
					require.Nil(t, items)
				})
			}
		})
	}
}

func TestDataConnectHubRepositoryHonorsCancellation(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-r.Context().Done()
	}))
	defer upstream.Close()
	client, err := httpclient.NewHTTPClient(slog.Default(), "", upstream.URL, nil, false, nil)
	require.NoError(t, err)
	repository := NewDataConnectHubRepository(client, slog.Default(), nil, "")
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	_, err = repository.ListConnections(ctx)
	require.True(t, errors.Is(err, context.Canceled), "got %v", err)
}

func TestDataConnectHubRepositoryRejectsInvalidTypeIDs(t *testing.T) {
	// No HTTP transport is needed: reject unsafe IDs before making a request.
	repository := NewDataConnectHubRepository(nil, slog.Default(), nil, "")
	for _, id := range []string{"..", "", "../connections", "not-a-uuid"} {
		_, err := repository.GetConnectionType(context.Background(), id)
		require.Error(t, err)
	}
}
