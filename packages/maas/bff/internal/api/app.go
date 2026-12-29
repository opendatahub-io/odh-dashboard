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
	"sync"

	"k8s.io/client-go/dynamic"
	"k8s.io/client-go/kubernetes"
	"sigs.k8s.io/controller-runtime/pkg/envtest"

	"github.com/opendatahub-io/maas-library/bff/internal/constants"
	k8s "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes"
	k8mocks "github.com/opendatahub-io/maas-library/bff/internal/integrations/kubernetes/k8mocks"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/maas/tenantdiscovery"
	"github.com/opendatahub-io/maas-library/bff/internal/integrations/modelserving"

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
	// maasApiURL holds the discovered or configured MaaS API base URL (may be empty while retrying).
	maasApiURL *helper.MaasApiURLHolder
	// tenantDiscoveryConfig is the configuration before MaaS API URL discovery mutates it.
	tenantDiscoveryConfig config.EnvConfig
	// tenantDiscoveryClient proxies caller-token tenant-list requests without caching.
	tenantDiscoveryClientMu sync.RWMutex
	tenantDiscoveryClient   tenantdiscovery.APIClient
	// tenantCache is shared across requests and is populated with the
	// dashboard SA token, never a caller token.
	tenantCacheMu sync.RWMutex
	tenantCache   *tenantdiscovery.TenantCache
	// tenantCacheCancel stops the shared tenant cache polling loop.
	tenantCacheCancel  context.CancelFunc
	modelServingClient modelserving.GatewayClient
	// discoveryCancel stops the background maas-api discovery retry loop.
	discoveryCancel context.CancelFunc
}

type discoverMaasAPIURLFunc func(context.Context, config.EnvConfig, *slog.Logger, *x509.CertPool) (helper.MaasApiDiscoveryResult, error)
type newTenantDiscoveryClientFunc func(context.Context, config.EnvConfig, *slog.Logger, *x509.CertPool) (tenantdiscovery.APIClient, error)

func NewApp(cfg config.EnvConfig, logger *slog.Logger) (*App, error) {
	return newApp(cfg, logger, helper.DiscoverMaasApiURL, helper.NewTenantDiscoveryClient)
}

func newApp(
	cfg config.EnvConfig,
	logger *slog.Logger,
	discoverMaasAPIURL discoverMaasAPIURLFunc,
	newTenantDiscoveryClient newTenantDiscoveryClientFunc,
) (*App, error) {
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
	var tenantDiscoveryClient tenantdiscovery.APIClient
	var tenantDiscoveryErr error
	var tenantCacheClient tenantdiscovery.APIClient
	var modelServingClient modelserving.GatewayClient
	tenantDiscoveryConfig := cfg
	startupTenantFetch := tenantdiscovery.StartupTenantFetch{}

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
	if err != nil {
		return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
	}

	if cfg.MockHTTPClient {
		maasFakeServer = maas.CreateMaasFakeServer()
		logger.Info("MaaS Fake API Server is running", "url", maasFakeServer.URL)
		cfg.MaasApiUrl = maasFakeServer.URL
		maasApiURL.Set(cfg.MaasApiUrl)
		tenantDiscoveryClient, tenantDiscoveryErr = tenantdiscovery.NewMaasTenantDiscoveryAPIClient(maasFakeServer.URL, rootCAs, cfg.DevMode && cfg.InsecureSkipVerify)
		tenantCacheClient = tenantDiscoveryClient
	} else if cfg.MaasApiUrl != "" {
		maasApiURL.Set(cfg.MaasApiUrl)
	} else {
		discoverCtx, discoverCancel := context.WithTimeout(context.Background(), helper.MaasDiscoveryAttemptTimeout)
		discovered, discoverErr := discoverMaasAPIURL(discoverCtx, cfg, logger, rootCAs)
		discoverCancel()
		startupTenantFetch.Attempted = true
		if discovered.TenantDiscoveryURL != "" {
			tenantDiscoveryConfig.MaasApiInternalUrl = discovered.TenantDiscoveryURL
		}
		startupTenantFetch.Tenants = discovered.Tenants
		startupTenantFetch.Err = discoverErr
		if discoverErr != nil {
			logger.Warn("Failed to discover MaaS API URL via /v1/tenants; starting in degraded mode and retrying in background",
				"error", discoverErr)
			startDiscoveryRetry = true
		} else {
			cfg.MaasApiUrl = discovered.MaasApiURL
			maasApiURL.Set(discovered.MaasApiURL)
		}
	}

	if !cfg.MockHTTPClient && (tenantDiscoveryConfig.MaasApiUrl != "" || tenantDiscoveryConfig.MaasApiInternalUrl != "" || tenantDiscoveryConfig.MaasApiNamespace != "") {
		tenantDiscoveryCtx, tenantDiscoveryCancel := context.WithTimeout(context.Background(), helper.MaasDiscoveryAttemptTimeout)
		tenantDiscoveryClient, tenantDiscoveryErr = newTenantDiscoveryClient(tenantDiscoveryCtx, tenantDiscoveryConfig, logger, rootCAs)
		tenantDiscoveryCancel()
		if tenantDiscoveryErr != nil {
			logger.Warn("Failed to initialize tenant discovery client; /api/v1/tenants will return unavailable",
				"error", tenantDiscoveryErr)
			tenantDiscoveryClient = nil
		}
	} else if tenantDiscoveryErr != nil {
		return nil, fmt.Errorf("failed to create tenant discovery client: %w", tenantDiscoveryErr)
	}

	modelServingURL := strings.TrimSpace(cfg.ModelServingApiUrl)
	if modelServingURL == "" {
		if namespace := strings.TrimSpace(os.Getenv("POD_NAMESPACE")); namespace != "" {
			modelServingURL = "https://model-serving-api." + namespace + ".svc.cluster.local:443"
		} else if cfg.DevMode {
			modelServingURL = "https://localhost:8443"
		}
	}
	if modelServingURL != "" {
		modelServingClient, err = modelserving.NewHTTPGatewayClient(
			modelServingURL,
			rootCAs,
			cfg.DevMode,
			cfg.DevMode && cfg.InsecureSkipVerify,
		)
		if err != nil {
			return nil, fmt.Errorf("failed to create model-serving-api client: %w", err)
		}
	}

	if !cfg.MockHTTPClient {
		cacheClientCtx, cacheClientCancel := context.WithTimeout(context.Background(), helper.MaasDiscoveryAttemptTimeout)
		cacheClient, cacheClientErr := helper.NewTenantDiscoveryCacheClient(cacheClientCtx, tenantDiscoveryConfig, logger, rootCAs)
		cacheClientCancel()
		if cacheClientErr != nil {
			logger.Warn("Failed to initialize internal tenant discovery cache client; tenant-specific gateway resolution will use the default gateway",
				"error", cacheClientErr)
		} else {
			tenantCacheClient = cacheClient
		}
	}

	var tenantCache *tenantdiscovery.TenantCache
	var tenantCacheCancel context.CancelFunc
	if tenantCacheClient != nil {
		tenantCache = tenantdiscovery.NewTenantCache(tenantCacheClient, tenantBearerTokenProvider(cfg), logger)
		tenantCacheCtx, cancel := context.WithCancel(context.Background())
		tenantCacheCancel = cancel
		tenantCache.Start(tenantCacheCtx, startupTenantFetch)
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
		maasApiURL:              maasApiURL,
		tenantDiscoveryClient:   tenantDiscoveryClient,
		tenantDiscoveryConfig:   tenantDiscoveryConfig,
		tenantCache:             tenantCache,
		tenantCacheCancel:       tenantCacheCancel,
		modelServingClient:      modelServingClient,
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
			app.wireTenantDiscoveryURL,
			nil,
		)
	}

	return app, nil
}

