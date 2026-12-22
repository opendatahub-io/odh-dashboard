package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/julienschmidt/httprouter"
	"github.com/opendatahub-io/gen-ai/internal/constants"
	"github.com/opendatahub-io/gen-ai/internal/integrations"
	"github.com/opendatahub-io/gen-ai/internal/integrations/bffclient"
	k8s "github.com/opendatahub-io/gen-ai/internal/integrations/kubernetes"
	"github.com/opendatahub-io/gen-ai/internal/models"
)

// GenAIProxyNSChatCompletionsHandler handles POST /api/v1/genai-proxy/ns/:namespace/v1/chat/completions.
//
// Accepts an OpenAI-compatible chat completion request (non-streaming only),
// resolves the model to a concrete endpoint and credentials, and proxies the
// request directly to the upstream model. Returns the upstream response unchanged.
//
// Streaming (stream:true) is handled by a separate endpoint (RHOAIENG-79575).
//
// Auth is required: OGX forwards the user's JWT via Authorization: Bearer
// (from passthrough_api_key in X-OGX-Provider-Data). AttachNamespaceFromPath
// and RequireAccessToService middleware run before this handler.
func (app *App) GenAIProxyNSChatCompletionsHandler(w http.ResponseWriter, r *http.Request, ps httprouter.Params) {
	ctx := r.Context()

	namespace, _ := ctx.Value(constants.NamespaceQueryParameterKey).(string)

	// Defense-in-depth: middleware enforces auth, but verify identity is present.
	if identity, ok := ctx.Value(constants.RequestIdentityKey).(*integrations.RequestIdentity); !ok || identity == nil || identity.Token == "" {
		app.unauthorizedResponse(w, r, errors.New("missing authentication identity"))
		return
	}

	r.Body = http.MaxBytesReader(w, r.Body, constants.ChatCompletionMaxBodySize)

	body, err := io.ReadAll(r.Body)
	if err != nil {
		var maxBytesErr *http.MaxBytesError
		if errors.As(err, &maxBytesErr) {
			app.errorResponse(w, r, &integrations.HTTPError{
				StatusCode: http.StatusRequestEntityTooLarge,
				ErrorResponse: integrations.ErrorResponse{
					Code:    "413",
					Message: "request body exceeds the 5MB limit",
				},
			})
			return
		}
		app.badRequestResponse(w, r, fmt.Errorf("failed to read request body: %w", err))
		return
	}

	var reqBody struct {
		Model    string          `json:"model"`
		Messages json.RawMessage `json:"messages"`
		Stream   *bool           `json:"stream"`
	}
	if err := json.Unmarshal(body, &reqBody); err != nil {
		app.badRequestResponse(w, r, fmt.Errorf("invalid JSON in request body: %w", err))
		return
	}
	if reqBody.Model == "" {
		app.badRequestResponse(w, r, errors.New("missing required field: model"))
		return
	}
	if len(reqBody.Messages) == 0 || string(reqBody.Messages) == "null" {
		app.badRequestResponse(w, r, errors.New("missing required field: messages"))
		return
	}
	// Validate messages is a JSON array
	if reqBody.Messages[0] != '[' {
		app.badRequestResponse(w, r, errors.New("messages must be a JSON array"))
		return
	}
	isStreaming := reqBody.Stream != nil && *reqBody.Stream

	// Extract MaaS subscription from provider data (forwarded by OGX via forward_headers).
	maasSubscription := r.Header.Get(constants.MaaSSubscriptionHeader)
	if err := validateMaaSSubscription(maasSubscription); err != nil {
		app.badRequestResponse(w, r, err)
		return
	}
	maasModelSourceType := r.Header.Get(constants.InferenceModelSourceTypeHeader)

	// Resolve model → endpoint URL + credentials + the bare model ID the upstream expects.
	baseURL, apiKey, resolvedModel, resolveErr := app.resolveProxyModelEndpoint(ctx, reqBody.Model, namespace, maasSubscription, maasModelSourceType)
	if resolveErr != nil {
		app.logger.Warn("Model resolution failed", "model", reqBody.Model, "error", resolveErr)
		if isProxyInfraError(resolveErr) {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to resolve model %q: %w", reqBody.Model, resolveErr))
		} else {
			app.notFoundResponse(w, r)
		}
		return
	}

	// Rewrite the model field in the proxied body to the bare upstream model ID.
	// resolveProxyModelEndpoint strips all BFF/OGX routing prefixes (passthrough provider,
	// MaaS prefix, custom-endpoint provider prefix) so the upstream always receives its
	// own identifier rather than the BFF-internal qualified form.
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

	// Normalize base URL to include /v1 if missing
	baseURL = strings.TrimSuffix(baseURL, "/")
	if !strings.HasSuffix(baseURL, "/v1") {
		baseURL += "/v1"
	}

	// Proxy the request to upstream.
	// Use a dedicated client — LLM completions can take longer than the BFF's default
	// httpClient timeout (92s, tuned for ASR transcription).
	// Reuse the same TLS transport for connection pooling and cert trust.
	//
	// For non-streaming responses, apply an explicit 3-minute deadline via Client.Timeout.
	// For streaming responses, omit Client.Timeout: it bounds the entire body read, which
	// would truncate a long stream mid-flight after WriteHeader has already committed.
	// The parent request context (managed by the HTTP server) handles overall lifetime.
	const chatCompletionTimeout = 3 * time.Minute
	proxyClient := &http.Client{
		Transport: app.httpClient.Transport,
	}
	if !isStreaming {
		proxyClient.Timeout = chatCompletionTimeout
	}

	upstreamURL := baseURL + "/chat/completions"
	proxyReq, err := http.NewRequestWithContext(ctx, http.MethodPost, upstreamURL, strings.NewReader(string(upstreamBody)))
	if err != nil {
		app.serverErrorResponse(w, r, fmt.Errorf("failed to create upstream request: %w", err))
		return
	}
	proxyReq.Header.Set("Content-Type", "application/json")
	if apiKey != "" {
		proxyReq.Header.Set("Authorization", "Bearer "+apiKey)
	}

	resp, err := proxyClient.Do(proxyReq)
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

	// Forward only safe upstream response headers. Rather than copying all
	// headers (denylist), use an allowlist: the upstream Content-Type is
	// untrusted — a compromised or misconfigured model endpoint could return
	// text/html containing script, which the browser would execute in the
	// dashboard's origin (stored/reflected XSS, CWE-79, RHAI-58068). The BFF
	// instead always pins the Content-Type itself and adds nosniff so the
	// browser cannot sniff a different type. Set-Cookie is likewise untrusted
	// and dropped.
	//
	// For streaming requests, pin text/event-stream only on success: OpenAI-
	// compatible upstreams return application/json error envelopes for failures
	// (400/401/429/…) even when stream:true was requested, and mislabeling
	// those bodies breaks content-type-based structured error decoding.
	if isStreaming && resp.StatusCode/100 == 2 {
		w.Header().Set("Content-Type", "text/event-stream")
		// Disable reverse-proxy buffering (e.g. nginx) so SSE chunks reach the
		// client as the handler flushes them. Set by the BFF as a fixed value —
		// never copied from the upstream — matching lsd_responses_passthrough_handler.
		w.Header().Set("X-Accel-Buffering", "no")
	} else {
		w.Header().Set("Content-Type", "application/json")
	}
	w.Header().Set("X-Content-Type-Options", "nosniff")
	// Retry-After is safe protocol metadata (never interpreted as content), so
	// forward it for upstream 429/503 — but only when well-formed, so a hostile
	// upstream cannot smuggle arbitrary values through the allowlist. Headers
	// nominated by the upstream Connection header are connection-specific
	// (RFC 9110 §7.6.1) and must never be forwarded.
	if ra := resp.Header.Get("Retry-After"); ra != "" && isValidRetryAfter(ra) && !isConnectionNominated(resp, "Retry-After") {
		w.Header().Set("Retry-After", ra)
	}
	if isStreaming {
		w.WriteHeader(resp.StatusCode)
		flusher, canFlush := w.(http.Flusher)
		buf := make([]byte, 4096)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := w.Write(buf[:n]); writeErr != nil {
					return
				}
				if canFlush {
					flusher.Flush()
				}
			}
			if readErr != nil {
				if !errors.Is(readErr, io.EOF) {
					app.logger.Warn("Upstream stream read failed", "model", reqBody.Model, "error", readErr)
				}
				break
			}
		}
	} else {
		// Forward the upstream response unchanged (transparent proxy).
		// Limit read to 10MB to prevent memory exhaustion from malicious/faulty upstreams.
		// If the response exceeds the limit, return 502 instead of silently truncating.
		const maxResponseBytes int64 = 10 * 1024 * 1024
		limitedReader := io.LimitReader(resp.Body, maxResponseBytes+1)
		respBody, err := io.ReadAll(limitedReader)
		if err != nil {
			app.serverErrorResponse(w, r, fmt.Errorf("failed to read upstream response: %w", err))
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
		w.WriteHeader(resp.StatusCode)
		_, _ = w.Write(respBody)
	}
}

