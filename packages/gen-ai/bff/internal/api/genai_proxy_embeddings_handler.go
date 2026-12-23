package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/gen-ai/internal/constants"
	"github.com/opendatahub-io/gen-ai/internal/integrations"
	"github.com/opendatahub-io/gen-ai/internal/integrations/bffclient"
	k8s "github.com/opendatahub-io/gen-ai/internal/integrations/kubernetes"
)

// GenAIProxyNSEmbeddingsHandler handles POST /api/v1/genai-proxy/ns/:namespace/v1/embeddings.
//
// Accepts an OpenAI-compatible embeddings request, resolves the model to a concrete
// endpoint and credentials, and proxies the request directly to the upstream model.
// Returns the upstream response unchanged (transparent proxy).
//
// Auth is required: OGX forwards the user's JWT via Authorization: Bearer
// (from passthrough_api_key in X-OGX-Provider-Data). AttachNamespaceFromPath
// and RequireAccessToService middleware run before this handler.
func (app *App) GenAIProxyNSEmbeddingsHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()

	namespace, _ := ctx.Value(constants.NamespaceQueryParameterKey).(string)

	// Defense-in-depth: middleware enforces auth, but verify identity is present.
	if identity, ok := ctx.Value(constants.RequestIdentityKey).(*integrations.RequestIdentity); !ok || identity == nil || identity.Token == "" {
		app.unauthorizedResponse(w, r, errors.New("missing authentication identity"))
		return
	}

	// Read the full request body — needed both for model extraction and transparent
	// proxying to upstream (body forwarded unchanged).
	body, err := io.ReadAll(r.Body)
	if err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("failed to read request body: %w", err))
		return
	}

	var reqBody struct {
		Model string      `json:"model"`
		Input interface{} `json:"input"`
	}
	if err := json.Unmarshal(body, &reqBody); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid JSON in request body: %w", err))
		return
	}
	if reqBody.Model == "" {
		app.badRequestResponse(w, r, errors.New("missing required field: model"))
		return
	}
	if reqBody.Input == nil {
		app.badRequestResponse(w, r, errors.New("missing required field: input"))
		return
	}

	// Extract MaaS subscription from provider data (forwarded by OGX via forward_headers).
	maasSubscription := r.Header.Get(constants.MaaSSubscriptionHeader)
	if err := validateMaaSSubscription(maasSubscription); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}

	// Resolve model → endpoint URL + credentials + the provider-native model ID
	// the upstream expects.
	baseURL, apiKey, resolvedModel, resolveErr := app.resolveModelEndpoint(ctx, reqBody.Model, namespace, maasSubscription)
	if resolveErr != nil {
		app.logger.Warn("Model resolution failed", "model", reqBody.Model, "error", resolveErr)
		if isInfraError(resolveErr) {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to resolve model %q: %w", reqBody.Model, resolveErr))
		} else {
			app.notFoundResponse(w, r)
		}
		return
	}

	// Rewrite the model field in the proxied body to the provider-native model ID.
	// resolveModelEndpoint returns the model ID exactly as registered for the resolved
	// upstream (ConfigMap model_id for custom endpoints, catalog ID for MaaS, bare name
	// for namespace ISVCs), stripping only BFF/OGX routing prefixes. Namespaced model IDs
	// such as "RedHatAI/granite-embedding-english-r2" are preserved verbatim — upstreams
	// like vLLM serve those models under their full namespaced name.
	upstreamBody := body
	if resolvedModel != reqBody.Model {
		var bodyMap map[string]json.RawMessage
		if err := json.Unmarshal(body, &bodyMap); err == nil {
			quotedModel, _ := json.Marshal(resolvedModel)
			bodyMap["model"] = quotedModel
			if rewritten, err := json.Marshal(bodyMap); err == nil {
				upstreamBody = rewritten
			}
		}
	}

	// Normalize base URL to include /v1 if missing (per spike findings)
	baseURL = strings.TrimSuffix(baseURL, "/")
	if !strings.HasSuffix(baseURL, "/v1") {
		baseURL += "/v1"
	}

	// Proxy the request to upstream
	upstreamURL := baseURL + "/embeddings"
	proxyReq, err := http.NewRequestWithContext(ctx, http.MethodPost, upstreamURL, strings.NewReader(string(upstreamBody)))
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to create upstream request: %w", err))
		return
	}
	proxyReq.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		proxyReq.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := app.httpClient.Do(proxyReq)
	if err != nil {
		app.errorResponse(w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "502",
				Message: fmt.Sprintf("upstream unreachable: %v", err),
			},
		})
		return
	}
	defer resp.Body.Close()

	// Forward the upstream response unchanged (transparent proxy).
	// Limit read to 10MB to prevent memory exhaustion from malicious/faulty upstreams.
	// If the response exceeds the limit, return 502 instead of silently truncating.
	const maxResponseBytes int64 = 10 * 1024 * 1024
	limitedReader := io.LimitReader(resp.Body, maxResponseBytes+1)
	respBody, err := io.ReadAll(limitedReader)
	if err != nil {
		app.errorResponse(w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "502",
				Message: fmt.Sprintf("upstream body read failed: %v", err),
			},
		})
		return
	}
	if int64(len(respBody)) > maxResponseBytes {
		app.errorResponse(w, r, &integrations.HTTPError{
			StatusCode: http.StatusBadGateway,
			ErrorResponse: integrations.ErrorResponse{
				Code:    "502",
				Message: "upstream response too large (exceeds 10MB limit)",
			},
		})
		return
	}

	// Forward only safe upstream response headers: the upstream Content-Type is
	// untrusted — a compromised or misconfigured model endpoint could return
	// text/html containing script, which the browser would execute in the
	// dashboard's origin (XSS, CWE-79, RHAI-58069). Pin the Content-Type and add
	// nosniff; drop all other upstream headers (including Set-Cookie). Retry-After
	// is safe protocol metadata (never interpreted as content) — forward it for
	// upstream 429/503, but only when well-formed (see isValidRetryAfter).
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Retry-After is safe protocol metadata (never interpreted as content) — forward it for
	// upstream 429/503, but only when well-formed (see isValidRetryAfter) and not
	// nominated as connection-specific by the upstream Connection header
	// (RFC 9110 §7.6.1, see isConnectionNominated).
	if ra := resp.Header.Get("Retry-After"); ra != "" && isValidRetryAfter(ra) && !isConnectionNominated(resp, "Retry-After") {
		w.Header().Set("Retry-After", ra)
	}
	w.WriteHeader(resp.StatusCode)
	_, _ = w.Write(respBody)
}

