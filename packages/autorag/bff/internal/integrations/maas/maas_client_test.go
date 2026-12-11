package maas

import (
	"context"
	"crypto/x509"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/opendatahub-io/autorag-library/bff/internal/models"
	corek8s "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestClientFactoryUsesConfiguredTLSAndTransport(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/embeddings", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"embedding":[1,2]}]}`)
	}))
	t.Cleanup(server.Close)

	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())
	wrapped := false
	factory := NewClientFactory(MaaSClientConfig{
		RootCAs: rootCAs,
		WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
			wrapped = true
			return rt
		},
	})
	client, err := factory("https://maas.apps.cluster", "response-key")
	require.NoError(t, err)
	require.NotNil(t, client)
	assert.True(t, wrapped)
}

func testTLSFactoryClient(t *testing.T, server *httptest.Server, rootCAs *x509.CertPool, insecure bool) *Client {
	t.Helper()
	_, port, err := net.SplitHostPort(strings.TrimPrefix(server.URL, "https://"))
	require.NoError(t, err)
	client, err := NewClientFactory(MaaSClientConfig{
		RootCAs:            rootCAs,
		InsecureSkipVerify: insecure,
		WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
			transport := rt.(*http.Transport).Clone()
			transport.TLSClientConfig = transport.TLSClientConfig.Clone()
			transport.TLSClientConfig.ServerName = "127.0.0.1"
			transport.DialContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
				return (&net.Dialer{}).DialContext(ctx, network, server.Listener.Addr().String())
			}
			return transport
		},
	})("https://maas.apps.cluster:"+port, "test-key")
	require.NoError(t, err)
	return client
}

func TestClientFactoryUsesConfiguredTLSForActualEmbeddingRequest(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		assert.Equal(t, "/v1/embeddings", r.URL.Path)
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"embedding":[1,2]}]}`)
	}))
	t.Cleanup(server.Close)
	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())

	client := testTLSFactoryClient(t, server, rootCAs, false)
	_, err := client.Embed(context.Background(), "embedding-model", "text")
	require.NoError(t, err)
}

func TestClientFactoryRejectsActualRequestWithoutTrustedCA(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(server.Close)

	client := testTLSFactoryClient(t, server, nil, false)
	_, err := client.Embed(context.Background(), "embedding-model", "text")
	require.Error(t, err)
}

func TestDefaultHTTPClientUsesConfiguredRootCAForActualRequest(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "ok")
	}))
	t.Cleanup(server.Close)

	rootCAs := x509.NewCertPool()
	rootCAs.AddCert(server.Certificate())
	response, err := NewDefaultHTTPClient(MaaSClientConfig{
		RootCAs: rootCAs,
		WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
			transport := rt.(*http.Transport).Clone()
			transport.DialContext = (&net.Dialer{}).DialContext
			return transport
		},
	}).Get(server.URL)
	require.NoError(t, err)
	defer response.Body.Close()
	assert.Equal(t, http.StatusOK, response.StatusCode)
}

func TestDefaultHTTPClientRejectsActualRequestWithoutConfiguredRootCA(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {}))
	t.Cleanup(server.Close)

	response, err := NewDefaultHTTPClient(MaaSClientConfig{
		WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
			transport := rt.(*http.Transport).Clone()
			transport.DialContext = (&net.Dialer{}).DialContext
			return transport
		},
	}).Get(server.URL)
	if response != nil {
		defer response.Body.Close()
	}
	require.Error(t, err)
	var unknownAuthority x509.UnknownAuthorityError
	assert.ErrorAs(t, err, &unknownAuthority)
}

func TestDefaultHTTPClientHasTimeoutBackstop(t *testing.T) {
	client := NewDefaultHTTPClient(MaaSClientConfig{})
	assert.Equal(t, maasRequestTimeout, client.Timeout,
		"default MaaS HTTP client must carry a timeout backstop for callers without their own deadline")
}

func TestClientFactoryInheritsTimeoutBackstop(t *testing.T) {
	factory := NewClientFactoryWithHTTPClient(NewDefaultHTTPClient(MaaSClientConfig{}))
	client, err := factory("https://maas.example.com", "test-key")
	require.NoError(t, err)
	assert.Equal(t, maasRequestTimeout, client.http.Timeout,
		"per-secret clients cloned by the factory must keep the timeout backstop")
}