// wireMaasApiURL configures repositories and marks the MaaS API URL ready once discovery succeeds.
func (app *App) wireMaasApiURL(discovery helper.MaasApiDiscoveryResult) error {
	if err := app.wireTenantDiscoveryURL(discovery.TenantDiscoveryURL); err != nil {
		return err
	}

	if app.repositories.APIKeys != nil {
		if err := app.repositories.APIKeys.SetMaasApiURL(discovery.MaasApiURL); err != nil {
			return fmt.Errorf("wire API keys repository: %w", err)
		}
	}
	if app.repositories.Models != nil {
		if err := app.repositories.Models.SetMaasApiURL(discovery.MaasApiURL); err != nil {
			return fmt.Errorf("wire models repository: %w", err)
		}
	}
	if app.maasApiURL != nil {
		app.maasApiURL.Set(discovery.MaasApiURL)
	}
	// Do not mutate app.config.MaasApiUrl from the discovery goroutine; readiness
	// is tracked via repository clients and maasApiURL holder.
	return nil
}

func (app *App) wireTenantDiscoveryURL(tenantDiscoveryURL string) error {
	clientCtx, cancel := context.WithTimeout(context.Background(), helper.MaasDiscoveryAttemptTimeout)
	defer cancel()
	endpointChanged := strings.TrimSpace(app.tenantDiscoveryConfig.MaasApiInternalUrl) != strings.TrimSpace(tenantDiscoveryURL)
	app.tenantDiscoveryConfig.MaasApiInternalUrl = tenantDiscoveryURL
	recoveredClient, clientErr := helper.NewTenantDiscoveryClient(clientCtx, app.tenantDiscoveryConfig, app.logger, app.rootCAs)
	if clientErr != nil {
		return fmt.Errorf("wire tenant discovery client: %w", clientErr)
	}

	app.setTenantDiscoveryClient(recoveredClient)
	if !endpointChanged && app.getTenantCache() != nil {
		return nil
	}

	cacheClient, cacheErr := helper.NewTenantDiscoveryCacheClient(clientCtx, app.tenantDiscoveryConfig, app.logger, app.rootCAs)
	if cacheErr != nil {
		return fmt.Errorf("wire tenant discovery cache client: %w", cacheErr)
	}
	if err := app.ensureTenantCache(cacheClient); err != nil {
		return fmt.Errorf("wire tenant discovery cache: %w", err)
	}
	return nil
}

