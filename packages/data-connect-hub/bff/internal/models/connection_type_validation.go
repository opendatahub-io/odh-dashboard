package models

import (
	"bytes"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
)

// Check presence before decoding into value fields, which would otherwise turn
// missing or null strings and booleans into valid-looking zero values.
func requiredJSONProperties(data []byte, names ...string) (map[string]json.RawMessage, error) {
	var properties map[string]json.RawMessage
	if err := json.Unmarshal(data, &properties); err != nil {
		return nil, err
	}
	for _, name := range names {
		value, present := properties[name]
		if !present || bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return nil, fmt.Errorf("upstream response is missing required property %q", name)
		}
	}
	return properties, nil
}

func (connectionType *ConnectionType) UnmarshalJSON(data []byte) error {
	properties, err := requiredJSONProperties(data, "metadata", "resource")
	if err != nil {
		return err
	}
	if _, err := requiredJSONProperties(properties["metadata"], "id", "created_at", "updated_at"); err != nil {
		return err
	}
	if _, err := requiredJSONProperties(properties["resource"], "name", "provider", "credentials_fields"); err != nil {
		return err
	}
	if status, present := properties["status"]; present {
		if _, err := requiredJSONProperties(status, "flight_ready"); err != nil {
			return err
		}
	}
	type plainConnectionType ConnectionType
	var decoded plainConnectionType
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*connectionType = ConnectionType(decoded)
	return nil
}

func (field *ConnectionTypeCredentialField) UnmarshalJSON(data []byte) error {
	properties, err := requiredJSONProperties(data, "name", "label", "required", "type")
	if err != nil {
		return err
	}
	// DCH allows null enum_values, but optional booleans must be non-null when present.
	for _, name := range []string{"multiple", "sensitive"} {
		if value, present := properties[name]; present && bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
			return fmt.Errorf("upstream response property %q must not be null", name)
		}
	}
	type plainCredentialField ConnectionTypeCredentialField
	var decoded plainCredentialField
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*field = ConnectionTypeCredentialField(decoded)
	return nil
}

func (value *EnumValue) UnmarshalJSON(data []byte) error {
	if _, err := requiredJSONProperties(data, "value", "label"); err != nil {
		return err
	}
	type plainEnumValue EnumValue
	var decoded plainEnumValue
	if err := json.Unmarshal(data, &decoded); err != nil {
		return err
	}
	*value = EnumValue(decoded)
	return nil
}

// ValidateConnectionType enforces the ConnectionType schema's value constraints.
// Required property presence and JSON types are checked during decoding.
func ValidateConnectionType(connectionType ConnectionType) error {
	id, err := uuid.Parse(connectionType.Metadata.ID)
	if err != nil || !strings.EqualFold(id.String(), connectionType.Metadata.ID) {
		return fmt.Errorf("connection type response ID must be a valid UUID")
	}
	if _, err := time.Parse(time.RFC3339, connectionType.Metadata.CreatedAt); err != nil {
		return fmt.Errorf("connection type response has invalid created_at: %w", err)
	}
	if _, err := time.Parse(time.RFC3339, connectionType.Metadata.UpdatedAt); err != nil {
		return fmt.Errorf("connection type response has invalid updated_at: %w", err)
	}
	if connectionType.Resource.CredentialsFields == nil {
		return fmt.Errorf("connection type response is missing credentials_fields")
	}
	for _, tag := range connectionType.Resource.Tags {
		if tag == "" {
			return fmt.Errorf("connection type response contains an empty tag")
		}
	}
	return nil
}
