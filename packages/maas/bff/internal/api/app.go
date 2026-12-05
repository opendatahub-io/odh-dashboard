package api

import (
	"context"
	"crypto/x509"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"os"
	"path"
	"regexp"
	"strings"

	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"
	"sigs.k8s.io/controller-runtime/pkg/envtest"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	k8mocks "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes/k8mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"

	helper "github.com/opendatahub-io/maas-library/bff/internal/helpers"

	"github.com/opendatahub-io/maas-library/bff/internal/config"
	"github.com/opendatahub-io/maas-library/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

const (
	Version         = "1.0.0"
	PathPrefix      = "/maas"
	HealthCheckPath = "/healthcheck"
	UserPath        = constants.ApiPathPrefix + "/user"
	NamespacePath   = constants.ApiPathPrefix + "/namespaces"
)

var hashPattern = regexp.MustCompile(`[.\-][0-9a-f]{8,}`)
var staticAssetPattern = regexp.MustCompile(`(?i)\.(woff2?|ttf|eot|png|jpe?g|gif|svg|ico|webp|avif|bmp)$`)

func isHashedAsset(filePath string) bool {
	match := hashPattern.FindString(path.Base(filePath))
	return match != "" && strings.ContainsAny(match, "abcdef")
}

func isStaticAsset(filePath string) bool {
	return staticAssetPattern.MatchString(filePath)
}

func cacheControlForStaticFile(filePath string) string {
	if isHashedAsset(filePath) {
		return "public, max-age=31536000, immutable"
	}
	if isStaticAsset(filePath) {
		return "public, max-age=86400"
	}
	return "no-cache"
}

// Test seams for initPortForwardManager (see app_wiring_test.go).
var (
	getKubeconfig         = helper.GetKubeconfig
	newK8sClientset       = func(restCfg *rest.Config) (kubernetes.Interface, error) { return kubernetes.NewForConfig(restCfg) }
	newPortForwardManager = k8s.NewPortForwardManager
)

// initPortForwardManager creates the DevMode port-forward manager used by maas-api
// discovery. Following the eval-hub pattern, it lets the BFF reach the internal
// maas-api Service while running outside the cluster (e.g. the e2e CI runner or
// local development, where *.svc.cluster.local is not resolvable) by establishing a
// port-forward over the Kubernetes API. Returns nil unless DevMode is enabled and
// a kubeconfig is available, so production never instantiates it.
func initPortForwardManager(cfg config.EnvConfig, logger *slog.Logger) *k8s.PortForwardManager {
	if !cfg.DevMode || cfg.MockK8Client {
		return nil
	}

	restCfg, err := getKubeconfig()
	if err != nil {
		logger.Warn("could not initialize dynamic port-forwarding for maas-api discovery", "error", err)
		return nil
	}
	clientset, err := newK8sClientset(restCfg)
	if err != nil {
		logger.Warn("could not initialize dynamic port-forwarding for maas-api discovery", "error", err)
		return nil
	}
	logger.Info("dynamic port-forwarding enabled for maas-api discovery through in-cluster service URLs")
	return newPortForwardManager(restCfg, clientset, logger)
}

type App struct {
	config                  config.EnvConfig
	logger                  *slog.Logger
	kubernetesClientFactory k8s.KubernetesClientFactory
	repositories            *repositories.Repositories
	// used only on mocked k8s client
	testEnv        *envtest.Environment
	maasFakeServer *httptest.Server
	// rootCAs used for outbound TLS connections to Client Service
	rootCAs *x509.CertPool
	// portForwardManager backs DevMode maas-api discovery when the BFF runs
	// outside the cluster (nil in production and mock modes).
	portForwardManager *k8s.PortForwardManager
	// maasApiURL holds the discovered or configured MaaS API base URL (may be empty while retrying).
	maasApiURL *helper.MaasApiURLHolder
	// discoveryCancel stops the background maas-api discovery retry loop.
	discoveryCancel context.CancelFunc
}

func NewApp(cfg config.EnvConfig, logger *slog.Logger) (*App, error) {
	logger.Debug("Initializing app with config", slog.Any("config", cfg))
	var k8sFactory k8s.KubernetesClientFactory
	var err error
	// used only on mocked k8s client
	var testEnv *envtest.Environment
	var rootCAs *x509.CertPool
	var maasFakeServer *httptest.Server
	maasApiURL := helper.NewMaasApiURLHolder("")
	var discoveryCancel context.CancelFunc
	startDiscoveryRetry := false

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
		var dynamicClient dynamic.Interface
		ctx, cancel := context.WithCancel(context.Background())
		testEnv, clientset, dynamicClient, err = k8mocks.SetupEnvTest(k8mocks.TestEnvInput{
			Logger: logger,
			Ctx:    ctx,
			Cancel: cancel,
		})
		if err != nil {
			return nil, fmt.Errorf("failed to setup envtest: %w", err)
		}
		//create mocked kubernetes client factory
		k8sFactory, err = k8mocks.NewMockedKubernetesClientFactory(clientset, dynamicClient, testEnv, cfg, logger)

	} else {
		//create kubernetes client factory
		k8sFactory, err = k8s.NewKubernetesClientFactory(cfg, logger)
	}

	// DevMode port-forward manager for maas-api discovery (eval-hub pattern):
	// nil unless DevMode is on and a kubeconfig is available.
	portForwardManager := initPortForwardManager(cfg, logger)
	// discoverFn routes every discovery attempt (initial and background retry)
	// through the same forwarder so the internal maas-api Service URL is
	// reached consistently regardless of which path triggers it.
	var discoverFn helper.DiscoverMaasApiURLFunc = helper.DiscoverMaasApiURLDirect
	if portForwardManager != nil {
		discoverFn = func(ctx context.Context, cfg config.EnvConfig, logger *slog.Logger, rootCAs *x509.CertPool) (string, error) {
			return helper.DiscoverMaasApiURL(ctx, cfg, logger, rootCAs, portForwardManager)
		}
	}

	if cfg.MockHTTPClient {
		maasFakeServer = maas.CreateMaasFakeServer()
		logger.Info("MaaS Fake API Server is running", "url", maasFakeServer.URL)
		cfg.MaasApiUrl = maasFakeServer.URL
		maasApiURL.Set(cfg.MaasApiUrl)
	} else if cfg.MaasApiUrl != "" {
		maasApiURL.Set(cfg.MaasApiUrl)
	} else {
		discoverCtx, discoverCancel := context.WithTimeout(context.Background(), helper.MaasDiscoveryAttemptTimeout)
		discoveredURL, discoverErr := discoverFn(discoverCtx, cfg, logger, rootCAs)
		discoverCancel()
		if discoverErr != nil {
			logger.Warn("Failed to discover MaaS API URL via /v1/tenants; starting in degraded mode and retrying in background",
				"error", discoverErr)
			startDiscoveryRetry = true
		} else {
			cfg.MaasApiUrl = discoveredURL
			maasApiURL.Set(discoveredURL)
			logger.Info("MaaS API URL ready at startup", "url", discoveredURL, "source", "discovery")
		}
	}

	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}

	// Decide mock vs real implementations for K8s-backed repositories
	var subscriptionsRepo repositories.SubscriptionsRepositoryInterface
	var policiesRepo repositories.PoliciesRepositoryInterface
	var modelRefsRepo repositories.MaaSModelRefsRepositoryInterface
	var externalModelsRepo repositories.ExternalModelsRepositoryInterface
	var externalProvidersRepo repositories.ExternalProvidersRepositoryInterface
	var secretsRepo repositories.SecretsRepositoryInterface
	var yamlRepo repositories.YamlRepositoryInterface

	if cfg.MockK8Client {
		subscriptionsRepo = repositories.NewMockSubscriptionsRepository(logger)
		policiesRepo = repositories.NewMockPoliciesRepository(logger)
		modelRefsRepo = repositories.NewMockMaaSModelRefsRepository(logger)
		externalModelsRepo = repositories.NewMockExternalModelsRepository(logger, modelRefsRepo)
		externalProvidersRepo = repositories.NewMockExternalProvidersRepository(logger)
		secretsRepo = repositories.NewMockSecretsRepository(logger)
		yamlRepo = repositories.NewMockYamlRepository(logger)
	} else {
		subscriptionsRepo = repositories.NewSubscriptionsRepository(logger, k8sFactory, cfg.MaaSSubscriptionNamespace)
		policiesRepo = repositories.NewPoliciesRepository(logger, k8sFactory, cfg.MaaSSubscriptionNamespace)
		modelRefsRepo = repositories.NewMaaSModelRefsRepository(logger, k8sFactory)
		externalModelsRepo = repositories.NewExternalModelsRepository(logger, k8sFactory, modelRefsRepo)
		externalProvidersRepo = repositories.NewExternalProvidersRepository(logger, k8sFactory)
		secretsRepo = repositories.NewSecretsRepository(logger, k8sFactory)
		yamlRepo = repositories.NewYamlRepository(logger, k8sFactory, cfg.MaaSSubscriptionNamespace)
	}

	repos, err := repositories.NewRepositories(logger, k8sFactory, cfg, subscriptionsRepo, policiesRepo, modelRefsRepo, externalModelsRepo, externalProvidersRepo, secretsRepo, yamlRepo)
	if err != nil {
		if portForwardManager != nil {
			portForwardManager.Close()
		}
		return nil, fmt.Errorf("failed to create repositories: %w", err)
	}

	app := &App{
		config:                  cfg,
		logger:                  logger,
		kubernetesClientFactory: k8sFactory,
		repositories:            repos,
		testEnv:                 testEnv,
		maasFakeServer:          maasFakeServer,
		rootCAs:                 rootCAs,
		portForwardManager:      portForwardManager,
		maasApiURL:              maasApiURL,
	}

	if startDiscoveryRetry {
		discoveryCtx, cancel := context.WithCancel(context.Background())
		discoveryCancel = cancel
		app.discoveryCancel = discoveryCancel
		helper.StartMaasApiDiscoveryLoop(
			discoveryCtx,
			cfg,
			logger,
			rootCAs,
			maasApiURL,
			app.wireMaasApiURL,
			discoverFn,
		)
	}

	return app, nil
}

