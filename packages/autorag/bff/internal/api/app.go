package api

import (
	"bytes"
	"context"
	"crypto/x509"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"path"
	"regexp"
	"strings"
	"time"

	k8s "github.com/opendatahub-io/autorag-library/bff/internal/integrations/kubernetes"
	maas "github.com/opendatahub-io/autorag-library/bff/internal/integrations/maas"
	kubernetes "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/kubernetes"
	pipelines "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/pipelines"
	s3 "github.com/opendatahub-io/odh-dashboard/packages/autox-core/services/s3"
	k8sclient "k8s.io/client-go/kubernetes"
	"k8s.io/client-go/rest"

	helper "github.com/opendatahub-io/autorag-library/bff/internal/helpers"

	"github.com/opendatahub-io/autorag-library/bff/internal/config"
	"github.com/opendatahub-io/autorag-library/bff/internal/constants"
	"github.com/opendatahub-io/autorag-library/bff/internal/fake"
	"github.com/opendatahub-io/autorag-library/bff/internal/repositories"

	"github.com/julienschmidt/httprouter"
)

const (
	Version                  = "1.0.0"
	PathPrefix               = "/autorag"
	ApiPathPrefix            = "/api/v1"
	HealthCheckPath          = "/healthcheck"
	UserPath                 = ApiPathPrefix + "/user"
	NamespacePath            = ApiPathPrefix + "/namespaces"
	SecretsPath              = ApiPathPrefix + "/secrets"
	SecretPath               = ApiPathPrefix + "/secret/:name"
	S3FilePath               = ApiPathPrefix + "/s3/files/:key"
	S3FilesPath              = ApiPathPrefix + "/s3/files"
	MaaSModelsPath           = ApiPathPrefix + "/maas/models"
	MaaSSubscriptionsPath    = ApiPathPrefix + "/maas/subscriptions"
	PipelineRunsPath         = ApiPathPrefix + "/pipeline-runs"
	IndexingPipelineRunsPath = ApiPathPrefix + "/indexing-pipeline-runs"
	ManagedPipelinesListPath = ApiPathPrefix + "/managed-pipelines"
	ManagedPipelinesPath     = ApiPathPrefix + "/managed-pipelines/enable"
	PipelineServerStatusPath = ApiPathPrefix + "/pipeline-server/status"
)

var hashPattern = regexp.MustCompile(`[.\-][0-9a-f]{8,}`)
var staticAssetPattern = regexp.MustCompile(`(?i)\.(woff2?|ttf|eot|png|jpe?g|gif|svg|ico|webp|avif|bmp)$`)

var getKubeconfig = helper.GetKubeconfig
var newK8sClientset = func(restCfg *rest.Config) (k8sclient.Interface, error) {
	return k8sclient.NewForConfig(restCfg)
}
var newPortForwardManager = k8s.NewPortForwardManager
var newInClusterK8sClient = k8s.NewInClusterClient

func shouldConfigureMaaSGatewayResolver(cfg config.EnvConfig) bool {
	return cfg.PodNamespace != "" ||
		cfg.BFFMaaSServiceName != "" ||
		strings.TrimSpace(cfg.BFFMaaSDevURL) != ""
}

