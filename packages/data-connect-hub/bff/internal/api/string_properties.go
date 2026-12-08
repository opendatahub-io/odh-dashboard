package api

import (
	"encoding/json"
	"fmt"
)

// stringProperties preserves empty strings but rejects null map members.
// A missing or null map stays nil for the handler's required-field validation.
type stringProperties map[string]string

func (properties *stringProperties) UnmarshalJSON(data []byte) error {
	var values map[string]*string
	if err := json.Unmarshal(data, &values); err != nil {
		return err
	}
	if values == nil {
		*properties = nil
		return nil
	}
	decoded := make(stringProperties, len(values))
	for name, value := range values {
		if value == nil {
			return fmt.Errorf("property %q must be a string", name)
		}
		decoded[name] = *value
	}
	*properties = decoded
	return nil
}
