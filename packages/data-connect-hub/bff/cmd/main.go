package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"os/signal"
	"syscall"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/api"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	helper "github.com/opendatahub-io/data-connect-hub/bff/internal/helpers"
	tlsprofile "github.com/opendatahub-io/odh-dashboard/pkg/tls"

	"log/slog"
	"net/http"
	"os"
	"time"
)

func main() {
	var cfg config.EnvConfig
	var certFile, keyFile string
	var clientQPS float64

	flag.IntVar(&cfg.Port, "port", getEnvAsInt("PORT", 4000), "API server port")
	flag.StringVar(&certFile, "cert-file", "", "Path to TLS certificate file")
	flag.StringVar(&keyFile, "key-file", "", "Path to TLS key file")
	flag.BoolVar(&cfg.MockK8Client, "mock-k8s-client", false, "Use mock Kubernetes client")
	flag.BoolVar(&cfg.MockHTTPClient, "mock-http-client", false, "Use mock HTTP client")
	flag.BoolVar(&cfg.DevMode, "dev-mode", getEnvAsBool("DEV_MODE", false), "Use development mode for access to local K8s cluster")
	flag.IntVar(&cfg.DevModeClientPort, "dev-mode-client-port", getEnvAsInt("DEV_MODE_CLIENT_PORT", 8080), "Use port when in development mode for client")

	// New deployment mode flag
	flag.Var(&cfg.DeploymentMode, "deployment-mode", "Deployment mode (federated or standalone)")

	flag.StringVar(&cfg.StaticAssetsDir, "static-assets-dir", "./static", "Configure frontend static assets root directory")
	flag.TextVar(&cfg.LogLevel, "log-level", parseLevel(getEnvAsString("LOG_LEVEL", "INFO")), "Sets server log level, possible values: error, warn, info, debug")
	flag.Func("allowed-origins", "Sets allowed origins for CORS purposes, accepts a comma separated list of origins or * to allow all, default none", newOriginParser(&cfg.AllowedOrigins, getEnvAsString("ALLOWED_ORIGINS", "")))
	// bundle-paths accepts a comma-separated list of CA bundle file paths to trust for outbound TLS.
	// If not provided via flag, it can be set via BUNDLE_PATHS env var (comma-separated). Defaults to empty.
	defaultBundlePaths := getEnvAsString("BUNDLE_PATHS", "")
	flag.Func("bundle-paths", "Comma-separated list of PEM CA bundle file paths to trust for outbound TLS (optional)", newOriginParser(&cfg.BundlePaths, defaultBundlePaths))
	flag.StringVar(&cfg.AuthMethod, "auth-method", "user_token", "Authentication method (internal or user_token)")
	flag.StringVar(&cfg.AuthTokenHeader, "auth-token-header", getEnvAsString("AUTH_TOKEN_HEADER", config.DefaultAuthTokenHeader), "Header used to extract the token (e.g., Authorization)")
	flag.StringVar(&cfg.AuthTokenPrefix, "auth-token-prefix", getEnvAsString("AUTH_TOKEN_PREFIX", config.DefaultAuthTokenPrefix), "Prefix used in the token header (e.g., 'Bearer ')")

	// Kubernetes client request limits. client-go defaults (5 QPS / 10 burst) throttle batched
	// authorization reviews; raise them for UI-driven access checks.
	flag.Float64Var(&clientQPS, "client-qps", getEnvAsFloat("CLIENT_QPS", float64(config.DefaultClientQPS)), "Kubernetes client request rate limit (QPS)")
	flag.IntVar(&cfg.ClientBurst, "client-burst", getEnvAsInt("CLIENT_BURST", config.DefaultClientBurst), "Kubernetes client request burst limit")

	// TLS configuration flags
	flag.BoolVar(&cfg.InsecureSkipVerify, "insecure-skip-verify", getEnvAsBool("INSECURE_SKIP_VERIFY", false), "Skip TLS certificate verification (useful for development, default: false)")

	// ─── BFF Inter-Communication ─────────────────────────────────
	flag.BoolVar(&cfg.MockBFFClients, "mock-bff-clients",
		getEnvAsBool("MOCK_BFF_CLIENTS", false),
		"Enable mock BFF clients (no real HTTP calls to other BFFs)")

	// ─── Data Registry BFF ───────────────────────────────────────────
	flag.StringVar(&cfg.BFFDataRegistryServiceName, "bff-data-registry-service-name", getEnvAsString("BFF_DATA_REGISTRY_SERVICE_NAME", ""), "Data Registry BFF service name; empty disables connected-asset lookups")
	flag.StringVar(&cfg.BFFDataRegistryServiceNamespace, "bff-data-registry-service-namespace", getEnvAsString("BFF_DATA_REGISTRY_SERVICE_NAMESPACE", ""), "Data Registry BFF namespace; defaults to this pod's namespace")
	flag.IntVar(&cfg.BFFDataRegistryServicePort, "bff-data-registry-service-port", getEnvAsInt("BFF_DATA_REGISTRY_SERVICE_PORT", 9143), "Data Registry BFF service port")
	flag.BoolVar(&cfg.BFFDataRegistryTLSEnabled, "bff-data-registry-tls-enabled", getEnvAsBool("BFF_DATA_REGISTRY_TLS_ENABLED", true), "Use HTTPS for the Data Registry BFF; disabling TLS requires DEV_MODE=true")
	flag.StringVar(&cfg.BFFDataRegistryAuthTokenHeader, "bff-data-registry-auth-token-header", getEnvAsString("BFF_DATA_REGISTRY_AUTH_TOKEN_HEADER", "x-forwarded-access-token"), "User-token header expected by the Data Registry BFF")
	flag.StringVar(&cfg.BFFDataRegistryAuthTokenPrefix, "bff-data-registry-auth-token-prefix", getEnvAsString("BFF_DATA_REGISTRY_AUTH_TOKEN_PREFIX", ""), "User-token prefix expected by the Data Registry BFF")
	flag.StringVar(&cfg.BFFDataRegistryDevURL, "bff-data-registry-dev-url", getEnvAsString("BFF_DATA_REGISTRY_DEV_URL", ""), "Local Data Registry BFF URL override, including /api/v1")
	flag.IntVar(&cfg.BFFDataRegistryTimeoutSeconds, "bff-data-registry-timeout-seconds", getEnvAsInt("BFF_DATA_REGISTRY_TIMEOUT_SECONDS", 5), "Deadline for connected-asset lookups")

	// ─── Data Connect Hub API ────────────────────────────────────────
	flag.StringVar(&cfg.DataConnectHubAPIURL, "data-connect-hub-api-url", getEnvAsString("DATA_CONNECT_HUB_API_URL", ""),
		"Base URL of the upstream Data Connect Hub API. Overrides gateway Route discovery when set (primarily for local dev/tests)")

	// Deprecated flags - kept for backward compatibility
	flag.BoolVar(&cfg.StandaloneMode, "standalone-mode", false, "DEPRECATED: Use -deployment-mode=standalone instead")
	flag.BoolVar(&cfg.FederatedPlatform, "federated-platform", false, "DEPRECATED: Use -deployment-mode=federated instead")

	flag.Parse()
	cfg.ClientQPS = float32(clientQPS)

	// Handle backward compatibility: if old flags are used, override deployment mode
	if cfg.StandaloneMode {
		cfg.DeploymentMode = config.DeploymentModeStandalone
	} else if cfg.FederatedPlatform {
		cfg.DeploymentMode = config.DeploymentModeFederated
	}

	// Ensure the deprecated boolean fields are consistent with the new deployment mode
	cfg.StandaloneMode = cfg.DeploymentMode.IsStandaloneMode()
	cfg.FederatedPlatform = cfg.DeploymentMode.IsFederatedMode()

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: cfg.LogLevel,
	}))

	//validate auth method
	if cfg.AuthMethod != config.AuthMethodInternal && cfg.AuthMethod != config.AuthMethodUser {
		logger.Error("invalid auth method: (must be internal or user_token)", "authMethod", cfg.AuthMethod)
		os.Exit(1)
	}
	if err := validateInsecureSkipVerify(cfg.InsecureSkipVerify, cfg.DevMode, certFile); err != nil {
		logger.Error(err.Error())
		os.Exit(1)
	}
	if cfg.InsecureSkipVerify {
		logger.Warn("SECURITY WARNING: TLS certificate verification is disabled for local development")
	}
	if cfg.BFFDataRegistryServiceName != "" && !cfg.BFFDataRegistryTLSEnabled && !cfg.DevMode {
		logger.Error("BFF_DATA_REGISTRY_TLS_ENABLED=false is only permitted when DEV_MODE=true")
		os.Exit(1)
	}
	if err := helper.ValidateBFFDevURL(cfg.BFFDataRegistryDevURL, cfg.DevMode); err != nil {
		logger.Error(err.Error())
		os.Exit(1)
	}

	// Only use for logging errors about logging configuration.
	slog.SetDefault(logger)

	app, err := api.NewApp(cfg, slog.New(logger.Handler()))
	if err != nil {
		logger.Error(err.Error())
		os.Exit(1)
	}

	srv := &http.Server{
		Addr:         fmt.Sprintf(":%d", cfg.Port),
		Handler:      app.Routes(),
		IdleTimeout:  time.Minute,
		ReadTimeout:  30 * time.Second,
		WriteTimeout: config.DefaultHTTPWriteTimeout,
		ErrorLog:     slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}

	tlsEnabled := certFile != "" && keyFile != ""

	// signalCtx is cancelled on the first shutdown signal; both the HTTPS reload
	// loop and the graceful-shutdown sequence below key off it.
	signalCtx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)
	defer stop()

	var serveErr error
	serverClosed := make(chan struct{})
	go func() {
		defer close(serverClosed)
		logger.Info("starting server", "addr", srv.Addr, "TLS enabled", tlsEnabled)
		if tlsEnabled {
			// Serve HTTPS and gracefully restart the listener whenever the
			// cluster TLS profile changes, so policy updates apply without a pod restart.
			serveErr = tlsprofile.ListenAndServeTLSWithReload(signalCtx, logger, srv, certFile, keyFile)
		} else {
			serveErr = srv.ListenAndServe()
		}
		if serveErr != nil && serveErr != http.ErrServerClosed {
			logger.Error("HTTP server failed", "error", serveErr)
			stop() // trigger graceful shutdown of the rest of the process
		}
	}()

	// Wait for a shutdown signal or a fatal server error.
	<-signalCtx.Done()
	logger.Info("shutting down gracefully...")

	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// The reload loop shuts its own listener down when signalCtx is cancelled;
	// the plain listener needs an explicit shutdown.
	if !tlsEnabled {
		if err := srv.Shutdown(ctx); err != nil {
			logger.Error("server shutdown failed", "error", err)
		}
	}
	<-serverClosed

	// Shutdown the App gracefully
	if err := app.Shutdown(); err != nil {
		logger.Error("failed to shutdown Kubernetes manager", "error", err)
	}

	logger.Info("server stopped")
	if serveErr != nil && serveErr != http.ErrServerClosed {
		os.Exit(1)
	}
	os.Exit(0)
}

func validateInsecureSkipVerify(insecureSkipVerify, devMode bool, certFile string) error {
	if !insecureSkipVerify {
		return nil
	}
	if !devMode {
		return errors.New("insecure TLS verification is only allowed in dev mode")
	}
	if certFile != "" {
		return errors.New("insecure TLS verification is not allowed when a server certificate is configured")
	}
	return nil
}
