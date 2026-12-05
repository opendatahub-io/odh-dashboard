package repositories

import (
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	k8s "github.com/opendatahub-io/ai-safety/bff/internal/integrations/kubernetes"
	"github.com/opendatahub-io/ai-safety/bff/internal/models"

	apierrors "k8s.io/apimachinery/pkg/api/errors"
	"k8s.io/apimachinery/pkg/apis/meta/v1/unstructured"
)

// guardrailTestTimeout bounds a single test request. Chat completions can take
// a while when the wired model is large or cold.
const guardrailTestTimeout = 120 * time.Second

// DeploymentNotReadyError reports a test attempt against a deployment whose
// operator status is not Ready or that exposes no endpoint yet.
type DeploymentNotReadyError struct {
	Name string
}

func (e *DeploymentNotReadyError) Error() string {
	return fmt.Sprintf("guardrail deployment %s is not ready", e.Name)
}

// NoExposedRouteError reports a test attempt against a deployment that
// publishes no OpenShift Route: the test flow only reaches servers
// through their exposed route, so an unexposed server is not testable.
type NoExposedRouteError struct {
	Name string
}

func (e *NoExposedRouteError) Error() string {
	return fmt.Sprintf(
		"guardrails server %s exposes no route; testing requires an exposed route", e.Name)
}

// ModelNotWiredError reports a test attempt against a deployment with neither
// a MAIN_MODEL_BASE_URL environment variable nor a main model entry in its
// configuration.
type ModelNotWiredError struct {
	Name string
}

func (e *ModelNotWiredError) Error() string {
	return fmt.Sprintf("guardrail deployment %s is not wired to a model", e.Name)
}

// ModelNameRequiredError reports a test attempt against a deployment whose
// model name could not be determined: it is not in the deployment's
// configuration, and the guardrail service did not report it either.
type ModelNameRequiredError struct {
	Name string
}

func (e *ModelNameRequiredError) Error() string {
	return fmt.Sprintf(
		"guardrail deployment %s is wired to a model but its model name could not be determined; provide the model name in the test request",
		e.Name,
	)
}