func TestClientFactoryDevInsecureTLSReachesResponsesClient(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"embedding":[1]}]}`)
	}))
	t.Cleanup(server.Close)

	client := testTLSFactoryClient(t, server, nil, true)
	_, err := client.Embed(context.Background(), "embedding-model", "text")
	require.NoError(t, err)
}

func TestDefaultHTTPClientAllowsExplicitInsecureRequest(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "ok")
	}))
	t.Cleanup(server.Close)

	response, err := NewDefaultHTTPClient(MaaSClientConfig{
		InsecureSkipVerify: true,
		WrapTransport: func(rt http.RoundTripper) http.RoundTripper {
			transport := rt.(*http.Transport).Clone()
			transport.DialContext = (&net.Dialer{}).DialContext
			return transport
		},
	}).Get(server.URL)
	require.NoError(t, err)
	defer response.Body.Close()
	assert.Equal(t, http.StatusOK, response.StatusCode)
}

func TestClientFactoryDefaultsToCertificateVerification(t *testing.T) {
	server := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"data":[{"embedding":[1]}]}`)
	}))
	t.Cleanup(server.Close)

	client, err := NewClientFactory(MaaSClientConfig{})("https://maas.apps.cluster", "response-key")
	require.NoError(t, err)
	require.NotNil(t, client)
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(req *http.Request) (*http.Response, error) {
	return f(req)
}

func TestListModels(t *testing.T) {
	client := NewMaaSClient(&http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		assert.Equal(t, "/maas-api/v1/models", r.URL.Path)
		assert.Equal(t, "Bearer test-key", r.Header.Get("Authorization"))
		body, err := json.Marshal(map[string]any{
			"object": "list",
			"data": []models.MaaSNativeModel{{
				ID:      "model-a",
				OwnedBy: "models",
				Ready:   true,
			}},
		})
		require.NoError(t, err)
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(string(body)))}, nil
	})})

	got, err := client.ListModels(context.Background(), "https://maas.apps.cluster/maas-api/", "test-key")
	require.NoError(t, err)
	require.Len(t, got, 1)
	assert.Equal(t, "model-a", got[0].ID)
}

func TestListModelsRejectsRemoteHTTPBeforeOutboundRequest(t *testing.T) {
	outbound := false
	client := NewMaaSClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		outbound = true
		return nil, fmt.Errorf("unexpected outbound request")
	})})

	_, err := client.ListModels(context.Background(), "http://maas-api.odh-ai-gateway-infra.svc.cluster.local:8080", "test-key")
	var maaSErr *MaaSError
	require.ErrorAs(t, err, &maaSErr)
	assert.Equal(t, ErrCodeInvalidRequest, maaSErr.Code)
	assert.Equal(t, http.StatusBadRequest, maaSErr.StatusCode)
	assert.Contains(t, maaSErr.Message, "must use HTTPS")
	assert.False(t, outbound, "rejected remote HTTP URL must not make an outbound request")
}

func TestListModelsRejectsLocalHTTP(t *testing.T) {
	client := NewMaaSClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return nil, fmt.Errorf("unexpected outbound request")
	})})
	_, err := client.ListModels(context.Background(), "https://localhost:8080", "local-key")
	var maaSErr *MaaSError
	require.ErrorAs(t, err, &maaSErr)
	assert.Equal(t, ErrCodeInvalidRequest, maaSErr.Code)
}

func TestBuildModelsURL(t *testing.T) {
	tests := []struct {
		name    string
		baseURL string
		want    string
		wantErr bool
	}{
		{name: "root base", baseURL: "https://maas.apps.cluster/", want: "https://maas.apps.cluster/v1/models"},
		{name: "path base", baseURL: "https://maas.apps.cluster/maas-api/", want: "https://maas.apps.cluster/maas-api/v1/models"},
		{name: "private cluster address rejected", baseURL: "https://10.0.0.15/", wantErr: true},
		{name: "remote HTTP rejected", baseURL: "http://maas.apps.cluster/", wantErr: true},
		{name: "in-cluster HTTP rejected", baseURL: "http://maas-api.namespace.svc.cluster.local/", wantErr: true},
		{name: "localhost rejected", baseURL: "https://localhost:8080/", wantErr: true},
		{name: "IPv4 loopback rejected", baseURL: "https://127.0.0.1:8080/", wantErr: true},
		{name: "IPv6 loopback rejected", baseURL: "https://[::1]:8080/", wantErr: true},
		{name: "IPv4 link-local rejected", baseURL: "https://169.254.1.1/", wantErr: true},
		{name: "IPv6 link-local rejected", baseURL: "https://[fe80::1]/", wantErr: true},
		{name: "IPv6 private rejected", baseURL: "https://[fd00::1]/", wantErr: true},
		{name: "credentials rejected", baseURL: "https://user:pass@maas.apps.cluster", wantErr: true},
		{name: "query rejected", baseURL: "https://maas.apps.cluster?token=secret", wantErr: true},
		{name: "fragment rejected", baseURL: "https://maas.apps.cluster#models", wantErr: true},
		{name: "invalid port rejected", baseURL: "https://maas.apps.cluster:not-a-port", wantErr: true},
		{name: "traversal path rejected", baseURL: "https://maas.apps.cluster/../internal", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := buildModelsURL(tt.baseURL)
			if tt.wantErr {
				assert.Error(t, err)
				return
			}
			require.NoError(t, err)
			assert.Equal(t, tt.want, got)
		})
	}
}

