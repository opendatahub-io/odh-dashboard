package models

type McpDeploymentEvent struct {
	Type           string `json:"type"`
	Reason         string `json:"reason"`
	Message        string `json:"message,omitempty"`
	Timestamp      string `json:"timestamp,omitempty"`
	FirstTimestamp string `json:"firstTimestamp,omitempty"`
	Kind           string `json:"kind"`
	Name           string `json:"name"`
}

type McpDeploymentProgress struct {
	HasGateway     bool                 `json:"hasGateway"`
	EventsReadable bool                 `json:"eventsReadable"`
	Events         []McpDeploymentEvent `json:"events"`
}
