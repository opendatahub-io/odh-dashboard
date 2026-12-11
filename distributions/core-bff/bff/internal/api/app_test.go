package api

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/config"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/constants"
	"github.com/opendatahub-io/odh-dashboard/distributions/core-bff/bff/internal/proxy"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func newTestServer(t *testing.T) *httptest.Server {
	t.Helper()

	tmpDir := t.TempDir()
	indexHTML := filepath.Join(tmpDir, "index.html")
	err := os.WriteFile(indexHTML, []byte("<html><body>test</body></html>"), 0600)
	require.NoError(t, err)

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
	})

	return httptest.NewServer(app.Routes())
}

func TestRoutes_HealthcheckEndpoint(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + HealthCheckPath)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)
	assert.Equal(t, "available", body["status"])
}

func TestRoutes_ApiHealthcheckEndpoint(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + APIHealthCheckPath)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestRoutes_BareApiReturns404(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + APIPathPrefix)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)

	assert.Equal(t, "NOT_FOUND", body["code"])
	assert.Equal(t, body["message"], body["error"])
}

func TestRoutes_PrefixedBareApiReturns404(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + PathPrefix + APIPathPrefix)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)

	assert.Equal(t, "NOT_FOUND", body["code"])
	assert.Equal(t, body["message"], body["error"])
}

func TestRoutes_BarePathPrefixReturns404(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + PathPrefix)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)

	errObj, ok := body["error"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "NOT_FOUND", errObj["code"])
}

func TestRoutes_UnknownApiRouteReturns404(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + APIPathPrefix + APIVersion + "/doesnotexist")
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusNotFound, resp.StatusCode)

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)

	errObj, ok := body["error"].(map[string]any)
	require.True(t, ok)
	assert.Equal(t, "NOT_FOUND", errObj["code"])
}

func TestRoutes_SPAFallback(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	for _, requestPath := range []string{"/", "/client-side-route"} {
		t.Run(requestPath, func(t *testing.T) {
			resp, err := http.Get(ts.URL + requestPath)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assertBrowserSecurityHeaders(t, resp.Header)
			assertNoStoreCache(t, resp.Header)

			body, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
			require.NoError(t, err)
			assert.Contains(t, string(body), "<html>")
		})
	}
}

func TestRoutes_SecurityHeadersOnRepresentativeRoutes(t *testing.T) {
	t.Setenv(constants.CSPModeEnvVar, "enforce")
	ts := newTestServer(t)
	defer ts.Close()

	tests := []struct {
		name        string
		path        string
		wantNoStore bool
		wantCSP     bool
	}{
		{"SPA HTML", "/", true, true},                         // document cache set by static handler
		{"public healthcheck", HealthCheckPath, false, false}, // not under /api, JSON body
		{"authenticated API health", APIHealthCheckPath, true, false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := http.Get(ts.URL + tt.path)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assertBrowserSecurityHeaders(t, resp.Header)
			if tt.wantCSP {
				assertContentSecurityPolicy(t, resp.Header)
			} else {
				assertNoContentSecurityPolicy(t, resp.Header)
			}
			if tt.wantNoStore {
				assertNoStoreCache(t, resp.Header)
			} else {
				assertNotNoStoreCache(t, resp.Header)
			}
		})
	}
}

func TestRoutes_NestedIndexHTMLIsCacheable(t *testing.T) {
	tmpDir := t.TempDir()
	nestedDir := filepath.Join(tmpDir, "generated")
	require.NoError(t, os.Mkdir(nestedDir, 0750))
	require.NoError(t, os.WriteFile(filepath.Join(nestedDir, constants.IndexHTMLFileName), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
	})
	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/generated/" + constants.IndexHTMLFileName)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
	// Nested index.html is a real static file, not the SPA entry — keep static no-cache
	// and do not attach the SPA document's CSP to it.
	assert.Equal(t, constants.CacheControlNo, resp.Header.Get(constants.HeaderCacheControl))
	assertNoContentSecurityPolicy(t, resp.Header)
}

func TestRoutes_StaticFileCachePolicies(t *testing.T) {
	tmpDir := t.TempDir()
	hashedAsset := "app.db5954bb8ab62ecf.js"
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, constants.IndexHTMLFileName), []byte("<html></html>"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, hashedAsset), []byte("console.log(1);"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "vendor.js"), []byte("console.log(2);"), 0600))
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "logo.png"), []byte("png"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
	})
	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	tests := []struct {
		name   string
		path   string
		wantCC string
	}{
		{"hashed asset immutable", "/" + hashedAsset, constants.CacheControlImmutable},
		{"unhashed script no-cache", "/vendor.js", constants.CacheControlNo},
		{"image short cache", "/logo.png", constants.CacheControlShort},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := http.Get(ts.URL + tt.path)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assertBrowserSecurityHeaders(t, resp.Header)
			assert.Equal(t, tt.wantCC, resp.Header.Get(constants.HeaderCacheControl))
		})
	}
}