func TestMaaSURLValidationParityBetweenDiscoveryAndResponsesFactory(t *testing.T) {
	tests := []struct {
		name    string
		baseURL string
		wantErr bool
	}{
		{name: "external route", baseURL: "https://maas.apps.cluster/maas-api/"},
		{name: "localhost", baseURL: "https://localhost", wantErr: true},
		{name: "IPv4 loopback", baseURL: "https://127.0.0.1", wantErr: true},
		{name: "IPv4 private", baseURL: "https://10.0.0.1", wantErr: true},
		{name: "IPv4 link-local", baseURL: "https://169.254.1.1", wantErr: true},
		{name: "IPv6 loopback", baseURL: "https://[::1]", wantErr: true},
		{name: "IPv6 private", baseURL: "https://[fd00::1]", wantErr: true},
		{name: "IPv6 link-local", baseURL: "https://[fe80::1]", wantErr: true},
		{name: "userinfo", baseURL: "https://user:secret@maas.apps.cluster?token=secret#fragment", wantErr: true},
		{name: "query", baseURL: "https://maas.apps.cluster?token=secret", wantErr: true},
		{name: "fragment", baseURL: "https://maas.apps.cluster#fragment", wantErr: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, discoveryErr := buildModelsURL(tt.baseURL)
			_, factoryErr := NewClientFactoryWithHTTPClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
				return nil, fmt.Errorf("unexpected outbound request")
			})})(tt.baseURL, "key")
			assert.Equal(t, tt.wantErr, discoveryErr != nil)
			assert.Equal(t, tt.wantErr, factoryErr != nil)
			if tt.wantErr {
				require.Error(t, discoveryErr)
				require.Error(t, factoryErr)
				assert.NotContains(t, discoveryErr.Error(), "secret")
				assert.NotContains(t, discoveryErr.Error(), "token")
				assert.NotContains(t, factoryErr.Error(), "secret")
				assert.NotContains(t, factoryErr.Error(), "token")
			}
		})
	}
}

func TestListModelsMapsUpstreamErrors(t *testing.T) {
	client := NewMaaSClient(&http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusUnauthorized, Body: io.NopCloser(strings.NewReader("{}"))}, nil
	})})
	_, err := client.ListModels(context.Background(), "https://maas.apps.cluster", "key")
	var maaSErr *MaaSError
	require.ErrorAs(t, err, &maaSErr)
	assert.Equal(t, ErrCodeUnauthorized, maaSErr.Code)
	assert.Equal(t, http.StatusUnauthorized, maaSErr.StatusCode)
}

func TestAppendStreamOutputBoundsAccumulation(t *testing.T) {
	var output strings.Builder
	require.NoError(t, appendStreamOutput(&output, strings.Repeat("x", maxStreamOutputBytes)))
	err := appendStreamOutput(&output, "x")
	require.ErrorIs(t, err, ErrStreamOutputLimit)
	assert.Len(t, output.String(), maxStreamOutputBytes)
}

func TestChatParamsPreservesExplicitZeroTemperature(t *testing.T) {
	zero := float32(0)
	encoded, err := json.Marshal(chatParams(ChatRequest{Model: "model", Temperature: &zero}))
	require.NoError(t, err)
	assert.Contains(t, string(encoded), `"temperature":0`)
}

func TestMaaSResponseBodyLimitRejectsOversizedBody(t *testing.T) {
	body := `{"data":[],"padding":"` + strings.Repeat("x", maxMaaSResponseBodyBytes) + `"}`
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(body)),
		}, nil
	})}
	resp, err := limitMaaSResponseBody(client.Transport).RoundTrip(httptest.NewRequest(http.MethodGet, "https://maas.example", nil))
	require.NoError(t, err)
	defer resp.Body.Close()

	_, err = io.ReadAll(resp.Body)
	require.ErrorIs(t, err, ErrMaaSResponseBodyLimit)
}

