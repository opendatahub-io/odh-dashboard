package models

type McpMissingPermission struct {
	Verb     string `json:"verb"`
	Resource string `json:"resource"`
}
