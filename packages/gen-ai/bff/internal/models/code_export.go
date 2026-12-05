package models

// MCPServer represents MCP server configuration
type MCPServer struct {
	ServerLabel   string   `json:"server_label"`
	ServerURL     string   `json:"server_url"`
	Authorization string   `json:"authorization,omitempty"`
	AllowedTools  []string `json:"allowed_tools,omitempty"`
}

// Tool represents a tool configuration
type CodeExportTool struct {
	Type           string   `json:"type"`
	VectorStoreIDs []string `json:"vector_store_ids"`
}

// FileUpload represents a file to be uploaded
type FileUpload struct {
	File    string `json:"file"`
	Purpose string `json:"purpose"`
}

// VectorStoreConfig represents vector store configuration.
// If ID is set, the vector store is external (pre-existing) and will be referenced by ID rather than created.
type VectorStoreConfig struct {
	ID                 string `json:"id,omitempty"`
	Name               string `json:"name"`
	EmbeddingModel     string `json:"embedding_model"`
	EmbeddingDimension int    `json:"embedding_dimension"`
	ProviderID         string `json:"provider_id"`
}

type PromptConfig struct {
	Name    string `json:"name"`
	Version int    `json:"version"`
}

// CodeExportGuardrailConfig carries the guardrail configuration for View Code generation.
// The BFF resolves model endpoint credentials at request time, so only logical IDs and
// prompt templates are needed here.
type CodeExportGuardrailConfig struct {
	// GuardrailModel is the model ID used for guardrail checks (bare name, e.g. "mistral-7b").
	GuardrailModel string `json:"guardrail_model,omitempty"`

	// InputPrompt is the policy prompt template for input moderation.
	// Its presence enables input rails in the generated code.
	// Must contain the {{ user_input }} placeholder.
	InputPrompt string `json:"input_prompt,omitempty"`

	// OutputPrompt is the policy prompt template for output moderation.
	// Its presence enables output rails in the generated code.
	// Must contain the {{ bot_response }} placeholder.
	OutputPrompt string `json:"output_prompt,omitempty"`
}

type CodeExportRequest struct {
	Input string `json:"input"`
	Model string `json:"model"`
	// ModelSourceType and Subscription mirror the /lsd/responses payload for MaaS
	// models: the OGX passthrough provider needs them (in X-OGX-Provider-Data) to
	// resolve the model's endpoint and issue an ephemeral MaaS token. The generated
	// script embeds them in its provider-data header so it can run against OGX.
	ModelSourceType      string                     `json:"model_source_type,omitempty"`
	Subscription         string                     `json:"subscription,omitempty"`
	Temperature          *float64                   `json:"temperature,omitempty"`
	Instructions         string                     `json:"instructions,omitempty"`
	Stream               bool                       `json:"stream,omitempty"`
	MCPServers           []MCPServer                `json:"mcp_servers,omitempty"`
	Tools                []CodeExportTool           `json:"tools,omitempty"`
	VectorStore          *VectorStoreConfig         `json:"vector_store,omitempty"`
	Files                []FileUpload               `json:"files,omitempty"`
	Prompt               *PromptConfig              `json:"prompt,omitempty"`
	PromptVariableValues map[string]string          `json:"prompt_variable_values,omitempty"`
	GuardrailConfig      *CodeExportGuardrailConfig `json:"guardrail_config,omitempty"`
	ASRModel             string                     `json:"asr_model,omitempty"`
	VisionImage          bool                       `json:"vision_image,omitempty"`
}

type CodeExportResponse struct {
	Code string `json:"code"`
}