// resolveProxyModelEndpoint resolves a model ID to its upstream endpoint URL, API key, and
// the bare model ID the upstream service expects (resolvedModelID).
// maasSubscription is the optional MaaS subscription name (from X-MaaS-Subscription header,
// forwarded by OGX via forward_headers). When non-empty, getMaaSTokenForModel uses it to
// issue a properly-scoped ephemeral token.
func (app *App) resolveProxyModelEndpoint(ctx context.Context, modelID, namespace, maasSubscription, modelSourceType string) (baseURL, apiKey, resolvedModelID string, err error) {
	identity, ok := ctx.Value(constants.RequestIdentityKey).(*integrations.RequestIdentity)
	if !ok || identity == nil {
		return "", "", "", fmt.Errorf("missing RequestIdentity in context")
	}

	k8sClient, k8sErr := app.kubernetesClientFactory.GetClient(ctx)
	if k8sErr != nil {
		return "", "", "", &proxyInfraError{msg: fmt.Sprintf("failed to get Kubernetes client: %v", k8sErr)}
	}

	// Strip passthrough provider prefix if present. OGX may forward the full
	// provider-qualified ID (e.g., "genai-bff-proxy/maas-model") to this handler.
	modelID = strings.TrimPrefix(modelID, constants.PassthroughProviderID+"/")

	// Resolution priority:
	// 1. MaaS (maas- prefix) → MaaS BFF catalog URL + ephemeral token
	// 2. Custom endpoint → ConfigMap + Secret (tried for all IDs, not just slash-qualified)
	// 3. Namespace ISVC fallback (bare name) → InferenceService URL + user JWT
	if modelSourceType == string(models.ModelSourceTypeMaaS) || strings.HasPrefix(modelID, constants.MaaSProviderPrefix) {
		if app.bffClientFactory == nil || !app.bffClientFactory.IsTargetConfigured(bffclient.BFFTargetMaaS) {
			return "", "", "", &proxyInfraError{msg: "MaaS is not available"}
		}
		// Strip "maas-" prefix to get the raw MaaS model ID (e.g. "publishers/llm/models/gemini-proxy")
		// used by the MaaS BFF catalog.
		maasModelID := strings.TrimPrefix(modelID, constants.MaaSProviderPrefix)

		maasHeaders := map[string]string{constants.MaaSReturnAllModelsHeader: "true"}
		maasClient := app.bffClientFactory.CreateClientWithHeaders(bffclient.BFFTargetMaaS, identity.Token, maasHeaders)
		ctx = context.WithValue(ctx, constants.BFFClientKey(constants.BFFTarget(bffclient.BFFTargetMaaS)), maasClient)

		inferenceURL, urlErr := app.resolveMaaSModelInferenceURL(ctx, identity, maasModelID)
		if urlErr != nil {
			return "", "", "", fmt.Errorf("failed to resolve MaaS inference URL: %w", urlErr)
		}

		token := app.getMaaSTokenForModel(ctx, k8sClient, identity, namespace, maasModelID, maasSubscription)
		if token == "" {
			return "", "", "", &proxyInfraError{msg: fmt.Sprintf("failed to obtain auth token for MaaS model %q", maasModelID)}
		}
		return inferenceURL, token, maasModelID, nil
	}

	// Try custom endpoint — model IDs may be simple names (e.g. "gpt-4o") or
	// provider-qualified (e.g. "endpoint-1/gpt-4o"). Check the ConfigMap for either form.
	extURL, extKey, resolvedCustomModelID := app.getCustomEndpointBaseURLKeyAndModelID(ctx, modelID)
	if extURL != "" {
		return extURL, extKey, resolvedCustomModelID, nil
	}

	// Fallback: namespace ISVC (bare name or failed custom endpoint lookup)
	return app.resolveProxyNamespaceModel(ctx, k8sClient, identity, namespace, modelID)
}