func (app *App) ensureTenantCache(client tenantdiscovery.APIClient) error {
	if client == nil {
		return nil
	}
	if cache := app.getTenantCache(); cache != nil {
		cache.SetClient(client)
		return nil
	}

	cache := tenantdiscovery.NewTenantCache(client, tenantBearerTokenProvider(app.config), app.logger)
	cacheCtx, cancel := context.WithCancel(context.Background())
	cache.Start(cacheCtx, tenantdiscovery.StartupTenantFetch{})
	app.setTenantCache(cache, cancel)
	return nil
}

func tenantBearerTokenProvider(cfg config.EnvConfig) func() (string, error) {
	if cfg.MockHTTPClient {
		return func() (string, error) { return "mock-sa-token", nil }
	}
	return func() (string, error) {
		return helper.TenantDiscoveryBearerToken(cfg.DevMode)
	}
}

func (app *App) getTenantDiscoveryClient() tenantdiscovery.APIClient {
	app.tenantDiscoveryClientMu.RLock()
	defer app.tenantDiscoveryClientMu.RUnlock()
	return app.tenantDiscoveryClient
}

func (app *App) setTenantDiscoveryClient(client tenantdiscovery.APIClient) {
	app.tenantDiscoveryClientMu.Lock()
	defer app.tenantDiscoveryClientMu.Unlock()
	app.tenantDiscoveryClient = client
}

func (app *App) getTenantCache() *tenantdiscovery.TenantCache {
	app.tenantCacheMu.RLock()
	defer app.tenantCacheMu.RUnlock()
	return app.tenantCache
}

func (app *App) setTenantCache(cache *tenantdiscovery.TenantCache, cancel context.CancelFunc) {
	app.tenantCacheMu.Lock()
	defer app.tenantCacheMu.Unlock()
	app.tenantCache = cache
	app.tenantCacheCancel = cancel
}

func (app *App) getTenantCacheCancel() context.CancelFunc {
	app.tenantCacheMu.RLock()
	defer app.tenantCacheMu.RUnlock()
	return app.tenantCacheCancel
}

// requireMaasApiReady returns false and writes a 503 when maas-api clients are not yet configured.
func (app *App) requireMaasApiReady(w http.ResponseWriter, r *http.Request) bool {
	if maasRepositoriesReady(app.repositories) {
		return true
	}
	app.serviceUnavailableResponse(w, r, "maas-api is not available")
	return false
}

func (app *App) repositoriesForMaasAPIURL(maasAPIURL string) (*repositories.Repositories, error) {
	// The tenants of the fake MaaS API have gateway addresses that do not exist.
	if maasAPIURL == "" || app.config.MockHTTPClient {
		return app.repositories, nil
	}
	if app.repositories == nil || app.repositories.APIKeys == nil || app.repositories.Models == nil {
		return nil, fmt.Errorf("maas-api repositories are not initialized")
	}

	apiKeys, err := app.repositories.APIKeys.ForMaasAPIURL(maasAPIURL)
	if err != nil {
		return nil, err
	}
	models, err := app.repositories.Models.ForMaasAPIURL(maasAPIURL)
	if err != nil {
		return nil, err
	}

	requestRepositories := *app.repositories
	requestRepositories.APIKeys = apiKeys
	requestRepositories.Models = models
	return &requestRepositories, nil
}

func (app *App) requestRepositories(r *http.Request) *repositories.Repositories {
	if requestRepositories, ok := r.Context().Value(constants.RequestRepositoriesKey).(*repositories.Repositories); ok && requestRepositories != nil {
		return requestRepositories
	}
	return app.repositories
}

func maasRepositoriesReady(requestRepositories *repositories.Repositories) bool {
	return requestRepositories != nil &&
		requestRepositories.APIKeys != nil && requestRepositories.APIKeys.Ready() &&
		requestRepositories.Models != nil && requestRepositories.Models.Ready()
}

func (app *App) Shutdown() error {
	var testEnvStopErr error

	app.logger.Info("shutting down app...")
	if app.discoveryCancel != nil {
		app.discoveryCancel()
	}
	if tenantCacheCancel := app.getTenantCacheCancel(); tenantCacheCancel != nil {
		tenantCacheCancel()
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
	attachServiceTemplateHandlers(apiRouter, app)
	attachYamlHandlers(apiRouter, app)
	apiRouter.GET(constants.ApiPathPrefix+"/models", handlerWithMaasApi(app, ListModelsHandler))
	apiRouter.GET(constants.MaaSGatewayURLPath, handlerWithApp(app, GetMaaSGatewayURLHandler))
	apiRouter.GET(constants.GatewayListPath, handlerWithApp(app, GetGatewayListHandler))
	apiRouter.GET(constants.TenantsPath, handlerWithApp(app, GetTenantsHandler))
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