// wireMaasApiURL configures repositories and marks the MaaS API URL ready once discovery succeeds.
func (app *App) wireMaasApiURL(maasApiURL string) error {
	if app.repositories.APIKeys != nil {
		if err := app.repositories.APIKeys.SetMaasApiURL(maasApiURL); err != nil {
			return fmt.Errorf("wire API keys repository: %w", err)
		}
	}
	if app.repositories.Models != nil {
		if err := app.repositories.Models.SetMaasApiURL(maasApiURL); err != nil {
			return fmt.Errorf("wire models repository: %w", err)
		}
	}
	if app.maasApiURL != nil {
		app.maasApiURL.Set(maasApiURL)
	}
	// Do not mutate app.config.MaasApiUrl from the discovery goroutine; readiness
	// is tracked via repository clients and maasApiURL holder.
	return nil
}

// requireMaasApiReady returns false and writes a 503 when maas-api clients are not yet configured.
func (app *App) requireMaasApiReady(w http.ResponseWriter, r *http.Request) bool {
	if app.repositories != nil &&
		app.repositories.APIKeys != nil && app.repositories.APIKeys.Ready() &&
		app.repositories.Models != nil && app.repositories.Models.Ready() {
		return true
	}
	app.serviceUnavailableResponse(w, r, "maas-api is not available")
	return false
}