func TestRoutes_MethodNotAllowed(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Post(ts.URL+APIHealthCheckPath, "application/json", nil)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusMethodNotAllowed, resp.StatusCode)
}

func TestRoutes_PrefixedApiHealthcheck(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + PathPrefix + APIHealthCheckPath)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
}

func TestRoutes_OpenAPIJSON(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + OpenAPIJSONPath)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "application/json", resp.Header.Get("Content-Type"))

	var body map[string]any
	err = json.NewDecoder(resp.Body).Decode(&body)
	require.NoError(t, err)
	assert.Equal(t, "3.0.3", body["openapi"])
}

func TestRoutes_OpenAPIYAML(t *testing.T) {
	ts := newTestServer(t)
	defer ts.Close()

	resp, err := http.Get(ts.URL + OpenAPIYAMLPath)
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.Equal(t, http.StatusOK, resp.StatusCode)
	assert.Equal(t, "text/yaml", resp.Header.Get("Content-Type"))

	body, err := io.ReadAll(resp.Body)
	require.NoError(t, err)
	assert.Contains(t, string(body), "openapi:")
}

func TestRoutes_K8sProxyPaths(t *testing.T) {
	backend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Got-Path", r.URL.Path)
		w.Header().Set("X-Got-Auth", r.Header.Get("Authorization"))
		w.WriteHeader(http.StatusOK)
		_, _ = w.Write([]byte(`{"kind":"PodList"}`))
	}))
	defer backend.Close()

	k8sProxyHandler, err := proxy.NewK8sProxyHandler(proxy.K8sProxyConfig{
		K8sHost:   backend.URL,
		AllowHTTP: true,
		Logger:    testLogger(),
	})
	require.NoError(t, err)

	tmpDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
		a.k8sProxy = k8sProxyHandler
	})

	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	tests := []struct {
		name     string
		path     string
		wantPath string
	}{
		{"bare path", "/api/k8s/api/v1/pods", "/api/v1/pods"},
		{"prefixed path", "/core-bff/api/k8s/api/v1/pods", "/api/v1/pods"},
		{"bare namespaced", "/api/k8s/apis/apps/v1/namespaces/test/deployments", "/apis/apps/v1/namespaces/test/deployments"},
		{"prefixed namespaced", "/core-bff/api/k8s/apis/apps/v1/namespaces/test/deployments", "/apis/apps/v1/namespaces/test/deployments"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := http.Get(ts.URL + tt.path)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, http.StatusOK, resp.StatusCode)
			assert.Equal(t, tt.wantPath, resp.Header.Get("X-Got-Path"))
			assert.NotEmpty(t, resp.Header.Get("X-Got-Auth"), "auth header should be set by middleware")
		})
	}
}

func TestRoutes_WsProxyPaths(t *testing.T) {
	wsBackend := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		upgrader := websocket.Upgrader{CheckOrigin: func(r *http.Request) bool { return true }}
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			return
		}
		defer conn.Close()
		for {
			mt, msg, err := conn.ReadMessage()
			if err != nil {
				return
			}
			_ = conn.WriteMessage(mt, append([]byte("echo:"), msg...))
		}
	}))
	defer wsBackend.Close()

	tracker := proxy.NewConnectionTracker(testLogger())
	defer tracker.Stop()

	wsHandler, err := proxy.NewWsProxyHandler(proxy.WsProxyConfig{
		K8sHost:        wsBackend.URL,
		AllowHTTP:      true,
		AllowedOrigins: []string{"*"},
		Tracker:        tracker,
		Logger:         testLogger(),
	})
	require.NoError(t, err)

	tmpDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
		a.wsProxy = wsHandler
		a.wsTracker = tracker
	})

	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	paths := []struct {
		name string
		path string
	}{
		{"bare path", "/wss/k8s/api/v1/pods"},
		{"prefixed path", "/core-bff/wss/k8s/api/v1/pods"},
	}

	for _, tt := range paths {
		t.Run(tt.name, func(t *testing.T) {
			wsURL := "ws" + strings.TrimPrefix(ts.URL, "http") + tt.path
			conn, resp, err := websocket.DefaultDialer.Dial(wsURL, nil)
			require.NoError(t, err, "WebSocket dial should succeed for %s", tt.path)
			defer conn.Close()

			assert.Equal(t, http.StatusSwitchingProtocols, resp.StatusCode)

			testMsg := "hello"
			require.NoError(t, conn.WriteMessage(websocket.TextMessage, []byte(testMsg)))

			_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
			_, msg, err := conn.ReadMessage()
			require.NoError(t, err)
			assert.Equal(t, "echo:"+testMsg, string(msg))
		})
	}
}

