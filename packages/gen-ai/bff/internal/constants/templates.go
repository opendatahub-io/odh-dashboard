package constants

const PythonCodeTemplate = `# OGX Quickstart Script
#
# README:
# This example shows how to configure an assistant using the OpenAI Python SDK.
# Before using this code, make sure of the following:
#
# Required Packages:
#    - Install the required dependencies using pip:
{{- if and .GuardrailConfig (or .GuardrailConfig.InputPrompt .GuardrailConfig.OutputPrompt) }}
#      pip install openai requests
{{- else }}
#      pip install openai
{{- end }}
#
# OGX Server:
#    - Your OGX instance must be running and accessible
#    - Set the OGX_URL variable to the base URL of your OGX server
#    - Set the OGX_API_KEY variable to the API key your OGX instance expects.
#      The default works when auth is disabled; replace it if your instance
#      requires a key.
#
# Model Configuration:
#    - The selected model (e.g., "llama3.2:3b") must be registered in your OGX
#      deployment. The script resolves the model name against your instance's
#      registry automatically; see client.models.list() for the registered ids.
#
# Tools (MCP Integration):
#    - Any tools used must be properly pre-configured in your OGX setup.
{{- if and .GuardrailConfig (or .GuardrailConfig.InputPrompt .GuardrailConfig.OutputPrompt) }}
#
# NeMo Guardrails:
#    - Set NEMO_GUARDRAILS_URL to your NeMo Guardrails service URL
#    - Set NEMO_GUARDRAILS_OC_TOKEN to your OpenShift user token (run: oc whoami -t)
#    - Set GUARDRAIL_MODEL_ENDPOINT to your guardrail model's inference endpoint URL
#    - Set GUARDRAIL_API_KEY if your guardrail model endpoint requires authentication
{{- end }}
{{- if .ASRModel }}
#
# Audio Transcription (ASR):
#    - Set ASR_MODEL_URL to the URL of your ASR model
#    - Set ASR_MODEL_API_KEY to the API key your ASR model endpoint expects,
#      if any (any value works when auth is disabled)
#    - The model "{{.ASRModel}}" will be used for transcription
{{- end }}
{{- if .VisionImage }}
#
# Vision (Image Input):
#    - Set IMAGE_FILE_PATH to the path of your local image file (.jpg or .png)
#    - The image will be uploaded to the OGX Files API and passed to the model
{{- end }}
{{- if and .VectorStore .VectorStore.ID }}
#
# External Vector Store:
#    - This script uses an existing vector store (ID: {{.VectorStore.ID}}), which must be registered in your OGX instance.
#    - The vector store provider "{{.VectorStore.ProviderID}}" must be installed in your OGX instance.
{{- if .VectorStore.EmbeddingModel }}
#    - The embedding model "{{.VectorStore.EmbeddingModel}}" must be registered in your OGX instance.
{{- else }}
#    - The embedding model used by this vector store must be registered in your OGX instance.
{{- end }}
{{- end }}
{{- if .Prompt }}
#
# Prompt Management (MLflow):
#    - Set the MLFLOW_TRACKING_URI variable to your MLflow server URL
#    - Set the MLFLOW_TRACKING_TOKEN variable to your OpenShift user token
#    - Set the MLFLOW_WORKSPACE variable to the namespace containing your prompt
#    - The prompt "{{.Prompt.Name}}" (version {{.Prompt.Version}}) must exist in that workspace
{{- end }}

# Configuration adjust as needed:
OGX_URL = ""
OGX_API_KEY = "unused"  # API key for your OGX instance — replace if it requires one
# Client configuration — adjust these if you experience timeouts with RAG or large file uploads.
# timeout: Maximum seconds to wait for a response (default: 600s / 10 minutes).
# max_retries: Number of automatic retries on transient errors (default: 2).
MAX_RETRIES = 2
REQUEST_TIMEOUT = 600.0
{{- if .ASRModel }}
ASR_MODEL_URL = ""
ASR_MODEL_API_KEY = "unused"  # API key for your ASR model endpoint — replace if it requires one
ASR_MODEL_NAME = "{{.ASRModel}}"
AUDIO_FILE_PATH = ""  # Path to your audio file (.wav or .mp3)
{{- end }}
{{- if .VisionImage }}
IMAGE_FILE_PATH = ""  # Path to your image file (.jpg or .png)
{{- end }}
{{- if and .GuardrailConfig (or .GuardrailConfig.InputPrompt .GuardrailConfig.OutputPrompt) }}
NEMO_GUARDRAILS_URL = "{{if .NemoGuardrailsURL}}{{.NemoGuardrailsURL}}{{end}}"
NEMO_GUARDRAILS_OC_TOKEN = ""  # Set to your OpenShift user token (oc whoami -t)
GUARDRAIL_MODEL_ENDPOINT = ""  # Set to your guardrail model's inference endpoint URL
GUARDRAIL_API_KEY = ""  # Set if your guardrail model endpoint requires authentication
# Strip provider prefix from model ID (e.g. "endpoint-1/mistral-7b" → "mistral-7b")
_guardrail_raw_model = "{{.GuardrailConfig.GuardrailModel}}"
GUARDRAIL_MODEL_NAME = _guardrail_raw_model.split("/", 1)[1] if "/" in _guardrail_raw_model else _guardrail_raw_model
{{- end }}
{{- if .Prompt }}
MLFLOW_TRACKING_URI = "{{if .MLflowExternalURL}}{{.MLflowExternalURL}}{{end}}"
MLFLOW_WORKSPACE = "{{if .Namespace}}{{.Namespace}}{{end}}"
MLFLOW_TRACKING_TOKEN = ""  # Your OpenShift user token
prompt_name = "{{.Prompt.Name}}"
prompt_version = {{.Prompt.Version}}
{{- end }}
FILES_BASE_PATH = ""
input_text = "{{.Input}}"
model_name = "{{.Model}}"
{{- if and .VectorStore .VectorStore.ID }}
vector_store_id = "{{.VectorStore.ID}}"
{{- else if .VectorStore }}
vector_store_name = "{{.VectorStore.Name}}"
{{- end }}
{{- if .Temperature }}
temperature = {{.Temperature}}
{{- end }}
{{- if .Stream }}
stream_enabled = True
{{- end }}
{{- if and .Instructions (not .Prompt) }}
system_instructions = """{{.Instructions}}"""
{{- end }}
{{- if .Files }}
files_to_upload = [
  {{- range .Files }}
    { "file": "{{.File}}", "purpose": "{{.Purpose}}" },
  {{- end }}
]
{{- end }}

import os
{{- if and .GuardrailConfig (or .GuardrailConfig.InputPrompt .GuardrailConfig.OutputPrompt) }}
import requests
{{- end }}

from openai import OpenAI, PermissionDeniedError

client = OpenAI(
    base_url=f"{OGX_URL}/v1",
    api_key=OGX_API_KEY,
    max_retries=MAX_RETRIES,
    timeout=REQUEST_TIMEOUT,
)

# OGX identifies models as "<provider_id>/<model_id>" (e.g. "my-vllm/<model>").
# The model name above is the bare model id — resolve it against your OGX
# instance's registry so it works regardless of the provider you registered
# the model under. See client.models.list() for the available models.
# If the key is not allowed to list models (OGX route policies can permit
# inference while denying /v1/models), skip resolution and use the model
# name as-is — any problem then surfaces from the inference request itself.
try:
    _available_models = [m.id for m in client.models.list()]
    if model_name not in _available_models:
        _matching_models = [m for m in _available_models if m.endswith("/" + model_name)]
        if not _matching_models:
            raise SystemExit(
                f"Model '{model_name}' is not registered on your OGX instance. "
                "Run client.models.list() to see available models and set model_name accordingly."
            )
        if len(_matching_models) > 1:
            raise SystemExit(
                f"Model '{model_name}' matches multiple registered models: "
                f"{', '.join(_matching_models)}. Set model_name to the exact id."
            )
        model_name = _matching_models[0]
except PermissionDeniedError:
    print(
        "Note: this key is not allowed to list models — using model_name as-is. "
        "If the request fails, set model_name to the exact registered id."
    )
{{- if .ASRModel }}

# --- Audio Transcription ---
asr_client = OpenAI(base_url=f"{ASR_MODEL_URL}/v1", api_key=ASR_MODEL_API_KEY)
with open(AUDIO_FILE_PATH, "rb") as audio_file:
    transcription = asr_client.audio.transcriptions.create(
        model=ASR_MODEL_NAME,
        file=audio_file,
    )
input_text = transcription.text
# ---
{{- end }}
{{- if .VisionImage }}

# --- Vision Image Upload ---
with open(IMAGE_FILE_PATH, "rb") as image_file:
    vision_file = client.files.create(file=image_file, purpose="vision")
# ---
{{- end }}
{{- if .Prompt }}

import mlflow
from mlflow.tracking.request_header.registry import _request_header_provider_registry
from mlflow.tracking.request_header.abstract_request_header_provider import RequestHeaderProvider

def _make_workspace_header_provider(namespace):
    class _WorkspaceHeaderProvider(RequestHeaderProvider):
        def in_context(self):
            return True
        def request_headers(self):
            return {"X-MLFLOW-WORKSPACE": namespace}
    return _WorkspaceHeaderProvider

os.environ["MLFLOW_TRACKING_TOKEN"] = MLFLOW_TRACKING_TOKEN
mlflow.set_tracking_uri(MLFLOW_TRACKING_URI)
_request_header_provider_registry.register(_make_workspace_header_provider(MLFLOW_WORKSPACE))

prompt = mlflow.genai.load_prompt(f"prompts:/{prompt_name}/{prompt_version}")
{{- if .PromptVariableValues }}
prompt_variable_values = {
  {{- range $key, $value := .PromptVariableValues }}
    "{{$key}}": "{{$value}}",
  {{- end }}
}
_formatted = prompt.format(**prompt_variable_values)
{{- else }}
_formatted = prompt.format()
{{- end }}
# Prompts may be plain strings or chat prompts (list of messages).
# String prompts become the system instructions. For chat prompts, the
# first system message (if any) becomes the system instructions — the
# configured instructions are kept when the prompt has none — and the
# prompt's remaining messages are carried into the request input,
# followed by the input text.
if isinstance(_formatted, str):
    system_instructions = _formatted
else:
    _system_messages = [m for m in _formatted if m.get("role") == "system"]
    system_instructions = (
        _system_messages[0]["content"] if _system_messages else """{{.Instructions}}""" or None
    )
{{- if not .VisionImage }}
    _prompt_messages = [m for m in _formatted if m.get("role") != "system"]
    if _prompt_messages:
        input_text = _prompt_messages + [{"role": "user", "content": input_text}]
{{- end }}
{{- end }}
{{- if and .VectorStore .VectorStore.ID }}

# Reference the existing external vector store by ID
vector_store = client.vector_stores.retrieve(vector_store_id=vector_store_id)
{{- else if .VectorStore }}

# Create vector store
vector_store = client.vector_stores.create(
    name=vector_store_name{{- if or .VectorStore.EmbeddingModel .VectorStore.EmbeddingDimension .VectorStore.ProviderID }},{{- end }}
    {{- if or .VectorStore.EmbeddingModel .VectorStore.EmbeddingDimension .VectorStore.ProviderID }}
    extra_body={
        {{- if .VectorStore.ProviderID }}
        "provider_id": "{{.VectorStore.ProviderID}}"{{- if or .VectorStore.EmbeddingModel .VectorStore.EmbeddingDimension }},
        {{- end }}
        {{- end }}
        {{- if .VectorStore.EmbeddingModel }}
        "embedding_model": "{{.VectorStore.EmbeddingModel}}"{{- if .VectorStore.EmbeddingDimension }},
        {{- end }}
        {{- end }}
        {{- if .VectorStore.EmbeddingDimension }}
        "embedding_dimension": {{.VectorStore.EmbeddingDimension}}
        {{- end }}
    }{{- end }}
)
{{- end }}{{- if or .Tools .MCPServers }}
tools = [
  {{- if .Tools }}
  {{- range .Tools }}
    {
      "type": "{{.Type}}",
      "vector_store_ids": [
        {{- if and $.VectorStore $.VectorStore.Name }}
        vector_store.id
        {{- else }}
        {{- range $i, $e := .VectorStoreIDs }}{{ if $i }}, {{ end }}"{{$e}}"{{- end }}
        {{- end }}
      ]
    },
  {{- end }}
  {{- end }}
  {{- if .MCPServers }}
  {{- range .MCPServers }}
    {
      "type": "mcp",
      "server_label": "{{.ServerLabel}}",
      "server_url": "{{.ServerURL}}"{{- if .Authorization }},
      "authorization": "{{.Authorization}}"{{- end }}{{- if ne .AllowedTools nil }},
      "allowed_tools": [
        {{- range $i, $tool := .AllowedTools }}
        {{- if $i }},{{ end }}
        "{{$tool}}"{{- end }}
      ]{{- end }}
    },
  {{- end }}
  {{- end }}
]
{{- end }}

{{- if .Files }}

for file_info in files_to_upload:
    with open(os.path.join(FILES_BASE_PATH, file_info["file"]), 'rb') as file:
        uploaded_file = client.files.create(file=file, purpose=file_info["purpose"])
        client.vector_stores.files.create(
            vector_store_id=vector_store.id,
            file_id=uploaded_file.id
        )
{{- end }}

config = {
{{- if .VisionImage }}
    "input": [
        {"type": "input_text", "text": input_text},
        {"type": "input_image", "file_id": vision_file.id},
    ],
{{- else }}
    "input": input_text,
{{- end }}
    "model": model_name{{- if .Temperature }},
    "temperature": temperature{{- end }}{{- if or .Instructions .Prompt }},
    "instructions": system_instructions{{- end }}{{- if .Stream }},
    "stream": stream_enabled{{- end }}{{- if or .Tools .MCPServers }},
    "tools": tools{{- end }}
}

{{- if and .GuardrailConfig (or .GuardrailConfig.InputPrompt .GuardrailConfig.OutputPrompt) }}

def _guardrail_check(messages, rails, task, prompt_content):
    """Send a guardrail check to the NeMo Guardrails service and return the result."""
    payload = {
        "model": GUARDRAIL_MODEL_NAME,
        "messages": messages,
        "guardrails": {
            "config": {
                "models": [{
                    "type": "main",
                    "engine": "openai",
                    "parameters": {
                        "base_url": GUARDRAIL_MODEL_ENDPOINT,
                        "model_name": GUARDRAIL_MODEL_NAME,
                        "api_key": GUARDRAIL_API_KEY or "fake",
                    },
                }],
                "rails": rails,
                "prompts": [{"task": task, "content": prompt_content}],
            },
        },
    }
    headers = {"Content-Type": "application/json"}
    if NEMO_GUARDRAILS_OC_TOKEN:
        headers["Authorization"] = f"Bearer {NEMO_GUARDRAILS_OC_TOKEN}"
    resp = requests.post(
        f"{NEMO_GUARDRAILS_URL}/v1/guardrail/checks",
        json=payload,
        headers=headers,
        timeout=30,
    )
    resp.raise_for_status()
    return resp.json()

{{- end }}
{{- if and .GuardrailConfig .GuardrailConfig.InputPrompt }}

# A chat prompt may have turned input_text into a list of messages; the
# guardrail checks the user's actual input (the final user message).
_guardrail_input = input_text[-1]["content"] if isinstance(input_text, list) else input_text
_input_result = _guardrail_check(
    messages=[{"role": "user", "content": _guardrail_input}],
    rails={"input": {"flows": ["self check input"]}},
    task="self_check_input",
    prompt_content={{printf "%q" .GuardrailConfig.InputPrompt}},
)
if _input_result.get("status") == "blocked":
    print("Input blocked by safety guardrails:", _input_result.get("guardrails_data", {}).get("error", ""))
    exit(1)

{{- end }}

response = client.responses.create(**config)
{{- if and .GuardrailConfig .GuardrailConfig.OutputPrompt }}

_output_result = _guardrail_check(
    messages=[{"role": "assistant", "content": response.output_text}],
    rails={"output": {"flows": ["self check output"]}},
    task="self_check_output",
    prompt_content={{printf "%q" .GuardrailConfig.OutputPrompt}},
)
if _output_result.get("status") == "blocked":
    print("Output blocked by safety guardrails:", _output_result.get("guardrails_data", {}).get("error", ""))
    exit(1)

{{- end }}

print("agent>", response.output_text)
`