// TestServerConfig runs a test message through one configuration of a
// guardrails server: it calls the server's /v1/checks endpoint for a
// structured pass/block verdict and, for messages that pass,
// /v1/chat/completions for the model's answer. Both calls select the
// configuration through guardrails.config_id and are made with the
// requesting user's token; the guardrail's kube-rbac-proxy authorizes it
// against the service resource.
func (r *GuardrailsRepository) TestServerConfig(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace, serverName, configID string,
	request models.GuardrailTestRequest,
) (*models.GuardrailTestResult, error) {
	item, err := client.GetNemoGuardrails(ctx, namespace, serverName)
	if err != nil {
		if apierrors.IsNotFound(err) {
			return nil, err
		}
		return nil, fmt.Errorf("error fetching guardrails server %s: %w", serverName, err)
	}

	// The configuration must exist on the server: it selects the rails that
	// evaluate the message.
	entry, found := findNemoConfig(nestedNemoConfigs(item), configID)
	if !found {
		return nil, &ConfigNotFoundError{Server: serverName, ConfigID: configID}
	}

	if !isDeploymentReady(item) {
		return nil, &DeploymentNotReadyError{Name: serverName}
	}
	if endpoint, _, _ := unstructured.NestedString(item.Object, "status", "endpoint"); strings.TrimSpace(endpoint) == "" {
		return nil, &DeploymentNotReadyError{Name: serverName}
	}

	// Test traffic reaches the server through its published OpenShift
	// Route — the same front door every external consumer uses. The
	// cluster-internal service endpoint stays namespace-private by
	// design: the BFF never crosses the user's pod network, so no
	// network-policy exception is needed or wanted. The route object is
	// read through the Kubernetes API, which needs no network access.
	route, routeErr := client.GetRoute(ctx, namespace, serverName)
	if routeErr != nil {
		if apierrors.IsNotFound(routeErr) {
			return nil, &NoExposedRouteError{Name: serverName}
		}
		return nil, fmt.Errorf("error reading route for guardrails server %s: %w", serverName, routeErr)
	}
	routeHost, _, _ := unstructured.NestedString(route.Object, "spec", "host")
	if strings.TrimSpace(routeHost) == "" {
		return nil, &NoExposedRouteError{Name: serverName}
	}
	endpoint := "https://" + routeHost
	if err := validateGuardrailEndpoint(endpoint); err != nil {
		return nil, err
	}

	// Route certificates are signed by the ingress operator CA: the
	// pod's system trust verifies the cluster's default router
	// certificate, so the service serving CA pool does not apply. Local
	// development supplies its own route CA pool.
	var tlsConfig *tls.Config
	if r.local != nil && r.local.RouteCAs != nil {
		tlsConfig = &tls.Config{RootCAs: r.local.RouteCAs}
	}

	// The effective endpoint must be HTTPS before the requester's bearer
	// token is attached: an http service endpoint would send it in
	// plaintext over the cluster network. (Route rewriting forces https;
	// a plain-http service URL is only acceptable as input when a route
	// rewrite follows, which the check above already covered.)
	if effective, err := url.Parse(endpoint); err != nil || effective.Scheme != "https" {
		return nil, fmt.Errorf(
			"deployment endpoint %q is not HTTPS; refusing to send the requester credential over plaintext", endpoint)
	}

	token, err := client.BearerToken()
	if err != nil {
		return nil, fmt.Errorf("error resolving user token: %w", err)
	}

	// The dial map applies when configured (port-forward setups and
	// tests that pin route hosts to local listeners); entries are
	// specific hosts, so they cannot hijack unrelated connections.
	var dialMap map[string]string
	if r.local != nil {
		dialMap = r.local.DialMap
	}
	httpClient := &http.Client{
		Timeout:   guardrailTestTimeout,
		Transport: guardrailTransport(tlsConfig, dialMap),
		// The endpoint is validated to be an in-cluster service URL; a
		// redirect answer could otherwise send the request (with its
		// Authorization header) anywhere. Refuse to follow and fail the
		// request instead of surfacing the redirect response.
		CheckRedirect: func(_ *http.Request, _ []*http.Request) error {
			return fmt.Errorf("guardrail endpoint returned an unexpected redirect")
		},
	}
	// A custom Transport keeps idle keep-alive connections with no default
	// timeout; release them once the test round-trips are done.
	defer httpClient.CloseIdleConnections()

	// Model name resolution: an explicit request override wins, then the
	// configuration's own main model, then the name selected at server
	// creation (retained as an annotation — the guardrail service's model
	// discovery reports nothing for some wiring configurations), then the
	// guardrail service itself through its OpenAI-compatible /v1/models
	// endpoint.
	modelName := strings.TrimSpace(request.Model)
	configModel, configRailsNeedModel, classifyErr := classifyConfigSources(client, ctx, namespace, entry)
	if modelName == "" {
		modelName = configModel
	}
	if modelName == "" {
		if selectedName := item.GetAnnotations()[constants.MainModelNameAnnotation]; selectedName != "" {
			modelName = selectedName
		}
	}
	var modelDiscoveryErr error
	if modelName == "" {
		modelName, modelDiscoveryErr = fetchGuardrailModelName(ctx, httpClient, endpoint, token)
	}
	includeChat := true
	if modelName == "" {
		// The configuration's sources could not be read and no model was
		// found anywhere: it cannot be classified as checks-only, and
		// proceeding would send guardrails-checks as if its rails had been
		// verified to need no model. Fail closed.
		if classifyErr != nil {
			return nil, classifyErr
		}
		// A guardrail whose rails never call the main LLM (classifiers,
		// detection, masking) is fully testable without a model: the check
		// verdict is the result. Only the self-check family needs a model.
		if configRailsNeedModel {
			if modelDiscoveryErr != nil {
				// The service could not be asked which model it serves —
				// an upstream failure, not an unwired model.
				return nil, &GuardrailUpstreamError{Detail: modelDiscoveryErr.Error()}
			}
			if hasMainModelBaseURL(item) {
				return nil, &ModelNameRequiredError{Name: serverName}
			}
			return nil, &ModelNotWiredError{Name: serverName}
		}
		// Checks-only configurations proceed even when discovery failed:
		// their rails never call the model, so the outage does not affect
		// the verdict.
		includeChat = false
	}

	result, err := runGuardrailTest(ctx, httpClient, endpoint, token, modelName, strings.TrimSpace(request.Message), includeChat, configID)
	if err != nil {
		// The guardrail service itself failed (connection or error
		// response). The message is sanitized and describes a service the
		// requester is authorized to test, so it is safe to surface.
		return nil, &GuardrailUpstreamError{Detail: err.Error()}
	}
	return result, nil
}