// resolveProxyNamespaceModel resolves a namespace model to its endpoint URL and bare model name.
func (app *App) resolveProxyNamespaceModel(ctx context.Context, k8sClient k8s.KubernetesClientInterface, identity *integrations.RequestIdentity, namespace, modelID string) (string, string, string, error) {
	bareModelName := modelID
	if idx := strings.Index(modelID, "/"); idx != -1 {
		bareModelName = modelID[idx+1:]
	}

	isvcURL, err := k8sClient.GetInferenceServiceURL(ctx, identity, namespace, bareModelName)
	if err != nil {
		if strings.Contains(err.Error(), "not found") {
			return "", "", "", fmt.Errorf("model %q not found: %w", bareModelName, err)
		}
		return "", "", "", &proxyInfraError{msg: fmt.Sprintf("failed to resolve model %q: %v", bareModelName, err)}
	}
	if isvcURL == "" {
		return "", "", "", fmt.Errorf("empty URL for model %q", bareModelName)
	}

	return isvcURL, identity.Token, bareModelName, nil
}

// proxyInfraError signals an infrastructure failure (K8s client unavailable, MaaS down)
// as opposed to a "model not found" scenario. Used to distinguish 500/502 from 404.
type proxyInfraError struct {
	msg string
}

func (e *proxyInfraError) Error() string { return e.msg }