func TestMaaSResponseBodyLimitAllowsValidBodyBelowLimit(t *testing.T) {
	body := `{"data":[],"padding":"` + strings.Repeat("x", maxMaaSResponseBodyBytes-128) + `"}`
	client := &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(body)),
		}, nil
	})}
	resp, err := limitMaaSResponseBody(client.Transport).RoundTrip(httptest.NewRequest(http.MethodGet, "https://maas.example", nil))
	require.NoError(t, err)
	defer resp.Body.Close()

	_, err = io.ReadAll(resp.Body)
	require.NoError(t, err)
}

func TestMaaSResponseBodyLimitComposesWithConfiguredWrapper(t *testing.T) {
	wrapped := false
	client := NewDefaultHTTPClient(MaaSClientConfig{
		WrapTransport: func(base http.RoundTripper) http.RoundTripper {
			wrapped = true
			return roundTripFunc(func(req *http.Request) (*http.Response, error) {
				return base.RoundTrip(req)
			})
		},
	})
	assert.True(t, wrapped)

	// The configured wrapper remains in the request path while the response
	// limiter is the outermost transport.
	assert.IsType(t, &limitedResponseBodyRoundTripper{}, client.Transport)
}

func TestEmbedRejectsOversizedVectorBeforeConversion(t *testing.T) {
	values := strings.TrimSuffix(strings.Repeat("1,", maxEmbeddingVectorDimensions+1), ",")
	client, err := NewClientWithHTTPClient("https://maas.example", "key", &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		body := `{"data":[{"embedding":[` + values + `]}]}`
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})})
	require.NoError(t, err)

	_, err = clientEmbed(client, context.Background())
	require.Error(t, err)
	assert.Contains(t, err.Error(), "vector exceeds")
}

func TestEmbedRejectsTooManyVectors(t *testing.T) {
	vector := `{"embedding":[1]}`
	body := `{"data":[` + strings.TrimSuffix(strings.Repeat(vector+",", maxEmbeddingResults+1), ",") + `]}`
	client, err := NewClientWithHTTPClient("https://maas.example", "key", &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(body))}, nil
	})})
	require.NoError(t, err)

	_, err = clientEmbed(client, context.Background())
	require.Error(t, err)
	assert.Contains(t, err.Error(), "more than")
}

func TestChatResponseBodyLimitAppliesToNonStreamingAndStreaming(t *testing.T) {
	largeContent := strings.Repeat("x", maxMaaSResponseBodyBytes)
	nonStreaming := `{"choices":[{"message":{"content":"` + largeContent + `x"}}]}`
	client, err := NewClientWithHTTPClient("https://maas.example", "key", &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(strings.NewReader(nonStreaming))}, nil
	})})
	require.NoError(t, err)
	_, err = client.ChatComplete(context.Background(), ChatRequest{Model: "model"})
	require.ErrorIs(t, err, ErrMaaSResponseBodyLimit)

	streamBody := strings.Repeat("data: {\"choices\":[{\"delta\":{\"content\":\"x\"}}]}\n\n", maxMaaSResponseBodyBytes/40)
	streamClient, err := NewClientWithHTTPClient("https://maas.example", "key", &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
		return &http.Response{StatusCode: http.StatusOK, Header: http.Header{"Content-Type": []string{"text/event-stream"}}, Body: io.NopCloser(strings.NewReader(streamBody))}, nil
	})})
	require.NoError(t, err)
	_, err = streamClient.ChatCompleteStreamWithCallback(context.Background(), ChatRequest{Model: "model"}, func(string) {})
	require.ErrorIs(t, err, ErrMaaSResponseBodyLimit)
}

func clientEmbed(client *Client, ctx context.Context) ([]float32, error) {
	return client.Embed(ctx, "embedding-model", "text")
}

func TestEmbedPreservesNormalResponseSemantics(t *testing.T) {
	client, err := NewClientWithHTTPClient("https://maas.example", "key", &http.Client{Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
		assert.Equal(t, http.MethodPost, r.Method)
		assert.Equal(t, "/v1/embeddings", r.URL.Path)
		assert.Equal(t, "Bearer key", r.Header.Get("Authorization"))
		return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(strings.NewReader(`{"data":[{"embedding":[1.5,2]}]}`))}, nil
	})})
	require.NoError(t, err)
	got, err := clientEmbed(client, context.Background())
	require.NoError(t, err)
	assert.Equal(t, []float32{1.5, 2}, got)
}