func initPortForwardManager(cfg config.EnvConfig, logger *slog.Logger) *k8s.PortForwardManager {
	if !cfg.DevMode || cfg.MockK8sClient {
		return nil
	}

	restCfg, err := getKubeconfig()
	if err != nil {
		logger.Warn("could not initialize dynamic port-forwarding", "error", err)
		return nil
	}
	clientset, err := newK8sClientset(restCfg)
	if err != nil {
		logger.Warn("could not initialize dynamic port-forwarding", "error", err)
		return nil
	}
	logger.Info("dynamic port-forwarding enabled — in-cluster URLs will be forwarded to localhost")
	return newPortForwardManager(restCfg, clientset, logger)
}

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
	config config.EnvConfig
	logger *slog.Logger
	// k8sService provides business logic for Kubernetes operations using autox-core
	k8sService kubernetes.Service
	// rootCAs used for outbound TLS connections to Client Service
	rootCAs *x509.CertPool
	// portForwardManager manages on-demand port-forwards for local dev (nil in production)
	portForwardManager *k8s.PortForwardManager
	// routerCACancel stops the background refresh of the installation router CA.
	routerCACancel context.CancelFunc

	// Handler-composition middleware (namespace extraction, RBAC)
	mw *Middleware

	// Per-domain handler groups
	healthcheck *HealthcheckHandler
	k8s         *K8sHandler
	s3          *S3Handler
	pipelines   *PipelinesHandler
	maas        *MaaSHandler
	responses   *ResponsesHandler
}