// GuardrailUpstreamError reports a failure of the guardrail service itself
// during a test: the connection failed or the service answered with an error
// status. The detail is derived from the runGuardrailTest messages, which are
// truncated and contain no credentials.
type GuardrailUpstreamError struct {
	Detail string
}

func (e *GuardrailUpstreamError) Error() string {
	return e.Detail
}


// guardrailTransport builds the HTTP transport for guardrail test calls. The
// dialMap is a local-development override: it redirects TCP connections to a
// guardrail service hostname (typically an `oc port-forward` listener) while
// leaving the request URL untouched, so TLS SNI and certificate validation
// against the service serving CA keep working. Keys are exact hostnames, or
// wildcard patterns like "*.svc.cluster.local" matching any subdomain of the
// suffix; exact entries take precedence over wildcards.
func guardrailTransport(tlsConfig *tls.Config, dialMap map[string]string) *http.Transport {
	transport := &http.Transport{
		// Trust the service serving CA that signs the guardrail service
		// certificate; falls back to the system pool.
		TLSClientConfig: tlsConfig,
	}
	if len(dialMap) == 0 {
		return transport
	}
	baseDialer := &net.Dialer{Timeout: 10 * time.Second}
	transport.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if host, _, err := net.SplitHostPort(addr); err == nil {
			if override, ok := dialMap[host]; ok {
				addr = override
			} else {
				for pattern, override := range dialMap {
					if strings.HasPrefix(pattern, "*.") && strings.HasSuffix(host, pattern[1:]) {
						addr = override
						break
					}
				}
			}
		}
		return baseDialer.DialContext(ctx, network, addr)
	}
	return transport
}

// validateGuardrailEndpoint checks that a deployment endpoint is an
// in-cluster service URL. The endpoint comes from the CR status, but it is
// validated before the BFF connects to it.
func validateGuardrailEndpoint(endpoint string) error {
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Scheme == "" || parsed.Host == "" {
		return fmt.Errorf("deployment endpoint %q is not a valid URL", endpoint)
	}
	if parsed.Scheme != "https" && parsed.Scheme != "http" {
		return fmt.Errorf("deployment endpoint scheme must be http or https, got %q", parsed.Scheme)
	}
	hostname := parsed.Hostname()
	if !strings.HasSuffix(hostname, ".svc") && !strings.HasSuffix(hostname, ".svc.cluster.local") {
		return fmt.Errorf("deployment endpoint %q is not an in-cluster service URL", endpoint)
	}
	return nil
}

// guardrailTLSConfig builds the TLS configuration trusting the CA that signs
// the guardrail service certificate. The operator creates a per-deployment
// CA bundle ConfigMap (<name>-ca-bundle); the namespace-synced
// openshift-service-ca.crt ConfigMap is the fallback. When neither is
// readable, nil is returned and the system pool is used.
func (r *GuardrailsRepository) guardrailTLSConfig(client k8s.KubernetesClientInterface, ctx context.Context, namespace, name string) *tls.Config {
	configMapNames := []string{
		fmt.Sprintf("%s-ca-bundle", name),
		constants.ServiceCAConfigMapFallback,
	}
	for _, configMapName := range configMapNames {
		configMap, err := client.GetConfigMap(ctx, namespace, configMapName)
		if err != nil {
			continue
		}
		pemBytes, ok := configMap.Data[constants.ServiceCAConfigMapKey]
		if !ok {
			continue
		}
		pool := x509.NewCertPool()
		if pool.AppendCertsFromPEM([]byte(pemBytes)) {
			return &tls.Config{RootCAs: pool}
		}
	}
	return nil
}

