package models

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/stretchr/testify/require"
)

const validConnectionTypeJSON = `{
	"metadata":{"id":"550e8400-e29b-41d4-a716-446655440003","created_at":"2026-01-01T00:00:00Z","updated_at":"2026-01-01T01:00:00+01:00"},
	"resource":{"name":"PostgreSQL","provider":"postgres","credentials_fields":[{"name":"url","label":"URL","required":false,"type":"string"}]},
	"status":{"flight_ready":false}
}`

func TestConnectionTypeRejectsMissingOrNullRequiredProperties(t *testing.T) {
	for _, property := range []string{
		"metadata", "resource", "metadata.id", "metadata.created_at", "metadata.updated_at",
		"resource.name", "resource.provider", "resource.credentials_fields",
		"field.name", "field.label", "field.required", "field.type", "status", "status.flight_ready",
	} {
		for _, null := range []bool{false, true} {
			if property == "status" && !null {
				continue // The status object is optional, but cannot be null.
			}
			t.Run(property+map[bool]string{false: "/missing", true: "/null"}[null], func(t *testing.T) {
				var object map[string]any
				require.NoError(t, json.Unmarshal([]byte(validConnectionTypeJSON), &object))
				target := object
				parts := strings.Split(property, ".")
				if parts[0] == "field" {
					target = object["resource"].(map[string]any)["credentials_fields"].([]any)[0].(map[string]any)
				} else if len(parts) == 2 {
					target = object[parts[0]].(map[string]any)
				}
				name := parts[len(parts)-1]
				if null {
					target[name] = nil
				} else {
					delete(target, name)
				}
				body, err := json.Marshal(object)
				require.NoError(t, err)
				var connectionType ConnectionType
				require.Error(t, json.Unmarshal(body, &connectionType))
			})
		}
	}
}

func TestConnectionTypeRejectsInvalidJSONTypes(t *testing.T) {
	for _, replacement := range []struct{ from, to string }{
		{`"name":"PostgreSQL"`, `"name":123`},
		{`"name":"url"`, `"name":123`},
		{`"label":"URL"`, `"label":123`},
		{`"required":false`, `"required":"false"`},
		{`"type":"string"`, `"type":false`},
		{`"credentials_fields":[{"name":"url","label":"URL","required":false,"type":"string"}]`, `"credentials_fields":[null]`},
	} {
		t.Run(replacement.to, func(t *testing.T) {
			var connectionType ConnectionType
			body := strings.Replace(validConnectionTypeJSON, replacement.from, replacement.to, 1)
			require.Error(t, json.Unmarshal([]byte(body), &connectionType))
		})
	}
}

func TestValidateConnectionType(t *testing.T) {
	for _, tc := range []struct {
		name    string
		mutate  func(*ConnectionType)
		wantErr bool
	}{
		{"valid with false booleans", func(*ConnectionType) {}, false},
		{"uppercase UUID", func(c *ConnectionType) { c.Metadata.ID = strings.ToUpper(c.Metadata.ID) }, false},
		{"empty credentials fields", func(c *ConnectionType) { c.Resource.CredentialsFields = []ConnectionTypeCredentialField{} }, false},
		{"invalid UUID", func(c *ConnectionType) { c.Metadata.ID = "not-a-uuid" }, true},
		{"noncanonical UUID", func(c *ConnectionType) { c.Metadata.ID = strings.ReplaceAll(c.Metadata.ID, "-", "") }, true},
		{"missing created at", func(c *ConnectionType) { c.Metadata.CreatedAt = "" }, true},
		{"invalid created at", func(c *ConnectionType) { c.Metadata.CreatedAt = "yesterday" }, true},
		{"missing updated at", func(c *ConnectionType) { c.Metadata.UpdatedAt = "" }, true},
		{"invalid updated at", func(c *ConnectionType) { c.Metadata.UpdatedAt = "2026-01-01" }, true},
		{"nil credentials fields", func(c *ConnectionType) { c.Resource.CredentialsFields = nil }, true},
		{"empty tag", func(c *ConnectionType) { c.Resource.Tags = []string{""} }, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var connectionType ConnectionType
			require.NoError(t, json.Unmarshal([]byte(validConnectionTypeJSON), &connectionType))
			require.False(t, connectionType.Resource.CredentialsFields[0].Required)
			tc.mutate(&connectionType)
			err := ValidateConnectionType(connectionType)
			if tc.wantErr {
				require.Error(t, err)
			} else {
				require.NoError(t, err)
			}
		})
	}
}

