package api

import (
	"context"
	"crypto/x509"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path"
	"strings"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/bffclient/bffmocks"
	httpclient "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/httpclient"
	k8s "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes"
	k8mocks "github.com/opendatahub-io/data-connect-hub/bff/internal/integrations/kubernetes/k8mocks"
	"k8s.io/client-go/kubernetes"
	"sigs.k8s.io/controller-runtime/pkg/envtest"

	helper "github.com/opendatahub-io/data-connect-hub/bff/internal/helpers"

	"github.com/opendatahub-io/data-connect-hub/bff/internal/config"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/proxy"
	"github.com/opendatahub-io/data-connect-hub/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

const (
	Version             = "1.0.0"
	PathPrefix          = "/data-connect-hub"
	ApiPathPrefix       = "/api/v1"
	HealthCheckPath     = "/healthcheck"
	BackendHealthPath   = "/healthcheck/backend"
	UserPath            = ApiPathPrefix + "/user"
	NamespacePath       = ApiPathPrefix + "/namespaces"
	NamespaceAccessPath = ApiPathPrefix + "/namespaces/access"
)

type App struct {
	config                  config.EnvConfig
	logger                  *slog.Logger
	kubernetesClientFactory k8s.KubernetesClientFactory
	repositories            *repositories.Repositories
	//used only on mocked k8s client
	testEnv *envtest.Environment
	// rootCAs used for outbound TLS connections to Client Service
	rootCAs *x509.CertPool
	// bffClientFactory creates clients for inter-BFF communication
	bffClientFactory            bffclient.BFFClientFactory
	wsTracker                   *proxy.ConnectionTracker
	dataConnectHubAPIURL        *helper.StringHolder
	discoveryCancel             context.CancelFunc
	dataConnectHubHTTPTransport *http.Transport
	dataConnectHubTypeWarnings  repositories.ConnectionTypeWarnings
}

func NewApp(cfg config.EnvConfig, logger *slog.Logger) (*App, error) {
	logger.Debug("Initializing app with config", slog.Any("config", cfg))
	// Insecure TLS is a local-development-only escape hatch. Startup validation
	// rejects this setting with a server certificate; keep this additional guard
	// here so callers that construct App directly cannot enable it outside dev mode.
	cfg.InsecureSkipVerify = cfg.DevMode && cfg.InsecureSkipVerify
	if err := helper.ValidateBFFDevURL(cfg.BFFDataRegistryDevURL, cfg.DevMode); err != nil {
		return nil, err
	}
	var k8sFactory k8s.KubernetesClientFactory
	var err error
	// used only on mocked k8s client
	var testEnv *envtest.Environment
	var rootCAs *x509.CertPool

	// Initialize CA pool if bundle paths are provided
	if len(cfg.BundlePaths) > 0 {
		// Start with system certs if available
		if pool, err := x509.SystemCertPool(); err == nil {
			rootCAs = pool
		} else {
			rootCAs = x509.NewCertPool()
		}
		var loadedAny bool
		for _, p := range cfg.BundlePaths {
			p = strings.TrimSpace(p)
			if p == "" {
				continue
			}
			// Read and append each PEM bundle; ignore errors per file, log at debug
			pemBytes, readErr := os.ReadFile(p)
			if readErr != nil {
				logger.Debug("CA bundle not readable, skipping", slog.String("path", p), slog.Any("error", readErr))
				continue
			}
			if ok := rootCAs.AppendCertsFromPEM(pemBytes); !ok {
				logger.Debug("No certs appended from PEM bundle", slog.String("path", p))
				continue
			}
			loadedAny = true
			logger.Info("Added CA bundle", slog.String("path", p))
		}
		if !loadedAny {
			// If none were loaded successfully, keep rootCAs nil to fall back to default transport behavior
			rootCAs = nil
			logger.Warn("No CA certificates loaded from bundle-paths; falling back to system defaults")
		}
	}

	if cfg.MockK8Client {
		//mock all k8s calls with 'env test'
		var clientset kubernetes.Interface
		ctx, cancel := context.WithCancel(context.Background())
		testEnv, clientset, err = k8mocks.SetupEnvTest(k8mocks.TestEnvInput{
			Logger: logger,
			Ctx:    ctx,
			Cancel: cancel,
		})
		if err != nil {
			return nil, fmt.Errorf("failed to setup envtest: %w", err)
		}
		//create mocked kubernetes client factory
		k8sFactory, err = k8mocks.NewMockedKubernetesClientFactory(clientset, testEnv, cfg, logger)

	} else {
		//create kubernetes client factory
		k8sFactory, err = k8s.NewKubernetesClientFactory(cfg, logger)
	}

	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}
	if cfg.DataConnectHubAPIURL != "" && !cfg.MockHTTPClient {
		normalizedURL, err := helper.NormalizeHTTPSUpstreamURL(cfg.DataConnectHubAPIURL)
		if err != nil {
			return nil, fmt.Errorf("invalid Data Connect Hub API URL: %w", err)
		}
		cfg.DataConnectHubAPIURL = normalizedURL
	}

	dataConnectHubAPIURL := helper.NewStringHolder(cfg.DataConnectHubAPIURL)
	dataConnectHubHTTPTransport := httpclient.NewSharedHTTPTransport(cfg.InsecureSkipVerify, rootCAs)
	var discoveryCancel context.CancelFunc
	if cfg.DataConnectHubAPIURL == "" && !cfg.MockK8Client && !cfg.MockHTTPClient {
		resolveCtx, cancel := context.WithTimeout(context.Background(), dchDiscoveryAttemptTimeout)
		resolvedURL, resolveErr := discoverDataConnectHubURL(resolveCtx, cfg, logger)
		cancel()
		if resolveErr != nil {
			logger.Warn("Data Connect Hub API URL not available; connections will return an error until configured", "error", resolveErr)
			discoveryCtx, cancelDiscovery := context.WithCancel(context.Background())
			discoveryCancel = cancelDiscovery
			startDataConnectHubDiscovery(discoveryCtx, cfg, logger, dataConnectHubAPIURL)
		} else {
			dataConnectHubAPIURL.Set(resolvedURL)
		}
	}

	// Initialize BFF client factory for inter-BFF communication
	var bffFactory bffclient.BFFClientFactory
	bffConfig := bffclient.NewDefaultBFFClientConfig()
	bffConfig.MockBFFClients = cfg.MockBFFClients
	bffConfig.InsecureSkipVerify = cfg.InsecureSkipVerify
	bffConfig.PodNamespace = os.Getenv("POD_NAMESPACE")
	if cfg.BFFDataRegistryServiceName != "" || cfg.BFFDataRegistryDevURL != "" {
		bffConfig.ServiceConfigs[bffclient.BFFTargetDataRegistry] = &bffclient.BFFServiceConfig{
			Target:          bffclient.BFFTargetDataRegistry,
			ServiceName:     cfg.BFFDataRegistryServiceName,
			Namespace:       cfg.BFFDataRegistryServiceNamespace,
			Port:            cfg.BFFDataRegistryServicePort,
			PathPrefix:      "/api/v1",
			TLSEnabled:      cfg.BFFDataRegistryTLSEnabled,
			AuthMethod:      "user_token",
			AuthTokenHeader: cfg.BFFDataRegistryAuthTokenHeader,
			AuthTokenPrefix: cfg.BFFDataRegistryAuthTokenPrefix,
			DevOverrideURL:  cfg.BFFDataRegistryDevURL,
		}
	}
	// Apply target-specific configuration overrides from CLI flags/env vars here.
	// Example: to configure a target BFF, add fields to EnvConfig and apply them:
	//
	//   if targetCfg := bffConfig.GetServiceConfig(bffclient.BFFTargetMaaS); targetCfg != nil {
	//       targetCfg.ServiceName = cfg.BFFTargetServiceName
	//       targetCfg.Port = cfg.BFFTargetServicePort
	//       targetCfg.DevOverrideURL = cfg.BFFTargetDevURL
	//   }

	if cfg.MockBFFClients {
		logger.Info("Using mock BFF client factory")
		bffFactory = bffmocks.NewMockClientFactory(logger)
	} else {
		logger.Info("Using real BFF client factory")
		bffFactory = bffclient.NewRealClientFactory(bffConfig, rootCAs, cfg.InsecureSkipVerify, logger)
	}
	logger.Info("Inter-BFF targets configured",
		"data_registry_enabled", cfg.BFFDataRegistryServiceName != "" || cfg.BFFDataRegistryDevURL != "",
		"mock_bff_clients", cfg.MockBFFClients)

	app := &App{
		config:                      cfg,
		logger:                      logger,
		kubernetesClientFactory:     k8sFactory,
		repositories:                repositories.NewRepositories(),
		testEnv:                     testEnv,
		rootCAs:                     rootCAs,
		bffClientFactory:            bffFactory,
		dataConnectHubAPIURL:        dataConnectHubAPIURL,
		discoveryCancel:             discoveryCancel,
		dataConnectHubHTTPTransport: dataConnectHubHTTPTransport,
	}

	app.wsTracker = proxy.NewConnectionTracker(app.logger)

	return app, nil
}

