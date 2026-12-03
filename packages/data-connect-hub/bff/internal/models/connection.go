package models

import (
	"fmt"
	"regexp"
)

var connectionUUIDPattern = regexp.MustCompile(`^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$`)

type Connection struct {
	Metadata struct {
		ID        string `json:"id"`
		TenantID  string `json:"tenant_id,omitempty"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	} `json:"metadata"`
	Resource ConnectionResource `json:"resource"`
	Status   struct {
		State     string `json:"state"`
		Message   string `json:"message,omitempty"`
		UpdatedAt string `json:"updated_at,omitempty"`
	} `json:"status"`
}

type ConnectionResource struct {
	Name                 string          `json:"name"`
	Description          *string         `json:"description,omitempty"`
	DataConnectionTypeID string          `json:"data_connection_type_id"`
	DataConnectionType   *ConnectionType `json:"data_connection_type,omitempty"`
	Format               string          `json:"format"`
	CredentialsRef       struct {
		Secret string `json:"secret"`
	} `json:"credentials_ref"`
	Properties map[string]string `json:"properties"`
}

// NormalizeConnection prepares a connection response without resolved types.
func NormalizeConnection(connection *Connection) {
	if connection.Resource.Properties == nil {
		connection.Resource.Properties = map[string]string{}
	}
	// Only BFF resolution may populate this field.
	connection.Resource.DataConnectionType = nil
}

type ConnectionTypeCredentialField struct {
	Name         string      `json:"name"`
	Label        string      `json:"label"`
	Description  string      `json:"description,omitempty"`
	Required     bool        `json:"required"`
	Type         string      `json:"type"`
	EnumValues   []EnumValue `json:"enum_values,omitzero"`
	DefaultValue string      `json:"default_value,omitempty"`
	Sensitive    *bool       `json:"sensitive,omitempty"`
	Multiple     bool        `json:"multiple"`
}

type ConnectionType struct {
	Metadata struct {
		ID        string `json:"id"`
		TenantID  string `json:"tenant_id,omitempty"`
		CreatedAt string `json:"created_at"`
		UpdatedAt string `json:"updated_at"`
	} `json:"metadata"`
	Resource struct {
		Name              string                          `json:"name"`
		Provider          string                          `json:"provider"`
		Description       string                          `json:"description,omitempty"`
		CredentialsFields []ConnectionTypeCredentialField `json:"credentials_fields"`
		Tags              []string                        `json:"tags,omitzero"`
	} `json:"resource"`
	Status struct {
		FlightReady bool   `json:"flight_ready"`
		FlightURL   string `json:"flight_url,omitempty"`
		Message     string `json:"message,omitempty"`
		UpdatedAt   string `json:"updated_at,omitempty"`
	} `json:"status"`
}

type EnumValue struct {
	Value string `json:"value"`
	Label string `json:"label"`
}

func ValidateConnection(connection Connection) error {
	if connection.Metadata.ID == "" || connection.Resource.Name == "" ||
		connection.Resource.DataConnectionTypeID == "" ||
		(connection.Resource.Format != "tabular" && connection.Resource.Format != "binary") ||
		connection.Status.State == "" {
		return fmt.Errorf("connection response is missing required fields")
	}
	if !connectionUUIDPattern.MatchString(connection.Metadata.ID) {
		return fmt.Errorf("connection response ID must be a valid UUID")
	}
	if !connectionUUIDPattern.MatchString(connection.Resource.DataConnectionTypeID) {
		return fmt.Errorf("connection response data_connection_type_id must be a valid UUID")
	}
	switch connection.Status.State {
	case "ready", "ingestion_not_ready", "not_ready":
	default:
		return fmt.Errorf("connection response has unsupported state %q", connection.Status.State)
	}
	return nil
}