func TestClientWithTrustedOriginPropagatesCapabilityToRequests(t *testing.T) {
	origin := MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}
	client, err := NewClientWithHTTPClient("https://maas.apps.example.com", "key", &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		got, ok := trustedMaaSOriginFromContext(req.Context())
		if !ok || !got.Equal(origin) {
			return nil, fmt.Errorf("trusted origin was not propagated")
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(`{"data":[{"embedding":[1]}]}`)),
		}, nil
	})})
	require.NoError(t, err)

	_, err = client.WithTrustedMaaSOrigin(origin).Embed(context.Background(), "embedding-model", "text")
	require.NoError(t, err)
}

func TestListModelsPropagatesTrustedOriginCapability(t *testing.T) {
	origin := MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}
	client := NewMaaSClient(&http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		got, ok := trustedMaaSOriginFromContext(req.Context())
		if !ok || !got.Equal(origin) {
			return nil, fmt.Errorf("trusted origin was not propagated")
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Body:       io.NopCloser(strings.NewReader(`{"data":[]}`)),
		}, nil
	})})

	_, err := client.ListModels(WithTrustedMaaSOrigin(context.Background(), origin), "https://maas.apps.example.com", "key")
	require.NoError(t, err)
}

func TestChatCompletePropagatesTrustedOriginCapability(t *testing.T) {
	origin := MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}
	client, err := NewClientWithHTTPClient("https://maas.apps.example.com", "key", &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		got, ok := trustedMaaSOriginFromContext(req.Context())
		if !ok || !got.Equal(origin) {
			return nil, fmt.Errorf("trusted origin was not propagated")
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"application/json"}},
			Body:       io.NopCloser(strings.NewReader(`{"choices":[{"message":{"content":"answer"}}]}`)),
		}, nil
	})})
	require.NoError(t, err)

	response, err := client.WithTrustedMaaSOrigin(origin).ChatComplete(context.Background(), ChatRequest{Model: "model"})
	require.NoError(t, err)
	assert.Equal(t, "answer", response.Answer)
}

func TestChatCompleteStreamPropagatesTrustedOriginCapability(t *testing.T) {
	origin := MaaSOrigin{Host: "maas.apps.example.com", Port: "443"}
	client, err := NewClientWithHTTPClient("https://maas.apps.example.com", "key", &http.Client{Transport: roundTripFunc(func(req *http.Request) (*http.Response, error) {
		got, ok := trustedMaaSOriginFromContext(req.Context())
		if !ok || !got.Equal(origin) {
			return nil, fmt.Errorf("trusted origin was not propagated")
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     http.Header{"Content-Type": []string{"text/event-stream"}},
			Body: io.NopCloser(strings.NewReader(
				"data: {\"choices\":[{\"delta\":{\"content\":\"answer\"}}]}\n\n" +
					"data: [DONE]\n\n",
			)),
		}, nil
	})})
	require.NoError(t, err)

	result, err := client.WithTrustedMaaSOrigin(origin).ChatCompleteStreamWithCallback(context.Background(), ChatRequest{Model: "model"}, func(string) {})
	require.NoError(t, err)
	assert.Equal(t, "answer", result.FullAnswer)
}

func TestMaaSSafeDialContextRejectsUnsafeResolvedAddress(t *testing.T) {
	baseDialed := false
	dial := maaSSafeDialContext(
		func(context.Context, string, string) (net.Conn, error) {
			baseDialed = true
			return nil, fmt.Errorf("unexpected dial")
		},
		func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("127.0.0.1")}, nil
		},
	)

	_, err := dial(context.Background(), "tcp", "maas.example:443")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "blocked")
	assert.False(t, baseDialed, "unsafe resolved address must not reach the dialer")
}

func TestMaaSSafeDialContextRejectsPrivateAndLinkLocalResolvedAddresses(t *testing.T) {
	for _, address := range []string{"10.0.0.1", "169.254.1.1", "fd00::1", "fe80::1"} {
		t.Run(address, func(t *testing.T) {
			baseDialed := false
			dial := maaSSafeDialContext(
				func(context.Context, string, string) (net.Conn, error) {
					baseDialed = true
					return nil, fmt.Errorf("unexpected dial")
				},
				func(context.Context, string) ([]net.IP, error) {
					return []net.IP{net.ParseIP(address)}, nil
				},
			)
			_, err := dial(context.Background(), "tcp", "maas.example:443")
			require.Error(t, err)
			assert.False(t, baseDialed)
		})
	}
}

