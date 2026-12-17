package config

import (
	"fmt"
	"log/slog"
	"strings"
	"time"
)

const (
	// DefaultHTTPWriteTimeout is the HTTP server's write deadline.
	DefaultHTTPWriteTimeout = 60 * time.Second
	// DefaultModuleProxyResponseTimeout mirrors the core BFF module proxy transport's
	// ResponseHeaderTimeout (distributions/core-bff/bff/internal/proxy/factory.go). When DCH is
	// fronted by that proxy, it abandons the request if no response header arrives within this
	// window, so the access-check budget must finish and write within it.
	DefaultModuleProxyResponseTimeout = 30 * time.Second
	// DefaultNamespaceAccessTimeout budgets namespace discovery, the cluster-admin review, the
	// per-namespace access checks, and response writing for the namespace access endpoint. It must
	// stay below the shortest timeout on the supported request path so partial results are still
	// delivered: the core BFF module proxy response-header timeout (30s) when fronted, otherwise the
	// DCH HTTP write timeout (60s). 25s leaves margin to write the partial response.
	DefaultNamespaceAccessTimeout = 25 * time.Second
)

const (
	// AuthMethodInternal uses the credentials of the running backend.
	// If running inside the cluster, it uses the pod's service account.
	// If running locally (e.g. for development), it uses the current user's kubeconfig context.
	// This is the default authentication method.
	AuthMethodInternal = "internal"

	// AuthMethodUser uses a user-provided Bearer token for authentication.
	AuthMethodUser = "user_token"

	// DefaultAuthTokenHeader is the standard header for Bearer token auth.
	DefaultAuthTokenHeader = "Authorization"

	// DefaultAuthTokenPrefix is the prefix used in the Authorization header.
	// note: the space here is intentional, as the prefix is "Bearer " (with a space).
	DefaultAuthTokenPrefix = "Bearer "
)

// DeploymentMode represents the deployment mode enum
type DeploymentMode string

const (
	// DeploymentModeFederated represents the federated platform mode
	DeploymentModeFederated DeploymentMode = "federated"
	// DeploymentModeStandalone represents the standalone mode
	DeploymentModeStandalone DeploymentMode = "standalone"
)

// String implements the fmt.Stringer interface
func (d DeploymentMode) String() string {
	return string(d)
}

// Set implements the flag.Value interface
func (d *DeploymentMode) Set(value string) error {
	switch strings.ToLower(value) {
	case "federated":
		*d = DeploymentModeFederated
	case "standalone":
		*d = DeploymentModeStandalone
	default:
		return fmt.Errorf("invalid deployment mode: %s (must be federated or standalone)", value)
	}
	return nil
}

// IsStandaloneMode returns true if the deployment mode is standalone
func (d DeploymentMode) IsStandaloneMode() bool {
	return d == DeploymentModeStandalone
}

// IsFederatedMode returns true if the deployment mode is federated
func (d DeploymentMode) IsFederatedMode() bool {
	return d == DeploymentModeFederated
}

// Default client-side Kubernetes request limits. client-go defaults to 5 QPS / 10 burst, which
// throttles batched authorization reviews; the UI BFF uses a higher, configurable rate.
const (
	DefaultClientQPS   float32 = 30
	DefaultClientBurst int     = 60
)

type EnvConfig struct {
	Port               int
	MockK8Client       bool
	MockHTTPClient     bool
	DevMode            bool
	DeploymentMode     DeploymentMode
	DevModeClientPort  int
	DevModeCatalogPort int
	StaticAssetsDir    string
	LogLevel           slog.Level
	AllowedOrigins     []string
	// BundlePaths is a list of filesystem paths to PEM-encoded CA bundle files.
	// If provided, the application will attempt to load these files and add the
	// certificates to the HTTP client's Root CAs for outbound TLS connections.
	// Missing or unreadable files are ignored.
	BundlePaths []string

	// ─── AUTH ───────────────────────────────────────────────────
	// Specifies the authentication method used by the server.
	// Valid values: "internal" or "user_token"
	AuthMethod string

	// Header used to extract the authentication token.
	// Default is "Authorization" and can be overridden via CLI/env for proxy integration scenarios.
	AuthTokenHeader string

	// Optional prefix to strip from the token header value.
	// Default is "Bearer ", can be set to empty if the token is sent without a prefix.
	AuthTokenPrefix string

	// ─── KUBERNETES CLIENT ──────────────────────────────────────
	// Client-side request limits for the Kubernetes clients. The client-go defaults (5 QPS / 10
	// burst) throttle batched authorization reviews, so the UI BFF raises them by default.
	ClientQPS   float32
	ClientBurst int

	// ─── TLS ────────────────────────────────────────────────────
	// TLS verification settings for HTTP client connections to the Client
	// InsecureSkipVerify when true, skips TLS certificate verification (useful for development/local setups)
	// Default is false (secure) for production environments
	InsecureSkipVerify bool

	// ─── BFF INTER-COMMUNICATION ─────────────────────────────────
	// MockBFFClients enables mock mode for BFF inter-communication clients.
	// When true, BFF clients return mock responses instead of making real HTTP calls.
	MockBFFClients bool

	// ─── DATA REGISTRY BFF ───────────────────────────────────────────
	// An empty service name disables connected-asset lookups; the BFF then
	// returns an empty asset list instead of calling Data Registry.
	BFFDataRegistryServiceName      string
	BFFDataRegistryServiceNamespace string
	BFFDataRegistryServicePort      int
	BFFDataRegistryTLSEnabled       bool
	BFFDataRegistryAuthTokenHeader  string
	BFFDataRegistryAuthTokenPrefix  string
	BFFDataRegistryDevURL           string
	BFFDataRegistryTimeoutSeconds   int

	// ─── DATA CONNECT HUB API ────────────────────────────────────────
	// DataConnectHubAPIURL is the base URL of the upstream Data Connect Hub API.
	// When set via flag/env, it takes precedence over gateway Route discovery — primarily
	// useful for local dev and tests.
	DataConnectHubAPIURL string

	// ─── DEPRECATED ─────────────────────────────────────────────
	// The following fields are deprecated and maintained for backward compatibility
	// Use DeploymentMode instead
	StandaloneMode    bool
	FederatedPlatform bool
}