func NewApp(cfg config.EnvConfig, logger *slog.Logger) (*App, error) {
	if err := cfg.Validate(); err != nil {
		return nil, err
	}
	logger.Debug("Initializing app with config", slog.Any("config", cfg))
	var err error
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

	// Synchronize the OpenShift router CA when the installation exposes a
	// configured gateway domain. The source Secret is read with the AutoRAG
	// service account; public MaaS endpoints remain usable if synchronization
	// is unavailable, while private gateway TLS fails closed until trust exists.
	// Synchronization is intentionally asynchronous so a missing Kubernetes API
	// or router Secret cannot block BFF startup; private calls may be temporarily
	// unavailable while the first refresh completes.
	var routerCACancel context.CancelFunc
	var routerCARefreshEnabled bool
	var maasRootCAPool *maas.DynamicRootCAPool
	if cfg.GatewayDomain != "" && cfg.PodNamespace != "" {
		routerCARefreshEnabled = true
		rootCAs = ensureRootCAPool(rootCAs)
		maasRootCAPool = maas.NewDynamicRootCAPool(rootCAs)
	}

	// LOCAL DEVELOPMENT ONLY: Enable dynamic port-forwarding when DevMode is true
	// and a real K8s client is in use. This rewrites in-cluster service URLs
	// (*.svc.cluster.local) to localhost via SPDY tunnels, eliminating the need
	// for manual oc port-forward commands and /etc/hosts entries.
	// Production deployments never set DevMode, so pfManager stays nil and all
	// ForwardURL call sites in the middleware are no-ops.
	// Uses the BFF's own kubeconfig credentials (not per-request user tokens)
	// since port-forwards are long-lived and shared across requests.
	pfManager := initPortForwardManager(cfg, logger)

	// Create autox-core Kubernetes client and service.
	var k8sClient kubernetes.Client
	if cfg.MockK8sClient {
		k8sClient = &fake.K8sClient{}
	} else {
		if cfg.AuthMethod == config.AuthMethodUser {
			k8sClient, err = kubernetes.NewDefaultTokenClient()
		} else {
			k8sClient, err = kubernetes.NewDefaultInternalClient()
		}
		if err != nil {
			return nil, fmt.Errorf("failed to create Kubernetes client: %w", err)
		}
	}
	k8sService := kubernetes.NewService(kubernetes.ServiceConfig{Logger: logger}, k8sClient)

	// Create autox-core Pipelines client and service.
	var pipelinesClient pipelines.Client
	if cfg.MockPipelineServerClient {
		pipelinesClient = fake.NewPipelinesClient()
	} else {
		pipelinesCfg := pipelines.ClientConfig{
			InsecureSkipVerify: cfg.InsecureSkipVerify,
			RootCAs:            rootCAs,
		}
		if pfManager != nil {
			pipelinesCfg.WrapTransport = k8s.PortForwardWrapTransport(pfManager, logger)
		}
		pipelinesClient = pipelines.NewDefaultClient(pipelinesCfg)
	}
	pipelinesService := pipelines.NewService(pipelines.ServiceConfig{
		Logger: logger,
	}, pipelinesClient, k8sService)

	// Initialize autox-core S3 client and service.
	const envAllowUnresolvedS3Endpoints = "ALLOW_UNRESOLVED_S3_ENDPOINTS"
	allowUnresolvedS3 := os.Getenv(envAllowUnresolvedS3Endpoints) == "true"
	if !cfg.DevMode && allowUnresolvedS3 {
		return nil, fmt.Errorf("ALLOW_UNRESOLVED_S3_ENDPOINTS is set but DevMode is false — this weakens SSRF protection and must not be used in production")
	}
	var s3Client s3.Client
	if cfg.MockS3Client {
		s3Client = fake.NewS3Client()
	} else {
		s3ClientCfg := s3.ClientConfig{
			RootCAs:                   rootCAs,
			InsecureSkipVerify:        cfg.InsecureSkipVerify,
			AllowUnresolvableEndpoint: cfg.DevMode && allowUnresolvedS3,
		}
		if pfManager != nil {
			s3ClientCfg.WrapTransport = k8s.PortForwardWrapTransport(pfManager, logger)
		}
		s3Client = s3.NewDefaultClient(s3ClientCfg)
	}
	s3Service := s3.NewService(s3.ServiceConfig{Logger: logger}, s3Client)

	var maasClient maas.MaaSClientInterface
	maasConnectionConfig := maas.ServiceConnectionConfig{
		ServiceName:        cfg.BFFMaaSServiceName,
		ServicePort:        cfg.BFFMaaSServicePort,
		Namespace:          cfg.PodNamespace,
		TLSEnabled:         cfg.BFFMaaSTLSEnabled,
		DevOverrideURL:     cfg.BFFMaaSDevURL,
		InsecureSkipVerify: cfg.InsecureSkipVerify,
		AuthTokenHeader:    cfg.BFFMaaSAuthTokenHeader,
		AuthTokenPrefix:    cfg.BFFMaaSAuthTokenPrefix,
		RootCAs:            rootCAs,
	}
	if maasRootCAPool != nil {
		maasConnectionConfig.RootCAPool = maasRootCAPool.Current
	}
	if pfManager != nil {
		maasConnectionConfig.WrapTransport = k8s.PortForwardWrapTransport(pfManager, logger)
	}
	maasHTTPClient := maas.NewDefaultHTTPClient(maasConnectionConfig.ClientConfig())
	if cfg.MockMaaSClient {
		maasClient = &fake.MaaSClient{}
	} else {
		maasClient = maas.NewMaaSClient(maasHTTPClient)
	}

	var maasBFFClient maas.MaaSBFFClientInterface
	if cfg.MockMaaSClient {
		maasBFFClient = &fake.MaaSBFFClient{}
	} else {
		bffConfig := maasConnectionConfig.BFFClientConfig()
		bffConfig.RootCAPool = rootCAPoolProvider(maasRootCAPool)
		maasBFFClient = maas.NewMaaSBFFClient(bffConfig)
	}

	var gatewayResolver maas.GatewayHostResolver
	// Local override mode has no downward-API namespace, but still needs the
	// resolver so private MaaS gateway origins can be discovered and trusted.
	if cfg.MockMaaSClient {
		// The mock MaaS BFF advertises a subscription, so mock runs need the
		// same resolver dependency as production subscription preparation.
		gatewayResolver = &fake.GatewayHostResolver{
			Origin: maas.MaaSOrigin{Host: "maas.example.com", Port: "443"},
		}
	} else if shouldConfigureMaaSGatewayResolver(cfg) {
		gatewayConfig := maasConnectionConfig.GatewayResolverConfig()
		gatewayConfig.RootCAPool = rootCAPoolProvider(maasRootCAPool)
		gatewayResolver = maas.NewCachedGatewayHostResolver(maas.NewHTTPGatewayHostResolver(gatewayConfig))
	}

	maasRepository := repositories.NewMaaSRepositoryWithBFF(
		logger,
		maasClient,
		k8sService,
		gatewayResolver,
		maasBFFClient,
	)
	maasConnection := maasRepository.MaaSConnectionService()

	// The Responses repository uses the same configured MaaS transport as discovery.
	responsesFactory := maas.NewClientFactoryWithHTTPClient(maasHTTPClient)
	if cfg.MockMaaSClient {
		responsesFactory = func(string, string) (*maas.Client, error) {
			return nil, errors.New("MaaS Responses are unavailable with the mock MaaS client")
		}
	}
	var responsesRepo *repositories.ResponsesRepository
	if pfManager != nil {
		responsesRepo = repositories.NewResponsesRepositoryWithMaaSConnectionService(
			logger,
			k8sService,
			responsesFactory,
			gatewayResolver,
			maasConnection,
			pfManager,
		)
	} else {
		responsesRepo = repositories.NewResponsesRepositoryWithMaaSConnectionService(
			logger,
			k8sService,
			responsesFactory,
			gatewayResolver,
			maasConnection,
		)
	}
	if routerCARefreshEnabled {
		routerCACancel = startRouterCARefresh(cfg.PodNamespace, maasRootCAPool, logger)
	}

	app := &App{
		config:             cfg,
		logger:             logger,
		k8sService:         k8sService,
		rootCAs:            rootCAs,
		portForwardManager: pfManager,
		routerCACancel:     routerCACancel,
		mw: &Middleware{
			logger:     logger,
			config:     cfg,
			k8sService: k8sService,
		},
		healthcheck: &HealthcheckHandler{
			logger: logger,
			repo:   repositories.NewHealthCheckRepository(),
		},
		k8s: &K8sHandler{
			logger:     logger,
			k8sService: k8sService,
			repo:       repositories.NewK8sRepository(),
		},
		s3: &S3Handler{
			logger: logger,
			repo:   repositories.NewS3Repository(logger, s3Service, k8sService, pipelinesService),
		},
		pipelines: &PipelinesHandler{
			logger: logger,
			repo: repositories.NewPipelinesRepository(logger, pipelinesService, repositories.PipelinesRepositoryConfig{
				AutoRAGPipelineName:    cfg.AutoRAGPipelineNamePrefix,
				IndexingPipelineName:   cfg.IndexingPipelineNamePrefix,
				DefaultPipelineVersion: cfg.PipelineVersionSuffix,
				MaaSConnection:         maasConnection,
			}),
		},
		maas: &MaaSHandler{
			logger: logger,
			repo:   maasRepository,
		},
		responses: &ResponsesHandler{
			logger: logger,
			repo:   responsesRepo,
		},
	}
	return app, nil
}

