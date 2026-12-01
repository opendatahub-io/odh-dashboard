package models

import "encoding/json"

// UpstreamConnection ignores embedded connection types supplied by DCH. Only
// explicit BFF resolution may populate Connection.Resource.DataConnectionType.
type UpstreamConnection Connection

func (connection *UpstreamConnection) UnmarshalJSON(data []byte) error {
	var decoded Connection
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