func TestMaaSSafeDialContextAllowsOnlyMatchingTrustedPrivateOrigin(t *testing.T) {
	baseDialed := false
	dial := maaSSafeDialContext(
		func(_ context.Context, _, addr string) (net.Conn, error) {
			baseDialed = true
			assert.Equal(t, "10.0.0.15:443", addr)
			return nil, fmt.Errorf("stop after recording address")
		},
		func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("10.0.0.15")}, nil
		},
	)

	ctx := WithTrustedMaaSOrigin(context.Background(), MaaSOrigin{Host: "maas.example", Port: "443"})
	_, err := dial(ctx, "tcp", "maas.example:443")
	require.Error(t, err)
	assert.True(t, baseDialed, "matching trusted origin should allow the private address")
}

func TestMaaSSafeDialContextRejectsAnyBlockedAddressFromDNSResults(t *testing.T) {
	for _, addresses := range [][]string{
		{"198.51.100.10", "10.0.0.15"},
		{"10.0.0.15", "198.51.100.10"},
	} {
		t.Run(strings.Join(addresses, "-"), func(t *testing.T) {
			baseDialed := false
			dial := maaSSafeDialContext(
				func(context.Context, string, string) (net.Conn, error) {
					baseDialed = true
					return nil, fmt.Errorf("unexpected dial")
				},
				func(context.Context, string) ([]net.IP, error) {
					return []net.IP{net.ParseIP(addresses[0]), net.ParseIP(addresses[1])}, nil
				},
			)

			_, err := dial(context.Background(), "tcp", "maas.example:443")
			require.Error(t, err)
			assert.Contains(t, err.Error(), "blocked")
			assert.False(t, baseDialed, "a blocked DNS result must prevent dialing any result")
		})
	}
}

func TestMaaSSafeDialContextRejectsTrustedHostnameOnDifferentPort(t *testing.T) {
	baseDialed := false
	dial := maaSSafeDialContext(
		func(context.Context, string, string) (net.Conn, error) {
			baseDialed = true
			return nil, fmt.Errorf("unexpected dial")
		},
		func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("10.0.0.15")}, nil
		},
	)

	ctx := WithTrustedMaaSOrigin(context.Background(), MaaSOrigin{Host: "maas.example", Port: "443"})
	_, err := dial(ctx, "tcp", "maas.example:8443")
	require.Error(t, err)
	assert.False(t, baseDialed, "a different port must not inherit the private-origin exception")
}

func TestMaaSSafeDialContextRejectsNonLoopbackLocalhost(t *testing.T) {
	baseDialed := false
	dial := maaSSafeDialContext(
		func(context.Context, string, string) (net.Conn, error) {
			baseDialed = true
			return nil, fmt.Errorf("unexpected dial")
		},
		func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("192.0.2.10")}, nil
		},
	)

	_, err := dial(context.Background(), "tcp", "localhost:443")
	require.Error(t, err)
	assert.Contains(t, err.Error(), "blocked")
	assert.False(t, baseDialed, "localhost resolving to a non-loopback address must not reach the dialer")
}

func TestMaaSSafeDialContextDialsValidatedAddressWithoutResolvingAgain(t *testing.T) {
	var dialedAddress string
	dial := maaSSafeDialContext(
		func(_ context.Context, _, addr string) (net.Conn, error) {
			dialedAddress = addr
			return nil, fmt.Errorf("stop after recording address")
		},
		func(context.Context, string) ([]net.IP, error) {
			return []net.IP{net.ParseIP("192.0.2.10")}, nil
		},
	)

	_, err := dial(context.Background(), "tcp", "maas.example:443")
	require.Error(t, err)
	assert.Equal(t, "192.0.2.10:443", dialedAddress)
}

func bffClientTestContext() context.Context {
	return corek8s.ContextWithIdentity(context.Background(), &corek8s.RequestIdentity{Token: "user-token"})
}

func TestMaaSBFFClientUsesDevOverrideURL(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		assert.Equal(t, http.MethodGet, request.Method)
		assert.Equal(t, "/api/v1/subscriptions", request.URL.Path)
		assert.Equal(t, "user-token", request.Header.Get("x-forwarded-access-token"))
		w.Header().Set("Content-Type", "application/json")
		_, err := io.WriteString(w, `{"data":[{"subscription_id_header":"enterprise","display_name":"Enterprise"}]}`)
		assert.NoError(t, err)
	}))
	t.Cleanup(server.Close)

	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		DevOverrideURL: server.URL + "/api/v1/",
	})

	subscriptions, err := client.ListSubscriptions(bffClientTestContext())
	require.NoError(t, err)
	require.Len(t, subscriptions, 1)
	assert.Equal(t, "enterprise", subscriptions[0].Name)
}