func ensureRootCAPool(rootCAs *x509.CertPool) *x509.CertPool {
	if rootCAs == nil {
		if systemPool, err := x509.SystemCertPool(); err == nil && systemPool != nil {
			rootCAs = systemPool
		} else {
			rootCAs = x509.NewCertPool()
		}
	}
	return rootCAs
}

const (
	routerCARefreshInterval = 5 * time.Minute
)

var routerCAInitialRetryDelays = []time.Duration{
	time.Second,
	2 * time.Second,
	4 * time.Second,
	8 * time.Second,
	16 * time.Second,
	30 * time.Second,
}

func rootCAPoolProvider(pool *maas.DynamicRootCAPool) func() *x509.CertPool {
	if pool == nil {
		return nil
	}
	return pool.Current
}

func syncRouterCAOnce(
	ctx context.Context,
	namespace string,
	client k8sclient.Interface,
	logger *slog.Logger,
) []byte {
	syncContext, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()

	certificate, syncErr := k8s.SyncRouterCABundle(syncContext, client, namespace)
	if syncErr != nil {
		logger.Warn("router CA ConfigMap synchronization failed", "error", syncErr)
	}
	if len(certificate) == 0 {
		return nil
	}
	return certificate
}

func startRouterCARefresh(
	namespace string,
	rootCAPool *maas.DynamicRootCAPool,
	logger *slog.Logger,
) context.CancelFunc {
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		lastCertificate := []byte(nil)
		refresh := func() bool {
			if ctx.Err() != nil {
				return false
			}
			client, clientErr := newInClusterK8sClient()
			if clientErr != nil {
				logger.Warn("router CA refresh unavailable", "error", clientErr)
				return false
			}
			certificate := syncRouterCAOnce(ctx, namespace, client, logger)
			if ctx.Err() != nil || len(certificate) == 0 {
				return false
			}
			if bytes.Equal(lastCertificate, certificate) {
				return len(lastCertificate) > 0
			}
			if updateErr := rootCAPool.Update(certificate); updateErr != nil {
				logger.Warn("router CA could not be added to MaaS trust", "error", updateErr)
				return false
			}
			lastCertificate = append(lastCertificate[:0], certificate...)
			return true
		}

		retryRouterCARefresh(ctx, refresh, routerCAInitialRetryDelays)
		ticker := time.NewTicker(routerCARefreshInterval)
		defer ticker.Stop()

		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				refresh()
			}
		}
	}()
	return func() {
		cancel()
		<-done
	}
}

