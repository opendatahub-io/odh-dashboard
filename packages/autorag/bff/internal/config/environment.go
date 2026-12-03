package config

import (
	"fmt"
	"log/slog"
	"strings"
)

const (
	// DefaultAuthTokenHeader is the standard header for Bearer token auth.
	DefaultAuthTokenHeader = "Authorization"

	// DefaultAuthTokenPrefix is the prefix used in the Authorization header.
	// note: the space here is intentional, as the prefix is "Bearer " (with a space).
	DefaultAuthTokenPrefix = "Bearer "
)

// AuthMethod represents the authentication method enum
type AuthMethod string

const (
	// AuthMethodDisabled disables authentication, useful for testing and development.
	AuthMethodDisabled AuthMethod = "disabled"

	// AuthMethodInternal uses the credentials of the running backend.
	// If running inside the cluster, it uses the pod's service account.
	// If running locally (e.g. for development), it uses the current user's kubeconfig context.
	// This uses kubeflow-userid header to carry the user identity.
	AuthMethodInternal AuthMethod = "internal"

	// AuthMethodUser uses a user-provided Bearer token for authentication.
	AuthMethodUser AuthMethod = "user_token"
)

// String implements the fmt.Stringer interface
func (a AuthMethod) String() string {
	return string(a)
}

// Set implements the flag.Value interface
func (a *AuthMethod) Set(value string) error {
	switch strings.ToLower(value) {
	case "disabled":
		*a = AuthMethodDisabled
	case "internal":
		*a = AuthMethodInternal
	case "user_token":
		*a = AuthMethodUser
	default:
		return fmt.Errorf("invalid auth method: %s (must be disabled, internal, or user_token)", value)
	}
	return nil
}

// DeploymentMode represents the deployment mode enum
type DeploymentMode string

const (
	// DeploymentModeKubeflow represents the Kubeflow integration mode
	DeploymentModeKubeflow DeploymentMode = "kubeflow"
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
	case "kubeflow":
		*d = DeploymentModeKubeflow
	case "federated":
		*d = DeploymentModeFederated
	case "standalone":
		*d = DeploymentModeStandalone
	default:
		return fmt.Errorf("invalid deployment mode: %s (must be kubeflow, federated, or standalone)", value)
	}
	return nil
}

// IsKubeflowMode returns true if the deployment mode is Kubeflow
func (d DeploymentMode) IsKubeflowMode() bool {
	return d == DeploymentModeKubeflow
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
	Port                     int
	MockK8sClient            bool
	MockMaaSClient           bool
	MockPipelineServerClient bool
	MockS3Client             bool
	DevMode                  bool
	DeploymentMode           DeploymentMode
	DevModeClientPort        int
	DevModeCatalogPort       int
	StaticAssetsDir          string
	LogLevel                 slog.Level
	AllowedOrigins           []string
	// BundlePaths is a list of filesystem paths to PEM-encoded CA bundle files.
	// If provided, the application will attempt to load these files and add the
	// certificates to the HTTP client's Root CAs for outbound TLS connections.
	// Missing or unreadable files are ignored.
	BundlePaths []string

	// GatewayDomain is the configured Dashboard gateway domain. Its value is not
	// trusted as a MaaS endpoint; its presence enables router-CA synchronization
	// for the installation gateway discovered through the MaaS BFF.
	GatewayDomain string

	// PodNamespace is populated by the downward API and is used for in-cluster
	// MaaS BFF service discovery and router-CA bundle synchronization.
	PodNamespace string

	// BFFMaaS* configure the authenticated in-cluster MaaS BFF client used to
	// discover the installation's externally reachable MaaS gateway hostname.
	BFFMaaSServiceName string
	BFFMaaSServicePort int
	BFFMaaSTLSEnabled  bool
	// BFFMaaSDevURL is a local-development-only MaaS BFF base URL override.
	// It is rejected outside DevMode so production deployments cannot redirect
	// authenticated MaaS traffic to an arbitrary endpoint.
	BFFMaaSDevURL          string
	BFFMaaSAuthTokenHeader string
	BFFMaaSAuthTokenPrefix string

	// ─── AUTH ───────────────────────────────────────────────────
	// Specifies the authentication method used by the server.
	// Valid values: "internal" or "user_token"
	AuthMethod AuthMethod

	// Header used to extract the authentication token.
	// Default is "Authorization" and can be overridden via CLI/env for proxy integration scenarios.
	AuthTokenHeader string

	// Optional prefix to strip from the token header value.
	// Default is "Bearer ", can be set to empty if the token is sent without a prefix.
	AuthTokenPrefix string

	// ─── PIPELINE DISCOVERY ─────────────────────────────────────
	// AutoRAGPipelineNamePrefix is the prefix used to identify AutoRAG managed pipelines
	// during automatic pipeline discovery. The discovery process searches for pipelines
	// with display names starting with this prefix (case-insensitive).
	// Default: "documents-rag-optimization-pipeline"
	AutoRAGPipelineNamePrefix string

	// IndexingPipelineNamePrefix is the display name used to identify the documents
	// indexing managed pipeline during discovery.
	// Default: "documents-indexing-pipeline"
	IndexingPipelineNamePrefix string

	// PipelineVersionSuffix is an optional explicit pipeline version display name pin during
	// discovery. Override via the PIPELINE_VERSION_SUFFIX env var.
	PipelineVersionSuffix string

	// ─── TLS ────────────────────────────────────────────────────
	// TLS verification settings for HTTP client connections to the Client
	// InsecureSkipVerify when true, skips TLS certificate verification (useful for development/local setups)
	// Default is false (secure) for production environments
	InsecureSkipVerify bool

	// ─── DEPRECATED ─────────────────────────────────────────────
	// The following fields are deprecated and maintained for backward compatibility
	// Use DeploymentMode instead
	StandaloneMode    bool
	FederatedPlatform bool
}

// Validate enforces configuration combinations that would weaken production
// authentication or transport security.
func (c EnvConfig) Validate() error {
	if c.AuthMethod == AuthMethodDisabled && !c.DevMode {
		return fmt.Errorf("disabled authentication is only permitted when development mode is enabled")
	}
	if c.InsecureSkipVerify && !c.DevMode {
		return fmt.Errorf("insecure-skip-verify can only be enabled in development mode")
	}
	if strings.TrimSpace(c.BFFMaaSDevURL) != "" && !c.DevMode {
		return fmt.Errorf("BFF MaaS dev URL can only be configured in development mode")
	}
	if c.AuthMethod == AuthMethodUser && !c.DevMode &&
		c.BFFMaaSAuthTokenHeader != "" && c.BFFMaaSAuthTokenHeader != c.AuthTokenHeader {
		// The ingress must authenticate/strip this header before the request
		// reaches AutoRAG; production must not forward a second, independently
		// configurable identity header to the MaaS BFF.
		return fmt.Errorf("BFF MaaS auth header must match the authenticated request header outside development mode")
	}
	return nil
}