// guardrailModelsResponse is the subset of the OpenAI-compatible /v1/models
// response the model name resolution needs.
type guardrailModelsResponse struct {
	Data []struct {
		ID string `json:"id"`
	} `json:"data"`
}

// fetchGuardrailModelName asks the guardrail service which model it is
// wired to through its OpenAI-compatible /v1/models endpoint. A successful
// response with no models returns ("", nil) — a legitimate no-model
// service. Transport failures, non-200 responses, and unparseable bodies
// return an error: the caller must not mistake an upstream outage for an
// unwired model.
func fetchGuardrailModelName(ctx context.Context, httpClient *http.Client, endpoint, token string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimSuffix(endpoint, "/")+"/v1/models", nil)
	if err != nil {
		return "", fmt.Errorf("building model discovery request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := httpClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("guardrail model discovery request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("guardrail model discovery failed with status %d", resp.StatusCode)
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return "", fmt.Errorf("reading guardrail model discovery response: %w", err)
	}
	var models guardrailModelsResponse
	if err := json.Unmarshal(body, &models); err != nil {
		return "", fmt.Errorf("guardrail model discovery response is not valid JSON: %w", err)
	}
	for _, model := range models.Data {
		if name := strings.TrimSpace(model.ID); name != "" {
			return name, nil
		}
	}
	return "", nil
}

// guardrailChatResponse is the subset of the OpenAI-compatible chat completion
// response the test result surfaces.
type guardrailChatResponse struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Guardrails struct {
		ConfigID string `json:"config_id"`
	} `json:"guardrails"`
}

// guardrailCheckResponse is the /v1/checks response: a structured verdict.
type guardrailCheckResponse struct {
	Status  string `json:"status"`
	Content string `json:"content"`
	Rail    string `json:"rail"`
}

// classifyConfigSources reads each of the configuration's ConfigMaps
// once, deriving the main model name and whether any rail flow needs the
// main LLM. A read failure is reported: an unreadable source cannot be
// classified, and treating it as model-free would send guardrails-checks
// as if its rails had been verified to need no model. When a readable
// source provides the main model, the model is known regardless of an
// unreadable one, so the classification stands and the error is nil.
func classifyConfigSources(
	client k8s.KubernetesClientInterface,
	ctx context.Context,
	namespace string,
	entry models.GuardrailNemoConfig,
) (mainModel string, railsRequireModel bool, err error) {
	var readErr error
	for _, configMapName := range entry.ConfigMaps {
		configMap, getErr := client.GetConfigMap(ctx, namespace, configMapName)
		if getErr != nil {
			if readErr == nil {
				readErr = fmt.Errorf("error reading configuration source %s: %w", configMapName, getErr)
			}
			continue
		}
		if configYAML, ok := configMap.Data[constants.GuardrailsConfigYAMLKey]; ok {
			if name := mainModelNameFromConfig(configYAML); name != "" && mainModel == "" {
				mainModel = name
			}
			summary := parseConfigSummary(configYAML)
			for _, railFlow := range summary.RailFlows {
				if railFlowRequiresModel(railFlow.Flow) {
					railsRequireModel = true
				}
			}
		}
	}
	if readErr != nil && mainModel == "" {
		return "", false, readErr
	}
	return mainModel, railsRequireModel, nil
}