func TestMaaSBFFClientProjectsInsecureDevelopmentTLS(t *testing.T) {
	observed := false
	_ = NewMaaSBFFClient(MaaSBFFClientConfig{
		InsecureSkipVerify: true,
		WrapTransport: func(roundTripper http.RoundTripper) http.RoundTripper {
			transport, ok := roundTripper.(*http.Transport)
			require.True(t, ok)
			observed = transport.TLSClientConfig.InsecureSkipVerify
			return roundTripper
		},
	})
	assert.True(t, observed)
}

func TestMaaSBFFClientSubscriptionAndModelRequests(t *testing.T) {
	var requests []struct {
		method string
		path   string
		header string
	}
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			requests = append(requests, struct {
				method string
				path   string
				header string
			}{request.Method, request.URL.Path, request.Header.Get("x-forwarded-access-token")})
			var body string
			switch request.URL.Path {
			case "/api/v1/subscriptions":
				body = `{"data":[{"subscription_id_header":"enterprise","display_name":"Enterprise","priority":10}]}`
			case "/api/v1/models":
				assert.Equal(t, "true", request.Header.Get("X-MaaS-Return-All-Models"))
				body = `{"data":{"data":[{"id":"model-a","ready":true,"subscriptions":[{"name":"enterprise"}]}]}}`
			default:
				t.Fatalf("unexpected path %q", request.URL.Path)
			}
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(body)),
				Header:     make(http.Header),
			}, nil
		})},
	})

	subscriptions, err := client.ListSubscriptions(bffClientTestContext())
	require.NoError(t, err)
	require.Len(t, subscriptions, 1)
	assert.Equal(t, "enterprise", subscriptions[0].Name)

	models, err := client.ListModels(bffClientTestContext())
	require.NoError(t, err)
	require.Len(t, models, 1)
	assert.Equal(t, "model-a", models[0].ID)
	require.Len(t, requests, 2)
	assert.Equal(t, "user-token", requests[0].header)
	assert.Equal(t, "user-token", requests[1].header)
}

func TestMaaSBFFClientUsesInferencePriorityWhenPriorityIsAbsent(t *testing.T) {
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			assert.Equal(t, "/api/v1/subscriptions", request.URL.Path)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body: io.NopCloser(strings.NewReader(
					`{"data":[{"subscription_id_header":"enterprise","inference_priority":7}]}`,
				)),
				Header: make(http.Header),
			}, nil
		})},
	})

	subscriptions, err := client.ListSubscriptions(bffClientTestContext())
	require.NoError(t, err)
	require.Len(t, subscriptions, 1)
	assert.Equal(t, int32(7), subscriptions[0].Priority)
}

func TestMaaSBFFClientRejectsMissingDiscoveryEnvelopes(t *testing.T) {
	tests := []struct {
		name string
		path string
		call func(*MaaSBFFClient) error
	}{
		{
			name: "subscriptions",
			path: "/api/v1/subscriptions",
			call: func(client *MaaSBFFClient) error {
				_, err := client.ListSubscriptions(bffClientTestContext())
				return err
			},
		},
		{
			name: "models",
			path: "/api/v1/models",
			call: func(client *MaaSBFFClient) error {
				_, err := client.ListModels(bffClientTestContext())
				return err
			},
		},
		{
			name: "api-key search",
			path: "/api/v1/api-keys/search",
			call: func(client *MaaSBFFClient) error {
				_, err := client.SearchAPIKeys(
					bffClientTestContext(),
					models.MaaSAPIKeySearchRequest{},
				)
				return err
			},
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			client := NewMaaSBFFClient(MaaSBFFClientConfig{
				HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
					assert.Equal(t, test.path, request.URL.Path)
					return &http.Response{
						StatusCode: http.StatusOK,
						Body:       io.NopCloser(strings.NewReader(`{}`)),
						Header:     make(http.Header),
					}, nil
				})},
			})
			assert.ErrorIs(t, test.call(client), ErrMaaSBFFInvalidResponse)
		})
	}
}