func TestRoutes_OpenShiftRoutesAccessibleWhenPlatformSet(t *testing.T) {
	tmpDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
		a.config.PlatformType = config.PlatformOpenShift
	})

	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	resp, err := http.Get(ts.URL + "/api/status/test-ns/allowedUsers")
	require.NoError(t, err)
	defer resp.Body.Close()

	assert.NotEqual(t, http.StatusNotFound, resp.StatusCode,
		"allowed users should not return 404 when PlatformType is OpenShift - "+
			"if this fails, requirePlatform is rejecting the request because PlatformType is not set")
}

func TestRoutes_AuthEnforcement(t *testing.T) {
	tmpDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
		a.config.AuthMethod = config.AuthMethodUser
	})

	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	tests := []struct {
		name       string
		path       string
		wantStatus int
	}{
		{"healthcheck bypasses auth", HealthCheckPath, http.StatusOK},
		{"static files bypass auth", "/", http.StatusOK},
		{"openapi json bypasses auth", OpenAPIJSONPath, http.StatusOK},
		{"openapi yaml bypasses auth", OpenAPIYAMLPath, http.StatusOK},
		{"api route requires auth", APIPathPrefix + APIVersion + "/user", http.StatusUnauthorized},
		{"prefixed api route requires auth", PathPrefix + APIPathPrefix + APIVersion + "/user", http.StatusUnauthorized},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			resp, err := http.Get(ts.URL + tt.path)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, tt.wantStatus, resp.StatusCode,
				"path %s should return %d without auth token", tt.path, tt.wantStatus)
		})
	}
}

func TestRoutes_OpenShiftRoutesReturn404OnNonOpenShift(t *testing.T) {
	tmpDir := t.TempDir()
	require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

	app := newTestApp(func(a *App) {
		a.config.StaticAssetsDir = tmpDir
		a.config.PlatformType = config.PlatformXKS
	})

	ts := httptest.NewServer(app.Routes())
	defer ts.Close()

	openShiftOnlyPaths := []string{
		"/api/status/test-ns/allowedUsers",
	}

	for _, path := range openShiftOnlyPaths {
		t.Run(path, func(t *testing.T) {
			resp, err := http.Get(ts.URL + path)
			require.NoError(t, err)
			defer resp.Body.Close()

			assert.Equal(t, http.StatusNotFound, resp.StatusCode,
				"%s should return 404 on non-OpenShift platforms", path)
		})
	}
}

// The Go NIM endpoints were removed (RHAI-140368); NIM is served by the Node
// backend on RHOAI and is not shipped on xKS. Guard against re-registration on
// either platform, for every former method and for the /core-bff mounts.
func TestRoutes_RemovedNIMRoutesReturn404(t *testing.T) {
	removedRoutes := []struct {
		method string
		path   string
	}{
		{http.MethodGet, APIPathPrefix + "/integrations/nim"},
		{http.MethodPost, APIPathPrefix + "/integrations/nim"},
		{http.MethodDelete, APIPathPrefix + "/integrations/nim"},
		{http.MethodGet, APIPathPrefix + "/nim-serving/apiKeySecret"},
		{http.MethodGet, APIPathPrefix + "/nim-serving/nimPullSecret"},
		{http.MethodGet, APIPathPrefix + "/nim-serving/nimConfig"},
	}

	for _, platform := range []config.PlatformType{config.PlatformOpenShift, config.PlatformXKS} {
		t.Run(string(platform), func(t *testing.T) {
			tmpDir := t.TempDir()
			require.NoError(t, os.WriteFile(filepath.Join(tmpDir, "index.html"), []byte("<html></html>"), 0600))

			app := newTestApp(func(a *App) {
				a.config.StaticAssetsDir = tmpDir
				a.config.PlatformType = platform
			})

			ts := httptest.NewServer(app.Routes())
			defer ts.Close()

			for _, route := range removedRoutes {
				for _, path := range []string{route.path, PathPrefix + route.path} {
					t.Run(route.method+" "+path, func(t *testing.T) {
						req, err := http.NewRequest(route.method, ts.URL+path, strings.NewReader("{}"))
						require.NoError(t, err)
						req.Header.Set("Content-Type", "application/json")

						resp, err := http.DefaultClient.Do(req)
						require.NoError(t, err)
						defer resp.Body.Close()

						assert.Equal(t, http.StatusNotFound, resp.StatusCode,
							"%s %s should not be served after NIM endpoint removal", route.method, path)

						var body map[string]any
						require.NoError(t, json.NewDecoder(resp.Body).Decode(&body),
							"%s %s should return the BFF JSON 404, not the SPA shell", route.method, path)
						assert.Equal(t, "NOT_FOUND", body["code"])
					})
				}
			}
		})
	}
}