// runGuardrailTest performs the check and chat calls against a guardrail
// endpoint, selecting the configuration through guardrails.config_id. It is
// separate from TestServerConfig so tests can exercise it against an
// httptest server. When includeChat is false (checks-only guardrails without
// a model), the check verdict is the whole result.
func runGuardrailTest(
	ctx context.Context,
	httpClient *http.Client,
	endpoint, token, model, message string,
	includeChat bool,
	configID string,
) (*models.GuardrailTestResult, error) {
	result := &models.GuardrailTestResult{}

	// The checks endpoint requires a model field even when the rails never
	// call one; an inert placeholder keeps the request valid.
	if model == "" {
		model = "guardrails-checks"
	}

	body, err := json.Marshal(map[string]interface{}{
		"model":    model,
		"messages": []map[string]string{{"role": "user", "content": message}},
		"guardrails": map[string]interface{}{
			"config_id": configID,
		},
	})
	if err != nil {
		return nil, err
	}

	// 1. Structured verdict. Configurations that do not support check
	// requests (Colang 2.0) answer 422; the verdict is then unknown.
	checkBody, checkStatus, err := postGuardrailJSON(ctx, httpClient, endpoint+"/v1/checks", token, body)
	if err != nil {
		return nil, fmt.Errorf("guardrail check request failed: %w", err)
	}
	switch checkStatus {
	case http.StatusOK:
		var check guardrailCheckResponse
		if err := json.Unmarshal(checkBody, &check); err != nil {
			return nil, fmt.Errorf("guardrail check response is not valid JSON: %w", err)
		}
		// A missing or unrecognized status must not pass through as a
		// verdict: treating it as not-blocked would continue to the chat
		// call and report a malformed upstream response as a pass. The
		// checks endpoint reports "passed" or "blocked".
		if check.Status != "passed" && check.Status != "blocked" {
			return nil, fmt.Errorf(
				"guardrail check response has unrecognized status %q", check.Status)
		}
		result.Status = check.Status
		result.Content = check.Content
		result.Rail = check.Rail
	case http.StatusUnprocessableEntity:
		// Configurations that do not support check requests (Colang 2.0)
		// answer 422; the verdict is then unknown.
		result.Status = "unknown"
	default:
		return nil, fmt.Errorf("guardrail check request failed with status %d%s",
			checkStatus, upstreamDetail(checkBody))
	}

	// 2. The model's answer. Skipped when the rails already blocked the
	// message: the check response carries the block message and the model is
	// not called. Also skipped for checks-only guardrails without a model.
	if result.Status == "blocked" || !includeChat {
		return result, nil
	}

	chatBody, chatStatus, err := postGuardrailJSON(ctx, httpClient, endpoint+"/v1/chat/completions", token, body)
	if err != nil {
		return nil, fmt.Errorf("guardrail chat completion request failed: %w", err)
	}
	if chatStatus != http.StatusOK {
		return nil, fmt.Errorf("guardrail chat completion request failed with status %d%s",
			chatStatus, upstreamDetail(chatBody))
	}
	var chat guardrailChatResponse
	if err := json.Unmarshal(chatBody, &chat); err != nil {
		return nil, fmt.Errorf("guardrail chat completion response is not valid JSON: %w", err)
	}
	if len(chat.Choices) > 0 {
		result.ModelResponse = chat.Choices[0].Message.Content
	}
	result.ConfigID = chat.Guardrails.ConfigID
	if result.Content == "" {
		result.Content = result.ModelResponse
	}
	return result, nil
}

// postGuardrailJSON posts the body to the guardrail endpoint with the user's
// token and returns the response status and body.
func postGuardrailJSON(ctx context.Context, httpClient *http.Client, endpoint, token string, body []byte) ([]byte, int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, 0, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+token)

	resp, err := httpClient.Do(req)
	if err != nil {
		return nil, 0, err
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, resp.StatusCode, err
	}
	return respBody, resp.StatusCode, nil
}

// upstreamDetail extracts a message-safe detail from an upstream error
// body: only allowlisted JSON fields (error.message, detail, message) are
// surfaced, never the raw response, so upstream internals cannot leak into
// user-facing errors or logs. Returns an empty string (or a ": " prefix is
// omitted by the caller) when nothing safe is available.
func upstreamDetail(body []byte) string {
	var parsed struct {
		Error struct {
			Message string `json:"message"`
		} `json:"error"`
		Detail  string `json:"detail"`
		Message string `json:"message"`
	}
	if err := json.Unmarshal(body, &parsed); err != nil {
		return ""
	}
	detail := strings.TrimSpace(parsed.Error.Message)
	if detail == "" {
		detail = strings.TrimSpace(parsed.Detail)
	}
	if detail == "" {
		detail = strings.TrimSpace(parsed.Message)
	}
	if detail == "" {
		return ""
	}
	if len(detail) > 200 {
		detail = detail[:200]
	}
	return ": " + detail
}
