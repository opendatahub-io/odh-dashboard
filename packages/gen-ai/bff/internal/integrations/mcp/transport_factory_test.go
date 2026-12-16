package mcp

import (
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/opendatahub-io/gen-ai/internal/integrations"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func mustParseURL(t *testing.T, raw string) *url.URL {
	t.Helper()
	u, err := url.Parse(raw)
	require.NoError(t, err)
	return u
}

func TestCheckMCPRedirect(t *testing.T) {
	tests := []struct {
		name       string
		from       string
		fromMethod string
		to         string
		toMethod   string
		wantErr    string
	}{
		{
			name:       "same origin and method is followed",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://mcp.example.com/v2/mcp",
			toMethod:   http.MethodPost,
		},
		{
			name:       "host name comparison ignores case",
			from:       "https://MCP.example.com/mcp",
			fromMethod: http.MethodGet,
			to:         "https://mcp.example.com/mcp/",
			toMethod:   http.MethodGet,
		},
		{
			name:       "http to https upgrade on default ports is followed",
			from:       "http://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://mcp.example.com/mcp",
			toMethod:   http.MethodPost,
		},
		{
			name:       "cross-host redirect is rejected",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://other.example.com/mcp",
			toMethod:   http.MethodPost,
			wantErr:    "configure the final MCP server URL",
		},
		{
			name:       "port change is rejected",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://mcp.example.com:8443/mcp",
			toMethod:   http.MethodPost,
			wantErr:    "outside the origin",
		},
		{
			name:       "https to http downgrade is rejected",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "http://mcp.example.com/mcp",
			toMethod:   http.MethodPost,
			wantErr:    "outside the origin",
		},
		{
			name:       "method change is rejected",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://mcp.example.com/mcp",
			toMethod:   http.MethodGet,
			wantErr:    "changes the method from POST to GET",
		},
		{
			name:       "added userinfo is rejected",
			from:       "https://mcp.example.com/mcp",
			fromMethod: http.MethodPost,
			to:         "https://user:pass@mcp.example.com/mcp",
			toMethod:   http.MethodPost,
			wantErr:    "userinfo",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			via := []*http.Request{{Method: tt.fromMethod, URL: mustParseURL(t, tt.from)}}
			req := &http.Request{Method: tt.toMethod, URL: mustParseURL(t, tt.to)}

			err := checkMCPRedirect(req, via)
			if tt.wantErr == "" {
				assert.NoError(t, err)
				return
			}
			require.Error(t, err)
			assert.Contains(t, err.Error(), tt.wantErr)
		})
	}
}

func TestCheckMCPRedirectStopsAfterLimit(t *testing.T) {
	u := mustParseURL(t, "https://mcp.example.com/mcp")
	via := make([]*http.Request, maxMCPRedirects)
	for i := range via {
		via[i] = &http.Request{Method: http.MethodGet, URL: u}
	}

	err := checkMCPRedirect(&http.Request{Method: http.MethodGet, URL: u}, via)
	require.Error(t, err)
	assert.Contains(t, err.Error(), "stopped after 10 redirects")
}

func TestMCPHTTPClientDoesNotFollowCrossOriginRedirectWithToken(t *testing.T) {
	var otherOriginHits atomic.Int32
	otherOrigin := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		otherOriginHits.Add(1)
		w.WriteHeader(http.StatusOK)
	}))
	defer otherOrigin.Close()

	configured := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, otherOrigin.URL+"/mcp", http.StatusTemporaryRedirect)
	}))
	defer configured.Close()

	factory := NewMCPTransportFactory(nil)
	client := factory.createMCPHTTPClient(DefaultTransportOptions(), &integrations.RequestIdentity{MCPToken: "secret-token"})

	resp, err := client.Post(configured.URL+"/mcp", "application/json", strings.NewReader(`{"jsonrpc":"2.0"}`))
	if resp != nil {
		resp.Body.Close()
	}
	require.Error(t, err)
	assert.Contains(t, err.Error(), "configure the final MCP server URL")
	assert.Zero(t, otherOriginHits.Load(), "the token and body must not reach another origin")
}

func TestMCPHTTPClientFollowsSameOriginRedirect(t *testing.T) {
	var finalAuth, finalBody string
	mux := http.NewServeMux()
	mux.HandleFunc("/old", func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, "/mcp", http.StatusTemporaryRedirect)
	})
	mux.HandleFunc("/mcp", func(w http.ResponseWriter, r *http.Request) {
		finalAuth = r.Header.Get("Authorization")
		body, _ := io.ReadAll(r.Body)
		finalBody = string(body)
		w.WriteHeader(http.StatusOK)
	})
	server := httptest.NewServer(mux)
	defer server.Close()

	factory := NewMCPTransportFactory(nil)
	client := factory.createMCPHTTPClient(DefaultTransportOptions(), &integrations.RequestIdentity{MCPToken: "secret-token"})

	resp, err := client.Post(server.URL+"/old", "application/json", strings.NewReader(`{"jsonrpc":"2.0"}`))
	require.NoError(t, err)
	defer resp.Body.Close()
	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "Bearer secret-token", finalAuth)
	assert.Equal(t, `{"jsonrpc":"2.0"}`, finalBody)
}
