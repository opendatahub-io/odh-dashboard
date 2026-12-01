package main

import (
	"context"
	"flag"
	"fmt"
	"os/signal"
	"strings"
	"syscall"

	"github.com/opendatahub-io/ai-safety/bff/internal/api"
	"github.com/opendatahub-io/ai-safety/bff/internal/config"
	"github.com/opendatahub-io/ai-safety/bff/internal/constants"
	tlsprofile "github.com/opendatahub-io/odh-dashboard/pkg/tls"

	"log/slog"
	"net/http"
	"os"
	"time"
)

func main() {
	var cfg config.EnvConfig
	var certFile, keyFile string

	flag.IntVar(&cfg.Port, "port", getEnvAsInt("PORT", 4000), "API server port")
	flag.StringVar(&certFile, "cert-file", "", "Path to TLS certificate file")
	flag.StringVar(&keyFile, "key-file", "", "Path to TLS key file")
	flag.BoolVar(&cfg.MockK8Client, "mock-k8s-client", false, "Use mock Kubernetes client")
	flag.BoolVar(&cfg.MockHTTPClient, "mock-http-client", false, "Use mock HTTP client")
	flag.BoolVar(&cfg.DevMode, "dev-mode", false, "Use development mode for access to local K8s cluster")
	flag.IntVar(&cfg.DevModeClientPort, "dev-mode-client-port", getEnvAsInt("DEV_MODE_CLIENT_PORT", 8080), "Use port when in development mode for client")

	// New deployment mode flag
	flag.Var(&cfg.DeploymentMode, "deployment-mode", "Deployment mode (federated or standalone)")

	flag.StringVar(&cfg.StaticAssetsDir, "static-assets-dir", "./static", "Configure frontend static assets root directory")
	flag.TextVar(&cfg.LogLevel, "log-level", parseLevel(getEnvAsString("LOG_LEVEL", "INFO")), "Sets server log level, possible values: error, warn, info, debug")
	// flag.Func only invokes its function when the flag is passed on the
	// command line, so environment defaults for these flags are applied
	// eagerly below; a command-line flag replaces the env-derived value.
	applyEnvDefault := func(parse func(string) error, envVar string) {
		if err := parse(getEnvAsString(envVar, "")); err != nil {
			fmt.Fprintf(os.Stderr, "invalid %s: %v\n", envVar, err)
			os.Exit(1)
		}
	}
	flag.Func("allowed-origins", "Sets allowed origins for CORS purposes, accepts a comma separated list of origins or * to allow all, default none", newOriginParser(&cfg.AllowedOrigins))
	applyEnvDefault(newOriginParser(&cfg.AllowedOrigins), "ALLOWED_ORIGINS")
	// bundle-paths accepts a comma-separated list of CA bundle file paths to trust for outbound TLS.
	// If not provided via flag, it can be set via BUNDLE_PATHS env var (comma-separated). Defaults to empty.
	flag.Func("bundle-paths", "Comma-separated list of PEM CA bundle file paths to trust for outbound TLS (optional)", newOriginParser(&cfg.BundlePaths))
	applyEnvDefault(newOriginParser(&cfg.BundlePaths), "BUNDLE_PATHS")
	flag.StringVar(&cfg.AuthMethod, "auth-method", "user_token", "Authentication method (internal or user_token)")
	flag.StringVar(&cfg.AuthTokenHeader, "auth-token-header", getEnvAsString("AUTH_TOKEN_HEADER", config.DefaultAuthTokenHeader), "Header used to extract the token (e.g., Authorization)")
	flag.StringVar(&cfg.AuthTokenPrefix, "auth-token-prefix", getEnvAsString("AUTH_TOKEN_PREFIX", config.DefaultAuthTokenPrefix), "Prefix used in the token header (e.g., 'Bearer ')")

	flag.StringVar(&cfg.GuardrailsTemplateNamespace, "guardrails-template-namespace",
		getEnvAsString("GUARDRAILS_TEMPLATE_NAMESPACE", constants.DefaultGuardrailsTemplateNamespace),
		"Namespace holding the guardrail configuration template ConfigMaps")

	flag.Func("guardrails-dial-map", "Local development override mapping guardrail service hostnames to alternate dial addresses (e.g. my-guardrail.my-project.svc.cluster.local=127.0.0.1:9443), comma-separated; pair with `oc port-forward`",
		newDialMapParser(&cfg.GuardrailsDialMap))
	applyEnvDefault(newDialMapParser(&cfg.GuardrailsDialMap), "GUARDRAILS_DIAL_MAP")

	flag.StringVar(&cfg.GuardrailsRouteSuffix, "guardrails-route-suffix",
		getEnvAsString("GUARDRAILS_ROUTE_SUFFIX", ""),
		"Local development override: reach guardrail services through their routes (<name>-<namespace>.<suffix>) instead of service URLs; trust the ingress CA via bundle-paths")

	// TLS configuration flags
	flag.BoolVar(&cfg.InsecureSkipVerify, "insecure-skip-verify", getEnvAsBool("INSECURE_SKIP_VERIFY", false), "Skip TLS certificate verification (useful for development, default: false)")

	// ─── BFF Inter-Communication ─────────────────────────────────
	flag.BoolVar(&cfg.MockBFFClients, "mock-bff-clients",
		getEnvAsBool("MOCK_BFF_CLIENTS", false),
		"Enable mock BFF clients (no real HTTP calls to other BFFs)")

	// Deprecated flags - kept for backward compatibility
	flag.BoolVar(&cfg.StandaloneMode, "standalone-mode", false, "DEPRECATED: Use -deployment-mode=standalone instead")
	flag.BoolVar(&cfg.FederatedPlatform, "federated-platform", false, "DEPRECATED: Use -deployment-mode=federated instead")

	flag.Parse()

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

	// An empty template namespace would broaden the BFF-credential catalog
	// read from one namespace to every namespace in the cluster — reject
	// it at startup rather than trusting callers to configure it.
	// Trim once here so the stored value and the emptiness check agree.
	cfg.GuardrailsTemplateNamespace = strings.TrimSpace(cfg.GuardrailsTemplateNamespace)
	if cfg.GuardrailsTemplateNamespace == "" {
		logger.Error("guardrails template namespace must not be empty",
			"hint", "set GUARDRAILS_TEMPLATE_NAMESPACE or --guardrails-template-namespace")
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
		Addr:        fmt.Sprintf(":%d", cfg.Port),
		Handler:     app.Routes(),
		IdleTimeout: time.Minute,
		ReadTimeout: 30 * time.Second,
		// The guardrail test path runs up to three sequential upstream
		// calls (model discovery, checks, chat), each bounded by a 120s
		// client timeout — a cold model can take over a minute on a
		// single call. The write deadline must cover that worst case
		// (360s) plus time to write the response, or the BFF abandons
		// responses the repository is still computing. Other endpoints
		// complete in seconds and are unaffected.
		WriteTimeout: 7 * time.Minute,
		ErrorLog:     slog.NewLogLogger(logger.Handler(), slog.LevelError),
	}

	if certFile != "" && keyFile != "" {
		tlsCfg, err := tlsprofile.ServerTLSConfig(context.Background(), logger)
		if err != nil {
			logger.Error("failed to resolve TLS configuration from cluster profile", "error", err)
			os.Exit(1)
		}
		srv.TLSConfig = tlsCfg
	}

	// Start the server in a goroutine
	go func() {
		logger.Info("starting server", "addr", srv.Addr, "TLS enabled", (certFile != "" && keyFile != ""))
		var err error
		if certFile != "" && keyFile != "" {
			err = srv.ListenAndServeTLS(certFile, keyFile)
		} else {
			err = srv.ListenAndServe()
		}
		if err != nil && err != http.ErrServerClosed {
			logger.Error("HTTP server ListenAndServe", "error", err)
		}
	}()

	// Graceful shutdown setup
	shutdownCh := make(chan os.Signal, 1)
	signal.Notify(shutdownCh, os.Interrupt, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)

	// Wait for shutdown signal
	<-shutdownCh
	logger.Info("shutting down gracefully...")

	// Create a context with timeout for the shutdown process
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()

	// Shutdown the HTTP server gracefully
	if err := srv.Shutdown(ctx); err != nil {
		logger.Error("server shutdown failed", "error", err)
	}

	// Shutdown the App gracefully
	if err := app.Shutdown(); err != nil {
		logger.Error("failed to shutdown Kubernetes manager", "error", err)
	}

	logger.Info("server stopped")
	os.Exit(0)
}
