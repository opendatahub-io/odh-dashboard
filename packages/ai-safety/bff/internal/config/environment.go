package config

import (
	"fmt"
	"log/slog"
	"strings"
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

	// ─── TLS ────────────────────────────────────────────────────
	// TLS verification settings for HTTP client connections to the Client
	// InsecureSkipVerify when true, skips TLS certificate verification (useful for development/local setups)
	// Default is false (secure) for production environments
	InsecureSkipVerify bool

	// ─── BFF INTER-COMMUNICATION ─────────────────────────────────
	// MockBFFClients enables mock mode for BFF inter-communication clients.
	// When true, BFF clients return mock responses instead of making real HTTP calls.
	MockBFFClients bool

	// ─── GUARDRAILS ─────────────────────────────────────────────
	// GuardrailsTemplateNamespace is the platform namespace holding the guardrail
	// configuration template ConfigMaps (labeled nemo-guardrails-config=true)
	// shipped by the trustyai-service-operator.
	GuardrailsTemplateNamespace string

	// GuardrailsDialMap is a local-development override for reaching guardrail
	// services from a BFF running outside the cluster: it maps a guardrail
	// service hostname (as reported in the deployment status endpoint) to an
	// alternate dial address, typically an `oc port-forward` listener. The
	// request URL is left untouched, so TLS SNI and certificate validation
	// against the service serving CA keep working. Example:
	//   GUARDRAILS_DIAL_MAP="my-guardrail.my-project.svc.cluster.local=127.0.0.1:9443"
	// Multiple entries are comma-separated. Unset (the default) changes nothing.
	GuardrailsDialMap map[string]string

	// GuardrailsRouteSuffix is a local-development override for reaching
	// guardrail services through their OpenShift routes instead of the
	// cluster-internal service URLs. The deployment must already expose a
	// route (spec.exposeRoute: true) — setting the suffix rewrites the
	// endpoint but does not create one. The BFF rewrites the validated
	// service endpoint to the route URL. Route
	// certificates are signed by the ingress operator CA, not the service
	// CA — trust it by passing its certificate through BundlePaths. Example:
	//   GUARDRAILS_ROUTE_SUFFIX="apps.example.com" BUNDLE_PATHS=~/router-ca.pem
	// Unset (the default) changes nothing; set, it takes precedence over
	// the dial map.
	GuardrailsRouteSuffix string

	// ─── DEPRECATED ─────────────────────────────────────────────
	// The following fields are deprecated and maintained for backward compatibility
	// Use DeploymentMode instead
	StandaloneMode    bool
	FederatedPlatform bool
}
