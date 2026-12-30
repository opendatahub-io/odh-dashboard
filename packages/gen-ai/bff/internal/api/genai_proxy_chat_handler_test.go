package api

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/julienschmidt/httprouter"
	. "github.com/onsi/ginkgo/v2"
	"github.com/opendatahub-io/gen-ai/internal/constants"
	"github.com/opendatahub-io/gen-ai/internal/integrations"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

var _ = Describe("GenAIProxyNSChatCompletionsHandler", func() {
	var app App

	BeforeEach(func() {
		app = NewK8sLSTestApp()
	})

	It("should return 401 without auth identity", func() {
		body := `{"model":"some-model","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(GinkgoT(), http.StatusUnauthorized, rr.Code)
	})

	It("should return 400 when model field is missing", func() {
		t := GinkgoT()
		body := `{"messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusBadRequest, rr.Code)
		var errResp map[string]interface{}
		err := json.Unmarshal(rr.Body.Bytes(), &errResp)
		require.NoError(t, err)
		assert.Contains(t, errResp["error"].(map[string]interface{})["message"], "model")
	})

	It("should return 400 when messages field is missing", func() {
		t := GinkgoT()
		body := `{"model":"some-model"}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusBadRequest, rr.Code)
		var errResp map[string]interface{}
		err := json.Unmarshal(rr.Body.Bytes(), &errResp)
		require.NoError(t, err)
		assert.Contains(t, errResp["error"].(map[string]interface{})["message"], "messages")
	})

	It("should proxy streaming request successfully and forward chunks as separate writes", func() {
		t := GinkgoT()

		// Send two SSE events as separate Flush calls so the proxy must forward
		// at least two distinct writes — a single buffered write would pass the
		// body/status assertions below but prove nothing about streaming behaviour.
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/event-stream")
			w.WriteHeader(http.StatusOK)
			flusher, ok := w.(http.Flusher)
			fmt.Fprint(w, "data: {\"id\":\"chatcmpl-1\",\"object\":\"chat.completion.chunk\"}\n\n")
			if ok {
				flusher.Flush()
			}
			// Sleep between chunks so the proxy's Read loop sees them as separate reads,
			// making the writeCount > 1 assertion deterministic.
			time.Sleep(20 * time.Millisecond)
			fmt.Fprint(w, "data: [DONE]\n\n")
			if ok {
				flusher.Flush()
			}
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{
			Transport: &redirectTransport{target: upstream.URL},
		}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}],"stream":true}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		crr := &countingResponseRecorder{ResponseRecorder: httptest.NewRecorder()}
		app.GenAIProxyNSChatCompletionsHandler(crr, req, params)

		assert.Equal(t, http.StatusOK, crr.Code)
		assert.Contains(t, crr.Body.String(), "chat.completion.chunk")
		assert.Greater(t, crr.writeCount, 1, "streaming proxy must forward upstream chunks as separate writes, not buffer into one")
	})

	It("should return 400 when messages is not a JSON array", func() {
		t := GinkgoT()
		body := `{"model":"some-model","messages":{"role":"user","content":"hi"}}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusBadRequest, rr.Code)
		var errResp map[string]interface{}
		err := json.Unmarshal(rr.Body.Bytes(), &errResp)
		require.NoError(t, err)
		assert.Contains(t, errResp["error"].(map[string]interface{})["message"], "array")
	})

	It("should return 413 when request body exceeds size limit", func() {
		t := GinkgoT()
		oversized := `{"model":"m","messages":[{"role":"user","content":"` + strings.Repeat("x", 6*1024*1024) + `"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(oversized))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusRequestEntityTooLarge, rr.Code)
	})

	It("should strip passthrough provider prefix from model ID when proxying", func() {
		t := GinkgoT()

		var receivedModel string
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqBody, _ := io.ReadAll(r.Body)
			var parsed map[string]interface{}
			_ = json.Unmarshal(reqBody, &parsed)
			receivedModel, _ = parsed["model"].(string)
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":"chatcmpl-1","object":"chat.completion","choices":[]}`)
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{
			Transport: &redirectTransport{target: upstream.URL},
		}

		body := `{"model":"genai-bff-proxy/llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Equal(t, "llama-32-3b-instruct", receivedModel)
	})

	It("should preserve slash-delimited custom endpoint model IDs after passthrough prefix", func() {
		t := GinkgoT()

		var receivedModel string
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			reqBody, _ := io.ReadAll(r.Body)
			var parsed map[string]interface{}
			_ = json.Unmarshal(reqBody, &parsed)
			receivedModel, _ = parsed["model"].(string)
			w.Header().Set("Content-Type", "application/json")
			fmt.Fprint(w, `{"id":"chatcmpl-1","object":"chat.completion","choices":[]}`)
		}))
		defer upstream.Close()

		app.kubernetesClientFactory = &proxyCredentialsK8sFactory{client: &proxyCredentialsK8sClient{
			externalModelsConfig: customEndpointConfig(upstream.URL, "endpoint-gemini-custom", "gemini/gemini-2.5-flash-lite", "", ""),
		}}
		app.httpClient = upstream.Client()

		body := `{"model":"genai-bff-proxy/gemini/gemini-2.5-flash-lite","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "test-ns")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Equal(t, "gemini/gemini-2.5-flash-lite", receivedModel)
	})

	It("should return 404 when model is not found", func() {
		t := GinkgoT()
		body := `{"model":"nonexistent-model","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/test-ns/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "test-ns")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "test-ns"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusNotFound, rr.Code)
	})

	It("should proxy request to upstream and return response (happy path)", func() {
		t := GinkgoT()

		upstreamResponse := `{"id":"chatcmpl-123","object":"chat.completion","choices":[{"message":{"role":"assistant","content":"Hello!"}}]}`
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			assert.Equal(t, http.MethodPost, r.Method)
			assert.Contains(t, r.URL.Path, "/chat/completions")
			assert.Equal(t, "application/json", r.Header.Get("Content-Type"))

			reqBody, err := io.ReadAll(r.Body)
			require.NoError(t, err)
			var parsed map[string]interface{}
			require.NoError(t, json.Unmarshal(reqBody, &parsed))
			assert.Equal(t, "llama-32-3b-instruct", parsed["model"])

			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusOK)
			fmt.Fprint(w, upstreamResponse)
		}))
		defer upstream.Close()

		// Redirect all outgoing HTTP to our test server regardless of target URL.
		app.httpClient = &http.Client{
			Transport: &redirectTransport{target: upstream.URL},
		}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Contains(t, rr.Header().Get("Content-Type"), "application/json")
		assert.Contains(t, rr.Body.String(), "chatcmpl-123")
	})

	It("should pin Content-Type to application/json and add nosniff when upstream returns text/html (XSS, RHAI-58068)", func() {
		t := GinkgoT()

		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			w.Header().Add("Set-Cookie", "session=evil; Path=/")
			w.Header().Set("X-Header-Test", "should-not-be-forwarded")
			w.Header().Set("Retry-After", "<script>alert(1)</script>") // hostile value must be dropped
			w.WriteHeader(http.StatusOK)
			fmt.Fprint(w, `<html><script>alert(1)</script></html>`)
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Equal(t, "application/json", rr.Header().Get("Content-Type"))
		assert.Equal(t, "nosniff", rr.Header().Get("X-Content-Type-Options"))
		assert.Empty(t, rr.Header().Values("Set-Cookie"))
		assert.Empty(t, rr.Header().Get("X-Header-Test"))
		// Hostile Retry-After must not be forwarded
		assert.Empty(t, rr.Header().Get("Retry-After"))
		// Body forwarded byte-for-byte unchanged
		assert.Equal(t, `<html><script>alert(1)</script></html>`, rr.Body.String())
	})

	It("should pin Content-Type to text/event-stream for streaming even when upstream sends text/html", func() {
		t := GinkgoT()

		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html")
			w.Header().Add("Set-Cookie", "session=evil; Path=/")
			w.Header().Set("X-Header-Test", "should-not-be-forwarded")
			w.Header().Set("X-Accel-Buffering", "yes") // hostile value — BFF must override with its fixed "no"
			w.WriteHeader(http.StatusOK)
			fmt.Fprint(w, "data: {\"object\":\"chat.completion.chunk\"}\n\n")
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}],"stream":true}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusOK, rr.Code)
		assert.Equal(t, "text/event-stream", rr.Header().Get("Content-Type"))
		assert.Equal(t, "nosniff", rr.Header().Get("X-Content-Type-Options"))
		// Reverse-proxy buffering must be disabled for successful SSE so chunks
		// stay incremental through nginx-fronted deployments
		assert.Equal(t, "no", rr.Header().Get("X-Accel-Buffering"))
		// Header drops apply to streaming responses too
		assert.Empty(t, rr.Header().Values("Set-Cookie"))
		assert.Empty(t, rr.Header().Get("X-Header-Test"))
		// Body forwarded byte-for-byte unchanged
		assert.Equal(t, "data: {\"object\":\"chat.completion.chunk\"}\n\n", rr.Body.String())
	})

	It("should label upstream error bodies as application/json even for stream:true requests, and forward valid Retry-After", func() {
		t := GinkgoT()

		// OpenAI-compatible upstreams return a JSON error envelope for failures
		// even when stream:true was requested; mislabeling it as SSE breaks
		// content-type-based structured error decoding.
		errBody := `{"error":{"message":"Rate limit reached","type":"rate_limit_error"}}`
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "text/html") // hostile type, deliberately
			w.Header().Set("Retry-After", "30")
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprint(w, errBody)
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}],"stream":true}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusTooManyRequests, rr.Code)
		assert.Equal(t, "application/json", rr.Header().Get("Content-Type"))
		assert.Equal(t, "nosniff", rr.Header().Get("X-Content-Type-Options"))
		// X-Accel-Buffering applies only to successful SSE responses
		assert.Empty(t, rr.Header().Get("X-Accel-Buffering"))
		// Valid Retry-After is safe protocol metadata and must survive the allowlist
		assert.Equal(t, "30", rr.Header().Get("Retry-After"))
		// Error body forwarded byte-for-byte unchanged
		assert.Equal(t, errBody, rr.Body.String())
	})

	It("should forward valid Retry-After on non-streaming 503 responses", func() {
		t := GinkgoT()

		errBody := `{"error":{"message":"model overloaded"}}`
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Retry-After", "Fri, 18 Dec 2026 12:00:00 GMT") // HTTP-date form
			w.WriteHeader(http.StatusServiceUnavailable)
			fmt.Fprint(w, errBody)
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusServiceUnavailable, rr.Code)
		assert.Equal(t, "application/json", rr.Header().Get("Content-Type"))
		assert.Equal(t, "nosniff", rr.Header().Get("X-Content-Type-Options"))
		assert.Equal(t, "Fri, 18 Dec 2026 12:00:00 GMT", rr.Header().Get("Retry-After"))
		assert.Equal(t, errBody, rr.Body.String())
	})

	It("should omit the upstream Retry-After when a buffered response cannot be read", func() {
		t := GinkgoT()
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Retry-After", "30")
			// End the response before sending the declared body length.
			w.Header().Set("Content-Length", "100")
			w.WriteHeader(http.StatusServiceUnavailable)
			fmt.Fprint(w, "incomplete body")
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		res := rr.Result()
		defer res.Body.Close()
		assert.Equal(t, http.StatusInternalServerError, res.StatusCode)
		assert.Equal(t, "application/json", res.Header.Get("Content-Type"))
		assert.Empty(t, res.Header.Values("Retry-After"))
	})

	It("should drop Retry-After when the upstream Connection header nominates it as connection-specific", func() {
		t := GinkgoT()

		errBody := `{"error":{"message":"Rate limit reached"}}`
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			w.Header().Set("Retry-After", "30")
			// Mixed case + extra token to exercise case-insensitive comma-separated parsing
			w.Header().Set("Connection", "keep-alive, rEtRy-afTer")
			w.WriteHeader(http.StatusTooManyRequests)
			fmt.Fprint(w, errBody)
		}))
		defer upstream.Close()

		app.httpClient = &http.Client{Transport: &redirectTransport{target: upstream.URL}}

		body := `{"model":"llama-32-3b-instruct","messages":[{"role":"user","content":"hi"}]}`
		req := httptest.NewRequest(http.MethodPost, "/api/v1/genai-proxy/ns/mock-test-namespace-1/v1/chat/completions", strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")

		identity := &integrations.RequestIdentity{Token: "test-token"}
		ctx := context.WithValue(req.Context(), constants.RequestIdentityKey, identity)
		ctx = context.WithValue(ctx, constants.NamespaceQueryParameterKey, "mock-test-namespace-1")
		req = req.WithContext(ctx)

		params := httprouter.Params{{Key: "namespace", Value: "mock-test-namespace-1"}}
		rr := httptest.NewRecorder()
		app.GenAIProxyNSChatCompletionsHandler(rr, req, params)

		assert.Equal(t, http.StatusTooManyRequests, rr.Code)
		// Nominated headers are connection-specific (RFC 9110 §7.6.1) — never forwarded
		assert.Empty(t, rr.Header().Get("Retry-After"))
		// Connection itself is also never forwarded
		assert.Empty(t, rr.Header().Get("Connection"))
		assert.Equal(t, errBody, rr.Body.String())
	})
})

// countingResponseRecorder wraps httptest.ResponseRecorder and counts the number
// of Write calls so tests can assert that a streaming proxy forwards multiple
// upstream chunks as separate writes rather than buffering everything.
type countingResponseRecorder struct {
	*httptest.ResponseRecorder
	writeCount int
}

func (c *countingResponseRecorder) Write(b []byte) (int, error) {
	c.writeCount++
	return c.ResponseRecorder.Write(b)
}

// redirectTransport intercepts all HTTP requests and rewrites their URL to point
// at a local test server, preserving the original path and query.
type redirectTransport struct {
	target string
}

func (t *redirectTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.URL.Scheme = "http"
	clone.URL.Host = strings.TrimPrefix(t.target, "http://")
	return http.DefaultTransport.RoundTrip(clone)
}

func TestIsValidRetryAfter(t *testing.T) {
	tests := []struct {
		name  string
		value string
		valid bool
	}{
		{"integer seconds", "30", true},
		{"zero", "0", true},
		{"leading plus sign rejected (RFC 9110 delay-seconds is 1*DIGIT)", "+30", false},
		{"negative zero rejected", "-0", false},
		{"whitespace-padded integer", " 42 ", true},
		{"IMF-fixdate", "Fri, 18 Dec 2026 12:00:00 GMT", true},
		{"RFC 850 date with GMT", "Friday, 18-Dec-26 12:00:00 GMT", true},
		{"asctime date with implicit UTC", "Sun Nov  6 08:49:37 1994", true},
		{"asctime date with two-digit day", "Fri Dec 18 12:00:00 2026", true},
		{"whitespace-padded HTTP-date", " Fri, 18 Dec 2026 12:00:00 GMT ", true},
		{"IMF-fixdate with fractional seconds rejected", "Fri, 18 Dec 2026 12:00:00.5 GMT", false},
		{"RFC 850 date with fractional seconds rejected", "Friday, 18-Dec-26 12:00:00,5 GMT", false},
		{"asctime date with fractional seconds rejected", "Sun Nov  6 08:49:37.5 1994", false},
		{"IMF-fixdate with extra internal whitespace rejected", "Fri,  18 Dec 2026 12:00:00 GMT", false},
		{"IMF-fixdate with lowercase weekday rejected", "fri, 18 Dec 2026 12:00:00 GMT", false},
		{"asctime date with missing day padding rejected", "Sun Nov 6 08:49:37 1994", false},
		{"IMF-fixdate with invalid calendar date rejected", "Mon, 30 Feb 2026 12:00:00 GMT", false},
		{"IMF-fixdate with PST rejected", "Fri, 18 Dec 2026 12:00:00 PST", false},
		{"IMF-fixdate with UTC rejected", "Fri, 18 Dec 2026 12:00:00 UTC", false},
		{"IMF-fixdate with lowercase GMT rejected", "Fri, 18 Dec 2026 12:00:00 gmt", false},
		{"RFC 850 date with PST rejected", "Friday, 18-Dec-26 12:00:00 PST", false},
		{"RFC 850 date with UTC rejected", "Friday, 18-Dec-26 12:00:00 UTC", false},
		{"RFC 850 date with numeric timezone rejected", "Friday, 18-Dec-26 12:00:00 +0000", false},
		{"RFC 850 date with lowercase GMT rejected", "Friday, 18-Dec-26 12:00:00 gmt", false},
		{"RFC 850 date without timezone rejected", "Friday, 18-Dec-26 12:00:00", false},
		{"asctime date with explicit timezone rejected", "Sun Nov  6 08:49:37 1994 GMT", false},
		{"negative seconds", "-5", false},
		{"non-numeric", "soon", false},
		{"script injection", "<script>alert(1)</script>", false},
		{"empty", "", false},
		{"mixed garbage", "30; url=javascript:alert(1)", false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.valid, isValidRetryAfter(tt.value))
		})
	}
}

func TestIsConnectionNominated(t *testing.T) {
	respWith := func(conn ...string) *http.Response {
		resp := &http.Response{Header: http.Header{}}
		for _, c := range conn {
			resp.Header.Add("Connection", c)
		}
		return resp
	}
	tests := []struct {
		name  string
		resp  *http.Response
		nomed bool
	}{
		{"no Connection header", respWith(), false},
		{"unrelated token", respWith("keep-alive"), false},
		{"exact match", respWith("retry-after"), true},
		{"case-insensitive match", respWith("RETRY-AFTER"), true},
		{"second token in comma list", respWith("keep-alive, retry-after"), true},
		{"multiple Connection values", respWith("keep-alive", "retry-after"), true},
		{"padded token", respWith("  retry-after  "), true},
		{"prefix only is not a match", respWith("retry-afterwards"), false},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.nomed, isConnectionNominated(tt.resp, "Retry-After"))
		})
	}
}
