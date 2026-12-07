package models

import (
	"bytes"
	"encoding/json"
	"fmt"
)

// UpstreamConnection ignores embedded connection types supplied by DCH. Only
// explicit BFF resolution may populate Connection.Resource.DataConnectionType.
type UpstreamConnection Connection

func (connection *UpstreamConnection) UnmarshalJSON(data []byte) error {
	properties, err := requiredJSONProperties(data, "resource")
	if err != nil {
		return err
	}
	resource, err := requiredJSONProperties(properties["resource"], "name", "credentials_ref")
	if err != nil {
		return err
	}
	if _, err := requiredJSONProperties(resource["credentials_ref"], "secret"); err != nil {
		return err
	}
	if raw, present := resource["properties"]; present {
		values, err := requiredJSONProperties(raw)
		if err != nil {
			return err
		}
		// Reject null members before string decoding turns them into empty strings.
		for name, value := range values {
			if bytes.Equal(bytes.TrimSpace(value), []byte("null")) {
				return fmt.Errorf("upstream connection property %q must be a string", name)
			}
		}
	}

	var decoded Connection
	// The outer Resource and DataConnectionType fields shadow their embedded
	// counterparts during JSON decoding. This captures and discards the upstream
	// embedded type as raw JSON while decoding the remaining fields into decoded.
	upstream := struct {
		*Connection
		Resource struct {
			*ConnectionResource
			DataConnectionType json.RawMessage `json:"data_connection_type"`
		} `json:"resource"`
	}{Connection: &decoded}
	upstream.Resource.ConnectionResource = &decoded.Resource

	if err := json.Unmarshal(data, &upstream); err != nil {
		return err
	}
	*connection = UpstreamConnection(decoded)
	return nil
}