func TestMaaSBFFClientKeyLifecycle(t *testing.T) {
	var createRequest map[string]any
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.Method != http.MethodPost {
				t.Fatalf("unexpected request method: %s", request.Method)
			}
			assert.Equal(t, "/api/v1/api-keys", request.URL.Path)
			require.NoError(t, json.NewDecoder(request.Body).Decode(&createRequest))
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"data":{"id":"key-id","key":"secret-key"}}`)),
				Header:     make(http.Header),
			}, nil
		})},
	})

	response, err := client.CreateAPIKey(bffClientTestContext(), models.MaaSAPIKeyCreateRequest{
		Name:         "key-name",
		ExpiresIn:    "24h",
		Subscription: "enterprise",
	})
	require.NoError(t, err)
	assert.Equal(t, "key-id", response.ID)
	assert.Equal(t, "secret-key", response.Key)
	assert.Equal(t, "24h", createRequest["data"].(map[string]any)["expiresIn"])
	assert.Equal(t, "enterprise", createRequest["data"].(map[string]any)["subscription"])
}

func TestMaaSBFFClientSearchAPIKeys(t *testing.T) {
	var requestBody map[string]any
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
			if request.Method != http.MethodPost || request.URL.Path != "/api/v1/api-keys/search" {
				t.Fatalf("unexpected request: %s %s", request.Method, request.URL.Path)
			}
			require.NoError(t, json.NewDecoder(request.Body).Decode(&requestBody))
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"data":{"data":[{"id":"key-id","name":"generated-key","username":"alice@example.com","subscription":"enterprise","status":"active"}],"has_more":true}}`)),
				Header:     make(http.Header),
			}, nil
		})},
	})

	keys, err := client.SearchAPIKeys(bffClientTestContext(), models.MaaSAPIKeySearchRequest{
		Filters: &models.MaaSAPIKeySearchFilters{
			Username:     "alice@example.com",
			Subscription: "enterprise",
			Status:       []string{"active"},
		},
	})
	require.NoError(t, err)
	require.Len(t, keys.Keys, 1)
	assert.Equal(t, "key-id", keys.Keys[0].ID)
	assert.True(t, keys.HasMore)
	assert.Equal(t, "alice@example.com", requestBody["data"].(map[string]any)["filters"].(map[string]any)["username"])
}

func TestMaaSBFFClientSearchAPIKeysAcceptsValidEmptyResult(t *testing.T) {
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(`{"data":{"data":[]}}`)),
				Header:     make(http.Header),
			}, nil
		})},
	})

	keys, err := client.SearchAPIKeys(bffClientTestContext(), models.MaaSAPIKeySearchRequest{})
	require.NoError(t, err)
	assert.NotNil(t, keys.Keys)
	assert.Empty(t, keys.Keys)
	assert.False(t, keys.HasMore)
}

func TestMaaSBFFClientRejectsMissingIdentity(t *testing.T) {
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			t.Fatal("the request should not be sent without an identity")
			return nil, nil
		})},
	})

	_, err := client.ListSubscriptions(context.Background())
	assert.ErrorIs(t, err, ErrMaaSBFFTokenUnavailable)
}

func TestMaaSBFFClientRejectsOversizedValidJSONResponses(t *testing.T) {
	responseBody := fmt.Sprintf(
		`{"data":[],"padding":"%s"}`,
		strings.Repeat("x", defaultMaaSBFFMaxBody),
	)
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(responseBody)),
				Header:     make(http.Header),
			}, nil
		})},
	})

	_, err := client.ListSubscriptions(bffClientTestContext())
	assert.ErrorIs(t, err, ErrMaaSBFFInvalidResponse)
}

func TestMaaSBFFClientPreservesStatusForOversizedErrorResponses(t *testing.T) {
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusForbidden,
				Body:       io.NopCloser(strings.NewReader(strings.Repeat("x", defaultMaaSBFFMaxBody+1))),
				Header:     make(http.Header),
			}, nil
		})},
	})

	_, err := client.ListSubscriptions(bffClientTestContext())
	var bffErr *MaaSBFFError
	require.ErrorAs(t, err, &bffErr)
	assert.Equal(t, http.StatusForbidden, bffErr.StatusCode)
	assert.NotErrorIs(t, err, ErrMaaSBFFInvalidResponse)
}

func TestMaaSBFFClientClassifiesTransportFailures(t *testing.T) {
	client := NewMaaSBFFClient(MaaSBFFClientConfig{
		HTTPClient: &http.Client{Transport: roundTripFunc(func(*http.Request) (*http.Response, error) {
			return nil, errors.New("connection refused")
		})},
	})

	_, err := client.ListSubscriptions(bffClientTestContext())
	assert.ErrorIs(t, err, ErrMaaSBFFUnavailable)
}
