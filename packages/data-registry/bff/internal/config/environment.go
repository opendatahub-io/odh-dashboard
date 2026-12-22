package config

import (
	"fmt"
	"log/slog"
	"strings"
)

const (
	// AuthMethodUser uses the authenticated user's OpenShift bearer token for authentication.
	AuthMethodUser = "user_token"

	// DefaultAuthTokenHeader is the standard header for Bearer token auth.
	DefaultAuthTokenHeader = "Authorization"

	// DefaultAuthTokenPrefix is the prefix used in the Authorization header.
	// note: the space here is intentional, as the prefix is "Bearer " (with a space).
	DefaultAuthTokenPrefix = "Bearer "

	// DefaultDataRegistryConfigMapName is the ConfigMap expected to hold the upstream
	// Data Registry API base URL, read from the pod's own namespace at startup.
	DefaultDataRegistryConfigMapName = "data-registry-config"

	// DefaultDataRegistryConfigMapKey is the key within the ConfigMap holding the URL value.
	DefaultDataRegistryConfigMapKey = "apiURL"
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

type EnvConfig struct {
	Port                int
	MockK8Client        bool
	MockHTTPClient      bool
	DevMode             bool
	DeploymentMode      DeploymentMode
	DevModeClientPort   int
	DevModeRegistryPort int
	StaticAssetsDir     string
	LogLevel            slog.Level
	AllowedOrigins      []string
	// BundlePaths is a list of filesystem paths to PEM-encoded CA bundle files.
	// If provided, the application will attempt to load these files and add the
	// certificates to the HTTP client's Root CAs for outbound TLS connections.
	// Missing or unreadable files are ignored.
	BundlePaths []string

	// ─── AUTH ───────────────────────────────────────────────────
	// Specifies the authentication method used by the server.
	// The only supported value is "user_token".
	AuthMethod string

	// Header used to extract the authentication token.
	// Default is "Authorization" and can be overridden via CLI/env for proxy integration scenarios.
	AuthTokenHeader string

	// Optional prefix to strip from the token header value.
	// Default is "Bearer ", can be set to empty if the token is sent without a prefix.
	AuthTokenPrefix string

	// ─── TLS ────────────────────────────────────────────────────
	// TLS verification settings for HTTP client connections to the Client
	// InsecureSkipVerify when true, skips TLS certificate verification (useful for development/local setups)
	// Default is false (secure) for production environments
	InsecureSkipVerify bool

	// ─── BFF INTER-COMMUNICATION ─────────────────────────────────
	// MockBFFClients enables mock mode for BFF inter-communication clients.
	// When true, BFF clients return mock responses instead of making real HTTP calls.
	MockBFFClients bool

	// BFFClientsAllowInsecureHTTP disables TLS for the four built-in inter-BFF targets.
	// It is permitted only in development because forwarded bearer tokens travel in plaintext.
	BFFClientsAllowInsecureHTTP bool

	// An empty service name disables DCH and preserves the Secret-based lookup.
	BFFDCHServiceName      string
	BFFDCHServiceNamespace string
	BFFDCHServicePort      int
	BFFDCHTLSEnabled       bool
	BFFDCHAuthTokenHeader  string
	BFFDCHAuthTokenPrefix  string
	BFFDCHDevURL           string
	BFFDCHTimeoutSeconds   int

	// ─── DATA REGISTRY API ────────────────────────────────────────
	// DataRegistryAPIURL is the base URL of the upstream Data Registry API
	// (Iceberg REST-compatible). When set via flag/env, it takes precedence over
	// the ConfigMap lookup below — primarily useful for local dev and tests.
	DataRegistryAPIURL string

	// DataRegistryConfigMapName is the ConfigMap (in the pod's own namespace) read at
	// startup to resolve DataRegistryAPIURL when it isn't provided via flag/env.
	DataRegistryConfigMapName string

	// DataRegistryConfigMapKey is the key within DataRegistryConfigMapName holding the URL.
	DataRegistryConfigMapKey string

	// DataRegistryNamespace scopes the named global selection ConfigMap. The deployed module sets
	// DATA_REGISTRY_NAMESPACE explicitly because the FeatureStore namespace can differ from the
	// Dashboard pod namespace.
	DataRegistryNamespace string

	// ─── DEPRECATED ─────────────────────────────────────────────
	// The following fields are deprecated and maintained for backward compatibility
	// Use DeploymentMode instead
	StandaloneMode    bool
	FederatedPlatform bool
}