func retryRouterCARefresh(ctx context.Context, refresh func() bool, delays []time.Duration) bool {
	if refresh() {
		return true
	}
	for _, delay := range delays {
		timer := time.NewTimer(delay)
		select {
		case <-ctx.Done():
			if !timer.Stop() {
				select {
				case <-timer.C:
				default:
				}
			}
			return false
		case <-timer.C:
		}
		if refresh() {
			return true
		}
	}
	return false
}

func (app *App) Shutdown() error {
	app.logger.Info("shutting down app...")
	if app.routerCACancel != nil {
		app.routerCACancel()
	}
	if app.portForwardManager != nil {
		app.portForwardManager.Close()
	}
	return nil
}

func (app *App) Routes() http.Handler {
	// Router for /api/v1/*
	apiRouter := httprouter.New()

	apiRouter.NotFound = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		notFoundResponse(app.logger, w, r)
	})
	apiRouter.MethodNotAllowed = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		methodNotAllowedResponse(app.logger, w, r)
	})

	// Minimal Kubernetes-backed starter endpoints
	apiRouter.GET(UserPath, app.k8s.UserHandler)
	apiRouter.GET(NamespacePath, app.k8s.GetNamespacesHandler)

	// Secrets
	apiRouter.GET(SecretsPath, app.mw.AttachNamespace(app.k8s.GetSecretsHandler))
	apiRouter.GET(SecretPath, app.mw.AttachNamespace(app.k8s.GetSecretHandler))

	// Pipeline Runs API endpoints (pipeline server is auto-discovered)
	apiRouter.GET(PipelineRunsPath+"/:runId", app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.PipelineRunHandler)))
	apiRouter.GET(PipelineRunsPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.PipelineRunsHandler)))
	apiRouter.POST(PipelineRunsPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.CreatePipelineRunHandler)))
	apiRouter.POST(PipelineRunsPath+"/:runId/terminate", app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.TerminatePipelineRunHandler)))
	apiRouter.POST(PipelineRunsPath+"/:runId/retry", app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.RetryPipelineRunHandler)))
	apiRouter.DELETE(PipelineRunsPath+"/:runId", app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.DeletePipelineRunHandler)))

	// Indexing pipeline runs
	apiRouter.POST(IndexingPipelineRunsPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.CreateIndexingPipelineRunHandler)))

	// S3 operations — credentials resolved from explicit secretName query parameter.
	apiRouter.GET(S3FilePath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.s3.GetS3FileHandler)))
	apiRouter.GET(S3FilesPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.s3.GetS3FilesHandler)))
	// POST /s3/files/:key: secretName is required; there is no DSPA fallback.
	apiRouter.POST(S3FilePath, app.mw.AttachNamespace(app.s3.rejectDeclaredOversizedS3Post(app.mw.RequireAccessToService(app.s3.PostS3FileHandler))))

	apiRouter.GET(MaaSModelsPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.maas.MaaSModelsHandler)))
	apiRouter.GET(MaaSSubscriptionsPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.maas.MaaSSubscriptionsHandler)))

	// Managed pipelines — list discovered pipelines / enable AutoRAG pipeline definitions on an existing DSPA
	apiRouter.GET(ManagedPipelinesListPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.ListManagedPipelinesHandler)))
	apiRouter.POST(ManagedPipelinesPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.EnableManagedPipelinesHandler)))
	apiRouter.GET(PipelineServerStatusPath, app.mw.AttachNamespace(app.mw.RequireAccessToService(app.pipelines.PipelineServerStatusHandler)))

	// RAG responses — vector search + MaaS generation
	apiRouter.POST(ApiPathPrefix+"/responses", app.mw.AttachNamespace(app.mw.RequireAccessToService(app.responses.HandleResponsesEndpoint)))

	// App Router
	appMux := http.NewServeMux()

	// Create identity extractor based on auth method
	var identityExtractor kubernetes.IdentityExtractor
	switch app.config.AuthMethod {
	case config.AuthMethodDisabled:
		identityExtractor = &fake.IdentityExtractor{}
	case config.AuthMethodInternal:
		identityExtractor = &kubernetes.KubeflowHeaderExtractor{
			UserIDHeader:     constants.KubeflowUserIDHeader,
			UserGroupsHeader: constants.KubeflowUserGroupsIdHeader,
		}
	case config.AuthMethodUser:
		identityExtractor = &kubernetes.TokenHeaderExtractor{
			Header: app.config.AuthTokenHeader,
			Prefix: app.config.AuthTokenPrefix,
		}
	}

	// Create identity middleware using autox-core — applied to API routes only
	injectRequestIdentity := kubernetes.InjectRequestIdentity(kubernetes.InjectRequestIdentityConfig{
		Extractor: identityExtractor,
		OnError: func(w http.ResponseWriter, r *http.Request, err error) {
			badRequestResponse(app.logger, w, r, err.Error())
		},
		ContextKey: constants.RequestIdentityKey,
	})

	// handler for api calls — preserveRawPath ensures percent-encoded path parameters
	// (e.g., S3 keys containing %2F) are forwarded to the router without decoding,
	// so :key matches the full encoded segment rather than splitting on /.
	authedAPI := injectRequestIdentity(preserveRawPath(apiRouter))
	appMux.Handle(ApiPathPrefix+"/", authedAPI)
	appMux.Handle(PathPrefix+ApiPathPrefix+"/", http.StripPrefix(PathPrefix, authedAPI))

	// file server for the frontend files and SPA routes (no auth required)
	staticDir := http.Dir(app.config.StaticAssetsDir)
	fileServer := http.FileServer(staticDir)
	appMux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		ctxLogger := helper.GetContextLoggerFromReq(r)
		// Check if the requested file exists
		if f, err := staticDir.Open(r.URL.Path); err == nil {
			f.Close()
			ctxLogger.Debug("Serving static file", slog.String("path", r.URL.Path))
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
	healthcheckRouter.GET(HealthCheckPath, app.healthcheck.HealthcheckHandler)
	healthcheckMux.Handle(HealthCheckPath, app.RecoverPanic(app.EnableTelemetry(healthcheckRouter)))

	// Combines the healthcheck endpoint with the rest of the routes
	combinedMux := http.NewServeMux()
	combinedMux.Handle(HealthCheckPath, healthcheckMux)
	combinedMux.Handle("/", app.RecoverPanic(app.EnableTelemetry(app.EnableCORS(appMux))))

	return combinedMux
}