// resolveModelEndpoint resolves a model ID to its upstream endpoint URL, API key, and
// the provider-native model ID the upstream expects. Every OGX-forwarded request
// carries the model's provider_resource_id — the native model ID exactly as the BFF
// lists it (GenAIProxyNSModelsHandler returns bare model IDs) or as the generated
// config registers it; the ID may contain namespace slashes (e.g.
// "RedHatAI/granite-embedding-english-r2") which must be preserved when forwarded
// upstream. IDs may arrive bare or genai-bff-proxy-prefixed, but never as an
// unprefixed provider-qualified reference: the OGX inference router rewrites
// params.model to the provider_resource_id on every path. Resolution priority —
// an exact custom-endpoint ConfigMap match on the NATIVE model ID wins over the
// MaaS prefix heuristic (a custom-endpoint model whose native model_id begins with
// "maas-" must reach its configured endpoint):
//  1. Custom endpoint (exact native-ID ConfigMap match) → ConfigMap + Secret
//  2. MaaS (maas- prefix) → MaaS BFF catalog URL + ephemeral token
//  3. Namespace (bare name) → InferenceService/LLMInferenceService URL + user JWT
func (app *App) resolveModelEndpoint(ctx context.Context, modelID, namespace, maasSubscription string) (baseURL, apiKey, resolvedModelID string, err error) {
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*integrations.RequestIdentity)
	if !ok || identity == nil {
		return "", "", "", fmt.Errorf("missing RequestIdentity in context")
	}

	k8sClient, k8sErr := app.kubernetesClientFactory.GetClient(ctx)
	if k8sErr != nil {
		return "", "", "", &infraError{msg: fmt.Sprintf("failed to get Kubernetes client: %v", k8sErr)}
	}

	// Strip the passthrough routing prefix (e.g. "genai-bff-proxy/...") for MaaS
	// detection and the namespace fallback.
	routingStripped := strings.TrimPrefix(modelID, constants.PassthroughProviderID+"/")

	// Resolution priority:
	// 1. Custom endpoint (exact native-ID ConfigMap match) → ConfigMap + Secret. Runs
	//    before the MaaS prefix check so a custom-endpoint model whose native model_id
	//    begins with "maas-" reaches its configured endpoint — unlike the chat proxy,
	//    the embeddings path has no model-source header to disambiguate, and the
	//    ConfigMap registration is the more specific intent than the prefix heuristic.
	// 2. MaaS (maas- prefix) → MaaS BFF catalog URL + ephemeral token
	// 3. Namespace ISVC fallback (bare name) → InferenceService URL + user JWT
	//
	// Normalize unprefixed IDs with the passthrough prefix for the lookup so
	// ResolveCustomEndpointModelProvider applies exact native-ID matching only: it
	// skips provider/model split matching for genai-bff-proxy-prefixed IDs, so a
	// native namespaced ID ("team/embed") is never misread as a provider-qualified
	// reference to a provider literally named "team". This is safe because the
	// unprefixed provider-qualified form never arrives via OGX (see the doc comment
	// above); the chat proxy, which does receive provider-qualified IDs, uses the
	// source-type header instead of this heuristic.
	lookupID := modelID
	if !strings.HasPrefix(modelID, constants.PassthroughProviderID+"/") {
		lookupID = constants.PassthroughProviderID + "/" + modelID
	}
	extURL, extKey, extModelID := app.getCustomEndpointBaseURLKeyAndModelID(ctx, lookupID)
	if extURL != "" {
		return extURL, extKey, extModelID, nil
	}

	if strings.HasPrefix(routingStripped, constants.MaaSProviderPrefix) {
		if app.bffClientFactory == nil || !app.bffClientFactory.IsTargetConfigured(bffclient.BFFTargetMaaS) {
			return "", "", "", &infraError{msg: "MaaS is not available"}
		}
		// MaaS BFF APIs use the raw model ID, without the BFF routing prefix.
		// TrimPrefix preserves any path segments in the model ID.
		maasModelID := strings.TrimPrefix(routingStripped, constants.MaaSProviderPrefix)
		maasHeaders := map[string]string{constants.MaaSReturnAllModelsHeader: "true"}
		maasClient := app.bffClientFactory.CreateClientWithHeaders(bffclient.BFFTargetMaaS, identity.Token, maasHeaders)
		ctx = context.WithValue(ctx, constants.BFFClientKey(constants.BFFTarget(bffclient.BFFTargetMaaS)), maasClient)

		inferenceURL, urlErr := app.resolveMaaSModelInferenceURL(ctx, identity, maasModelID)
		if urlErr != nil {
			return "", "", "", fmt.Errorf("failed to resolve MaaS inference URL: %w", urlErr)
		}
		token := app.getMaaSTokenForModel(ctx, k8sClient, identity, namespace, maasModelID, maasSubscription)
		if token == "" {
			return "", "", "", &infraError{msg: fmt.Sprintf("failed to obtain auth token for MaaS model %q", maasModelID)}
		}
		return inferenceURL, token, maasModelID, nil
	}

	// Fallback: namespace ISVC (bare name or failed custom endpoint lookup)
	return app.resolveNamespaceModel(ctx, k8sClient, identity, namespace, routingStripped)
}

