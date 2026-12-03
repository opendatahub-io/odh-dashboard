package models

import (
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

func TestValidateConnectionUUIDs(t *testing.T) {
	const validID = "550e8400-e29b-41d4-a716-446655440001"
	for _, field := range []string{"metadata.id", "resource.data_connection_type_id"} {
		t.Run(field, func(t *testing.T) {
			for _, tc := range []struct {
				name    string
				id      string
				wantErr bool
			}{
				{name: "lowercase", id: validID},
				{name: "uppercase", id: strings.ToUpper(validID)},
				{name: "mixed case", id: "550E8400-e29B-41d4-A716-446655440001"},
				{name: "empty", id: "", wantErr: true},
				{name: "invalid", id: "not-a-uuid", wantErr: true},
				{name: "nonhex", id: "550g8400-e29b-41d4-a716-446655440001", wantErr: true},
				{name: "compact", id: strings.ReplaceAll(validID, "-", ""), wantErr: true},
				{name: "braces", id: "{" + validID + "}", wantErr: true},
				{name: "URN", id: "urn:uuid:" + validID, wantErr: true},
				{name: "leading space", id: " " + validID, wantErr: true},
				{name: "trailing newline", id: validID + "\n", wantErr: true},
			} {
				t.Run(tc.name, func(t *testing.T) {
					var connection Connection
					connection.Metadata.ID = validID
					connection.Resource.Name = "warehouse"
					connection.Resource.DataConnectionTypeID = validID
					connection.Resource.Format = "tabular"
					connection.Status.State = "ready"
					if field == "metadata.id" {
						connection.Metadata.ID = tc.id
					} else {
						connection.Resource.DataConnectionTypeID = tc.id
					}
					err := ValidateConnection(connection)
					if tc.wantErr {
						require.Error(t, err)
					} else {
						require.NoError(t, err)
					}
				})
			}
		})
	}
}

func TestValidateConnectionState(t *testing.T) {
	for _, tc := range []struct {
		state   string
		wantErr bool
	}{
		{state: "ready"},
		{state: "ingestion_not_ready"},
		{state: "not_ready"},
		{state: "pending", wantErr: true},
		{state: "READY", wantErr: true},
		{state: "", wantErr: true},
	} {
		t.Run(tc.state, func(t *testing.T) {
			var connection Connection
			connection.Metadata.ID = "550e8400-e29b-41d4-a716-446655440001"
			connection.Resource.Name = "warehouse"
			connection.Resource.DataConnectionTypeID = "550e8400-e29b-41d4-a716-446655440003"
			connection.Resource.Format = "tabular"
			connection.Status.State = tc.state
			err := ValidateConnection(connection)
			if tc.wantErr {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
			}
		})
	}
}