func (app *App) Shutdown() error {
	var testEnvStopErr error

	app.logger.Info("shutting down app...")
	if app.discoveryCancel != nil {
		app.discoveryCancel()
	}
	if app.portForwardManager != nil {
		app.portForwardManager.Close()
	}
	if app.testEnv != nil {
		//shutdown the envtest control plane when we are in the mock mode.
		app.logger.Info("shutting env test...")
		testEnvStopErr = app.testEnv.Stop()
	}

	if app.maasFakeServer != nil {
		app.logger.Info("shutting down MaaS Fake API Server...")
		app.maasFakeServer.Close()
	}

	return testEnvStopErr
}

func (app *App) Routes() http.Handler {
	// Router for /api/v1/*
	apiRouter := httprouter.New()

	apiRouter.NotFound = http.HandlerFunc(app.notFoundResponse)
	apiRouter.MethodNotAllowed = http.HandlerFunc(app.methodNotAllowedResponse)

	// MaaS routes

	attachAPIKeyHandlers(apiRouter, app)
	attachSubscriptionHandlers(apiRouter, app)
	attachPolicyHandlers(apiRouter, app)
	attachMaaSModelRefHandlers(apiRouter, app)
	attachExternalModelHandlers(apiRouter, app)
	attachExternalProviderHandlers(apiRouter, app)
	attachSecretHandlers(apiRouter, app)
	attachYamlHandlers(apiRouter, app)
	apiRouter.GET(constants.ApiPathPrefix+"/models", handlerWithMaasApi(app, ListModelsHandler))
	apiRouter.GET(constants.MaaSGatewayURLPath, handlerWithApp(app, GetMaaSGatewayURLHandler))
	apiRouter.GET(constants.IsMaasAdminPath, handlerWithApp(app, IsMaasAdminHandler))
	apiRouter.GET(constants.WhoAmIPath, handlerWithMaasApi(app, GetWhoAmIHandler))
	apiRouter.GET(constants.UsageDashboardsPath, handlerWithMaasApi(app, GetUsageDashboardsHandler))

	// Minimal Kubernetes-backed starter endpoints TODO: Remove?
	apiRouter.GET(UserPath, app.UserHandler)
	apiRouter.GET(NamespacePath, app.GetNamespacesHandler)

	// App Router
	appMux := http.NewServeMux()

	// handler for api calls
	appMux.Handle(constants.ApiPathPrefix+"/", apiRouter)
	appMux.Handle(PathPrefix+constants.ApiPathPrefix+"/", http.StripPrefix(PathPrefix, apiRouter))

	// file server for the frontend file and SPA routes
	staticDir := http.Dir(app.config.StaticAssetsDir)
	fileServer := http.FileServer(staticDir)
	appMux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		ctxLogger := helper.GetContextLoggerFromReq(r)
		// Check if the requested file exists
		if f, err := staticDir.Open(r.URL.Path); err == nil {
			f.Close()
			ctxLogger.Debug("Serving static file", slog.String("path", r.URL.Path))
			// Serve the file if it exists
			w.Header().Set("Cache-Control", cacheControlForStaticFile(r.URL.Path))
			fileServer.ServeHTTP(w, r)
			return
		}

		// Fallback to index.html for SPA routes
		ctxLogger.Debug("Static asset not found, serving index.html", slog.String("path", r.URL.Path))
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, path.Join(app.config.StaticAssetsDir, "index.html"))
	})

	// Create a mux for the healthcheck endpoint
	healthcheckMux := http.NewServeMux()
	healthcheckRouter := httprouter.New()
	healthcheckRouter.GET(HealthCheckPath, app.HealthcheckHandler)
	healthcheckMux.Handle(HealthCheckPath, app.RecoverPanic(app.EnableTelemetry(healthcheckRouter)))

	// Combines the healthcheck endpoint with the rest of the routes
	// Apply middleware to appMux which contains the API routes
	combinedMux := http.NewServeMux()
	combinedMux.Handle(HealthCheckPath, healthcheckMux)
	combinedMux.Handle("/", app.RecoverPanic(app.EnableTelemetry(app.EnableCORS(app.InjectRequestIdentity(appMux)))))

	return combinedMux
}