// resolveNamespaceModel resolves a namespace model (InferenceService/LLMInferenceService)
// to its endpoint URL, auth token, and bare model name. Auth token is the user's JWT.
func (app *App) resolveNamespaceModel(ctx context.Context, k8sClient k8s.KubernetesClientInterface, identity *integrations.RequestIdentity, namespace, modelID string) (baseURL, apiKey, resolvedModelID string, err error) {
	// Strip provider prefix if present (e.g. "vllm-inference-1/model-name" → "model-name")
	bareModelName := modelID
	if idx := strings.Index(modelID, "/"); idx != -1 {
		bareModelName = modelID[idx+1:]
	}

	isvcURL, err := k8sClient.GetInferenceServiceURL(ctx, identity, namespace, bareModelName)
	if err != nil {
		// GetInferenceServiceURL returns ("", nil) for model-not-found.
		// Any non-nil error is an infrastructure failure (K8s API unreachable, RBAC, etc).
		return "", "", "", &infraError{msg: fmt.Sprintf("failed to resolve model %q: %v", bareModelName, err)}
	}
	if isvcURL == "" {
		// ("", nil) means model not found per the KubernetesClientInterface contract.
		return "", "", "", fmt.Errorf("model %q not found in namespace", bareModelName)
	}

	return isvcURL, identity.Token, bareModelName, nil
}

// infraError signals an infrastructure failure (K8s client unavailable, MaaS down)
// as opposed to a "model not found" scenario. Used to distinguish 500/502 from 404.
type infraError struct {
	msg string
}

func (e *infraError) Error() string { return e.msg }

func isInfraError(err error) bool {
	if err == nil {
		return false
	}
	var ie *infraError
	if errors.As(err, &ie) {
		return true
	}
	// K8s client errors are infra errors
	return strings.Contains(err.Error(), "failed to get Kubernetes client")
}