func TestConnectionTypeEnumValues(t *testing.T) {
	for _, tc := range []struct {
		name    string
		body    string
		want    []EnumValue
		wantErr bool
	}{
		{name: "omitted"},
		{name: "null", body: `null`},
		{name: "empty array", body: `[]`, want: []EnumValue{}},
		{name: "valid items", body: `[{"value":"x","label":"X"},{"value":"y","label":"Y"}]`, want: []EnumValue{{Value: "x", Label: "X"}, {Value: "y", Label: "Y"}}},
		{name: "empty strings", body: `[{"value":"","label":""}]`, want: []EnumValue{{}}},
		{name: "missing value", body: `[{"label":"X"}]`, wantErr: true},
		{name: "missing label", body: `[{"value":"x"}]`, wantErr: true},
		{name: "null value", body: `[{"value":null,"label":"X"}]`, wantErr: true},
		{name: "null label", body: `[{"value":"x","label":null}]`, wantErr: true},
		{name: "number value", body: `[{"value":1,"label":"X"}]`, wantErr: true},
		{name: "boolean label", body: `[{"value":"x","label":false}]`, wantErr: true},
		{name: "null item", body: `[null]`, wantErr: true},
		{name: "scalar item", body: `[42]`, wantErr: true},
		{name: "array item", body: `[[]]`, wantErr: true},
		{name: "object instead of array", body: `{"value":"x","label":"X"}`, wantErr: true},
		{name: "invalid second item", body: `[{"value":"x","label":"X"},{"value":"y"}]`, wantErr: true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			body := validConnectionTypeJSON
			if tc.body != "" {
				body = strings.Replace(body, `"type":"string"`, `"type":"string","enum_values":`+tc.body, 1)
			}
			var connectionType ConnectionType
			err := json.Unmarshal([]byte(body), &connectionType)
			if tc.wantErr {
				require.Error(t, err)
				return
			}
			require.NoError(t, err)
			require.NoError(t, ValidateConnectionType(connectionType))
			require.Equal(t, tc.want, connectionType.Resource.CredentialsFields[0].EnumValues)
			encoded, err := json.Marshal(connectionType)
			require.NoError(t, err)
			if tc.body == "" || tc.body == "null" {
				require.NotContains(t, string(encoded), `"enum_values"`)
			} else {
				var roundTrip ConnectionType
				require.NoError(t, json.Unmarshal(encoded, &roundTrip))
				require.Equal(t, connectionType, roundTrip)
			}
		})
	}
}

func TestConnectionTypeOptionalBooleans(t *testing.T) {
	for _, property := range []string{"multiple", "sensitive"} {
		for _, tc := range []struct {
			name    string
			body    string
			wantErr bool
		}{
			{name: "omitted"},
			{name: "false", body: `false`},
			{name: "true", body: `true`},
			{name: "null", body: `null`, wantErr: true},
			{name: "number", body: `0`, wantErr: true},
			{name: "string", body: `"false"`, wantErr: true},
		} {
			t.Run(property+"/"+tc.name, func(t *testing.T) {
				body := validConnectionTypeJSON
				if tc.body != "" {
					body = strings.Replace(body, `"type":"string"`, `"type":"string","`+property+`":`+tc.body, 1)
				}
				var connectionType ConnectionType
				err := json.Unmarshal([]byte(body), &connectionType)
				if tc.wantErr {
					require.Error(t, err)
					return
				}
				require.NoError(t, err)
				require.NoError(t, ValidateConnectionType(connectionType))
				field := connectionType.Resource.CredentialsFields[0]
				if property == "multiple" {
					require.Equal(t, tc.body == "true", field.Multiple)
				} else if tc.body == "" {
					require.Nil(t, field.Sensitive)
				} else {
					require.NotNil(t, field.Sensitive)
					require.Equal(t, tc.body == "true", *field.Sensitive)
				}
			})
		}
	}
}