func isProxyInfraError(err error) bool {
	if err == nil {
		return false
	}
	var ie *proxyInfraError
	if errors.As(err, &ie) {
		return true
	}
	return strings.Contains(err.Error(), "failed to get Kubernetes client")
}

const httpTimeOfDayPattern = `[0-9]{2}:[0-9]{2}:[0-9]{2}`

// Validate the wire format before using time.Parse for calendar validation.
// time.Parse allows fractional seconds, extra spaces, and case-insensitive names.
var retryAfterDateFormats = [...]struct {
	wireFormat *regexp.Regexp
	layout     string
}{
	{regexp.MustCompile(`^[A-Z][a-z]{2}, [0-9]{2} [A-Z][a-z]{2} [0-9]{4} ` + httpTimeOfDayPattern + ` GMT$`), http.TimeFormat},
	{regexp.MustCompile(`^[A-Z][a-z]+, [0-9]{2}-[A-Z][a-z]{2}-[0-9]{2} ` + httpTimeOfDayPattern + ` GMT$`), "Monday, 02-Jan-06 15:04:05 GMT"},
	{regexp.MustCompile(`^[A-Z][a-z]{2} [A-Z][a-z]{2} (?:[0-9]{2}| [0-9]) ` + httpTimeOfDayPattern + ` [0-9]{4}$`), time.ANSIC},
}

// isValidRetryAfter reports whether a Retry-After value is well-formed per
// RFC 9110 §10.2.3: either delay-seconds (1*DIGIT — unsigned, so "+30" and
// "-0" are rejected) or an HTTP-date. Per RFC 9110 §5.6.7, recipients must
// accept IMF-fixdate, obsolete RFC 850, and asctime formats. The first two
// require a literal GMT timezone; asctime implicitly uses UTC.
func isValidRetryAfter(v string) bool {
	v = strings.TrimSpace(v)
	if v == "" {
		return false
	}
	digits := true
	for _, r := range v {
		if r < '0' || r > '9' {
			digits = false
			break
		}
	}
	if digits {
		return true
	}
	for _, format := range retryAfterDateFormats {
		if format.wireFormat.MatchString(v) {
			_, err := time.Parse(format.layout, v)
			return err == nil
		}
	}
	return false
}

// isConnectionNominated reports whether name appears as a token in any of the
// upstream Connection header values (case-insensitive, comma-separated). Per
// RFC 9110 §7.6.1, headers nominated there are connection-specific and must
// not be forwarded beyond the immediate connection.
func isConnectionNominated(resp *http.Response, name string) bool {
	for _, connValue := range resp.Header.Values("Connection") {
		for _, tok := range strings.Split(connValue, ",") {
			if strings.EqualFold(strings.TrimSpace(tok), name) {
				return true
			}
		}
	}
	return false
}
