package models

// McpMissingPermission names what the user may not do, in a 403 from an MCP deploy endpoint.
type McpMissingPermission struct {
	Verb     string `json:"verb"`
	Resource string `json:"resource"`
}