func (app *App) Shutdown() error {
	app.logger.Info("shutting down app...")
	if app.discoveryCancel != nil {
		app.discoveryCancel()
	}
	if app.wsTracker != nil {
		app.wsTracker.Stop()
	}
	if app.testEnv == nil {
		return nil
	}
	app.logger.Info("shutting env test...")
	return app.testEnv.Stop()
}

func (app *App) Routes() http.Handler {
	// Router for /api/v1/*
	apiRouter := httprouter.New()

	apiRouter.NotFound = http.HandlerFunc(app.notFoundResponse)
	apiRouter.MethodNotAllowed = http.HandlerFunc(app.methodNotAllowedResponse)

	// Minimal Kubernetes-backed starter endpoints
	apiRouter.GET(UserPath, app.UserHandler)
	apiRouter.GET(NamespacePath, app.GetNamespacesHandler)
	apiRouter.POST(NamespaceAccessPath, app.GetNamespacesWithAccessHandler)
	apiRouter.GET(ConnectionsPath, app.GetConnectionsHandler)
	apiRouter.GET(ConnectionNameAvailabilityPath, app.ConnectionNameAvailabilityHandler)
	apiRouter.GET(ConnectionTypesPath, app.GetConnectionTypesHandler)
	apiRouter.POST(ConnectionsPath, app.CreateConnectionHandler)
	apiRouter.GET(ConnectionTypePath, app.GetConnectionTypeHandler)
	apiRouter.POST(ConnectionReadinessPath, app.CheckConnectionReadinessHandler)
	apiRouter.POST(TestCredentialsPath, app.TestCredentialsHandler)
	apiRouter.GET(ConnectionPath, app.GetConnectionHandler)
	apiRouter.GET(ConnectionAssetsPath, app.GetConnectionAssetsHandler)
	apiRouter.PATCH(ConnectionPath, app.UpdateConnectionHandler)
	apiRouter.DELETE(ConnectionPath, app.DeleteConnectionHandler)
	apiRouter.GET(ConnectionCredentialsPath, app.GetConnectionCredentialsHandler)

	// Inter-BFF Communication routes — wire your target BFF endpoints here.
	// Example:
	//
	//   apiRouter.POST(ApiPathPrefix+"/bff/<target>/endpoint",
	//       app.AttachNamespace(
	//           bffclient.AttachBFFClient(app.bffClientFactory, bffclient.BFFTarget<Target>)(
	//               app.YourHandler)))

	// App Router
	appMux := http.NewServeMux()

	// handler for api calls
	appMux.Handle(ApiPathPrefix+"/", apiRouter)
	appMux.Handle(PathPrefix+ApiPathPrefix+"/", http.StripPrefix(PathPrefix, apiRouter))

	// file server for the frontend file and SPA routes
	staticDir := http.Dir(app.config.StaticAssetsDir)
	fileServer := http.FileServer(staticDir)
	appMux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		ctxLogger := helper.GetContextLoggerFromReq(r)
		// Check if the requested file exists
		if _, err := staticDir.Open(r.URL.Path); err == nil {
			ctxLogger.Debug("Serving static file", slog.String("path", r.URL.Path))
			// Serve the file if it exists
			fileServer.ServeHTTP(w, r)
			return
		}

		// Fallback to index.html for SPA routes
		ctxLogger.Debug("Static asset not found, serving index.html", slog.String("path", r.URL.Path))
		http.ServeFile(w, r, path.Join(app.config.StaticAssetsDir, "index.html"))
	})

	// Create a mux for the healthcheck endpoint
	healthcheckMux := http.NewServeMux()
	healthcheckRouter := httprouter.New()
	healthcheckRouter.GET(HealthCheckPath, app.HealthcheckHandler)
	healthcheckRouter.GET(BackendHealthPath, app.BackendHealthHandler)
	healthcheckMux.Handle(HealthCheckPath, app.RecoverPanic(app.EnableTelemetry(healthcheckRouter)))
	healthcheckMux.Handle(
		BackendHealthPath,
		app.RecoverPanic(app.EnableTelemetry(healthcheckRouter)),
	)

	// Combines the healthcheck endpoint with the rest of the routes
	// Apply middleware to appMux which contains the API routes
	combinedMux := http.NewServeMux()
	combinedMux.Handle(HealthCheckPath, healthcheckMux)
	combinedMux.Handle(BackendHealthPath, healthcheckMux)
	combinedMux.Handle("/", app.RecoverPanic(app.EnableTelemetry(app.EnableCORS(app.InjectRequestIdentity(appMux)))))

	return combinedMux
}
