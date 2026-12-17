//go:build contract

package api

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"testing"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/constants"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	"github.com/stretchr/testify/require"
)

// TestConnectionTypeResolutionContractServer exercises production handlers with
// controlled upstream responses. The shared contract runner manages its lifetime.
func TestConnectionTypeResolutionContractServer(t *testing.T) {
	if os.Getenv("CONTRACT_FIXTURE_SERVER") != "true" {
		t.Skip("managed by the central contract runner")
	}
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		namespace := r.Header.Get("X-Tenant-ID")
		for _, target := range []string{"connections", "connection-types"} {
			prefix := "envelope-" + target + "-"
			if strings.HasPrefix(namespace, prefix) && strings.HasSuffix(r.URL.Path, "/"+target) {
				body := map[string]string{
					"empty":     `{"items":[]}`,
					"null":      `{"items":null}`,
					"missing":   `{}`,
					"non-array": `{"items":false}`,
					"malformed": `{"items":[`,
				}[strings.TrimPrefix(namespace, prefix)]
				w.Header().Set("Content-Type", "application/json")
				_, err := w.Write([]byte(body))
				require.NoError(t, err)
				return
			}
		}
		connections := mockConnections(namespace)[:1]
		if namespace == "empty-connection-name" {
			connections[0].Resource.Name = ""
		}
		if r.Method == http.MethodPost {
			if strings.HasSuffix(r.URL.Path, "/test/credentials") {
				w.WriteHeader(http.StatusNoContent)
			} else {
				w.WriteHeader(http.StatusCreated)
				require.NoError(t, json.NewEncoder(w).Encode(connections[0]))
			}
			return
		}
		if strings.HasPrefix(namespace, "state-") {
			connections[0].Status.State = strings.ReplaceAll(strings.TrimPrefix(namespace, "state-"), "-", "_")
		}
		var payload any
		if strings.Contains(r.URL.Path, "connection-types") {
			if namespace == "missing-types" && !strings.HasSuffix(r.URL.Path, "/connection-types") {
				w.Header().Set("Content-Type", "application/json")
				w.WriteHeader(http.StatusNotFound)
				require.NoError(t, json.NewEncoder(w).Encode(map[string]string{"code": "404", "message": "connection type not found"}))
				return
			}
			connectionType := mockConnectionTypes(namespace)[0]
			body, err := json.Marshal(connectionType)
			require.NoError(t, err)
			var object map[string]any
			require.NoError(t, json.Unmarshal(body, &object))
			resource := object["resource"].(map[string]any)
			metadata := object["metadata"].(map[string]any)
			field := resource["credentials_fields"].([]any)[0].(map[string]any)
			enumValues, ok := field["enum_values"].([]any)
			if !ok || len(enumValues) == 0 {
				http.Error(w, "contract fixture requires a non-empty enum_values array on the first credential field", http.StatusInternalServerError)
				return
			}
			enumValue, ok := enumValues[0].(map[string]any)
			if !ok || enumValue == nil {
				http.Error(w, "contract fixture requires the first enum value to be an object", http.StatusInternalServerError)
				return
			}
			if strings.HasPrefix(namespace, "missing-") || strings.HasPrefix(namespace, "null-") {
				parts := strings.SplitN(namespace, "-", 3)
				if len(parts) == 3 {
					target := map[string]map[string]any{"metadata": metadata, "resource": resource, "field": field, "enum": enumValue}[parts[1]]
					property := strings.ReplaceAll(parts[2], "-", "_")
					if parts[0] == "missing" {
						delete(target, property)
					} else {
						target[property] = nil
					}
				}
			}
			switch namespace {
			case "empty-enum-values":
				field["enum_values"] = []any{}
			case "false-field-booleans":
				field["multiple"], field["sensitive"] = false, false
			case "true-field-booleans":
				field["multiple"], field["sensitive"] = true, true
			case "omitted":
				delete(resource, "credentials_fields")
			case "null":
				resource["credentials_fields"] = nil
			case "empty":
				resource["credentials_fields"] = []any{}
			case "invalid-created-at":
				metadata["created_at"] = "yesterday"
			case "invalid-updated-at":
				metadata["updated_at"] = "2026-01-01"
			case "invalid-type-id":
				metadata["id"] = "not-a-uuid"
			case "optional-credential":
				field["required"] = false
			case "invalid-enum-value":
				enumValue["value"] = 42
			case "invalid-enum-label":
				enumValue["label"] = false
			case "invalid-enum-item":
				field["enum_values"] = []any{nil}
			case "empty-enum-strings":
				enumValue["value"] = ""
				enumValue["label"] = ""
			}
			payload = object
			if strings.HasSuffix(r.URL.Path, "/connection-types") {
				payload = map[string]any{"items": []any{object}}
				if namespace == "missing-types" {
					payload = map[string]any{"items": []any{}}
				}
				if strings.HasPrefix(namespace, "unrelated-") {
					var invalid map[string]any
					require.NoError(t, json.Unmarshal(body, &invalid))
					invalidMetadata := invalid["metadata"].(map[string]any)
					invalidMetadata["id"] = "550e8400-e29b-41d4-a716-446655440099"
					switch namespace {
					case "unrelated-missing-property":
						delete(invalidMetadata, "created_at")
					case "unrelated-invalid-value":
						invalidMetadata["created_at"] = "yesterday"
					case "unrelated-invalid-shape":
						invalid["resource"] = false
					}
					payload = map[string]any{"items": []any{object, invalid}}
				}
			}
		} else if strings.HasSuffix(r.URL.Path, "/connections") {
			switch namespace {
			case "invalid-connection":
				connections = append(connections, Connection{})
			case "empty-connections":
				connections = []Connection{}
			case "mixed-types":
				connections = mockConnections(namespace)
			}
			payload = map[string]any{"items": connections}
		} else {
			payload = connections[0]
		}
		w.Header().Set("Content-Type", "application/json")
		require.NoError(t, json.NewEncoder(w).Encode(payload))
	}))
	t.Cleanup(upstream.Close)
	app := &App{
		config: config.EnvConfig{DataConnectHubAPIURL: upstream.URL, MockK8Client: true},
		logger: slog.New(slog.NewJSONHandler(os.Stderr, nil)),
	}
	router := httprouter.New()
	router.GET("/healthcheck", func(w http.ResponseWriter, _ *http.Request, _ httprouter.Params) {
		w.WriteHeader(http.StatusOK)
	})
	router.GET(ConnectionsPath, app.GetConnectionsHandler)
	router.GET(ConnectionPath, app.GetConnectionHandler)
	router.GET(ConnectionTypesPath, app.GetConnectionTypesHandler)
	router.POST(ConnectionsPath, app.CreateConnectionHandler)
	router.POST(TestCredentialsPath, app.TestCredentialsHandler)
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		identity := &k8s.RequestIdentity{UserID: "test-user", Token: "test-token"}
		ctx := context.WithValue(r.Context(), constants.RequestIdentityKey, identity)
		router.ServeHTTP(w, r.WithContext(ctx))
	}))
	t.Cleanup(server.Close)
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	fmt.Println(server.URL)
	<-ctx.Done()
}
