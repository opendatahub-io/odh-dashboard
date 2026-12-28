package models

// GatewayRef is the model-serving gateway-list shape with MaaS availability.
type GatewayRef struct {
	Name        string `json:"name"`
	Namespace   string `json:"namespace"`
	Listener    string `json:"listener"`
	Status      string `json:"status"`
	DisplayName string `json:"displayName,omitempty"`
	Description string `json:"description,omitempty"`
	MaaS        bool   `json:"maas"`
}

type GatewaysResponse struct {
	Gateways []GatewayRef `json:"gateways"`
}
