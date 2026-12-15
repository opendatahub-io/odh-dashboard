package repositories

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"strings"
	"testing"

	"github.com/opendatahub-io/data-registry/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-registry/bff/internal/integrations/bffclient/bffmocks"
	"github.com/stretchr/testify/require"
)

const dchConnectionsFixture = `{"data":[{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440000","tenant_id":"project-a"},"resource":{"name":"Production data","data_connection_type_id":"s3","data_connection_type":{"metadata":{"id":"s3"},"resource":{"provider":"s3"}},"credentials_ref":{"secret":"must-not-be-relayed"},"properties":{"password":"must-not-be-relayed"}}}]}`
const dchConnectionsWithTwoUnresolvedTypesFixture = `{"data":[{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440000","tenant_id":"project-a"},"resource":{"name":"Production data","data_connection_type_id":"missing-one"}},{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440002","tenant_id":"project-a"},"resource":{"name":"Archive data","data_connection_type_id":"missing-two"}}]}`

func TestGetDCHConnections(t *testing.T) {
	for _, tt := range []struct {
		name, connections                    string
		connectionErr                        error
		wantCount                            int
		wantWarning, wantError, wantFallback bool
	}{
		{name: "resolves opaque type ID from embedded type and excludes credentials", connections: dchConnectionsFixture, wantCount: 1},
		{name: "empty is successful", connections: `{"data":[]}`},
		{name: "unresolved type warns", connections: strings.Replace(dchConnectionsFixture, `,"data_connection_type":{"metadata":{"id":"s3"},"resource":{"provider":"s3"}}`, "", 1), wantWarning: true},
		{name: "multiple unresolved types produce one warning", connections: dchConnectionsWithTwoUnresolvedTypesFixture, wantWarning: true},
		{name: "partial result", connections: strings.Replace(dchConnectionsFixture, `}]}`, `},{"metadata":{"id":"550e8400-e29b-41d4-a716-446655440002","tenant_id":"project-a"},"resource":{"name":"Archive data","data_connection_type_id":"missing"}}]}`, 1), wantCount: 1, wantWarning: true},
		{name: "absent envelope", connections: `{}`, wantError: true},
		{name: "null list", connections: `{"data":null}`, wantError: true},
		{name: "malformed JSON", connections: `{`, wantError: true},
		{name: "rejects connection IDs that cannot be persisted by Data Registry", connections: strings.ReplaceAll(dchConnectionsFixture, "550e8400-e29b-41d4-a716-446655440000", "connection-1"), wantError: true},
		{name: "accepts connection without tenant ID", connections: strings.Replace(dchConnectionsFixture, `,"tenant_id":"project-a"`, "", 1), wantCount: 1},
		{name: "rejects empty tenant ID", connections: strings.Replace(dchConnectionsFixture, `"tenant_id":"project-a"`, `"tenant_id":""`, 1), wantError: true},
		{name: "wrong project", connections: strings.ReplaceAll(dchConnectionsFixture, "project-a", "project-b"), wantError: true},
		{name: "rejects embedded type ID mismatch", connections: strings.Replace(dchConnectionsFixture, `"id":"s3"`, `"id":"postgresql"`, 1), wantError: true},
		{name: "rejects missing provider", connections: strings.Replace(dchConnectionsFixture, `"provider":"s3"`, `"provider":""`, 1), wantError: true},
		{name: "connection list endpoint not found", connectionErr: bffclient.NewNotFoundError(bffclient.BFFTargetDCH, "not found"), wantError: true, wantFallback: true},
		{name: "connection request unavailable", connectionErr: bffclient.NewServerUnavailableError(bffclient.BFFTargetDCH), wantError: true, wantFallback: true},
		{name: "connection request timeout", connectionErr: bffclient.NewTimeoutError(bffclient.BFFTargetDCH), wantError: true, wantFallback: true},
		{name: "connection type access denial allows fallback", connectionErr: bffclient.NewForbiddenError(bffclient.BFFTargetDCH, "denied"), wantError: true, wantFallback: true},
		{name: "upstream invalid response forbids fallback", connectionErr: bffclient.NewBFFClientErrorWithTarget(bffclient.ErrCodeUpstreamInvalidResponse, "invalid response", bffclient.BFFTargetDCH, 500), wantError: true},
		{name: "request error forbids fallback", connectionErr: bffclient.NewBadRequestError(bffclient.BFFTargetDCH, "bad request"), wantError: true},
	} {
		t.Run(tt.name, func(t *testing.T) {
			client := bffmocks.NewMockBFFClient(bffclient.BFFTargetDCH)
			calls := 0
			client.CallHandler = func(_ context.Context, method, path string, _ interface{}, response interface{}) error {
				require.Equal(t, "GET", method)
				calls++
				require.Equal(t, "/connections?namespace=project-a&resolve_connection_types=true", path)
				if tt.connectionErr != nil {
					return tt.connectionErr
				}
				if err := json.Unmarshal([]byte(tt.connections), response); err != nil {
					return invalidDCHResponse()
				}
				return nil
			}
			result, metadata, err := NewConnectionRepository().GetDCHConnections(context.Background(), client, "project-a", slog.New(slog.NewTextHandler(io.Discard, nil)))
			require.Equal(t, 1, calls)
			if tt.wantError {
				require.Error(t, err)
				require.Equal(t, tt.wantFallback, DCHFallbackAllowed(err))
				require.Nil(t, result)
				return
			}
			require.NoError(t, err)
			require.NotNil(t, result)
			require.Len(t, result, tt.wantCount)
			require.Equal(t, tt.wantWarning, metadata != nil)
			if tt.wantWarning {
				require.Len(t, metadata.Warnings, 1)
				require.Equal(t, "UNRESOLVED_CONNECTION_TYPE", metadata.Warnings[0].Code)
			}
			if len(result) > 0 {
				require.Equal(t, "dch", result[0].Type)
				require.Equal(t, "s3", *result[0].ConnectionType)
				require.Equal(t, "Production data", result[0].Name)
				body, err := json.Marshal(result)
				require.NoError(t, err)
				require.NotContains(t, string(body), "must-not-be-relayed")
			}
		})
	}
}

func TestReclassifyDCHListNotFoundPreservesCause(t *testing.T) {
	original := bffclient.NewNotFoundError(bffclient.BFFTargetDCH, "private upstream detail")
	classified := reclassifyDCHListNotFound(original)

	var upstream *bffclient.BFFClientError
	require.ErrorAs(t, classified, &upstream)
	require.Equal(t, errCodeDCHListEndpointNotFound, upstream.Code)
	require.Same(t, original, errors.Unwrap(classified))
	require.True(t, DCHFallbackAllowed(classified))
	require.NotContains(t, classified.Error(), "private upstream detail")
}
