/*
Copyright 2024.

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
*/

package main

import (
	"context"
	"crypto/tls"
	"flag"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"go.uber.org/zap/zapcore"
	istiov1 "istio.io/client-go/pkg/apis/networking/v1"
	corev1 "k8s.io/api/core/v1"
	"k8s.io/apimachinery/pkg/fields"
	"k8s.io/apimachinery/pkg/runtime"
	utilruntime "k8s.io/apimachinery/pkg/util/runtime"
	"k8s.io/client-go/kubernetes"
	clientgoscheme "k8s.io/client-go/kubernetes/scheme"

	// Import all Kubernetes client auth plugins (e.g. Azure, GCP, OIDC, etc.)
	// to ensure that exec-entrypoint and run can make use of them.
	_ "k8s.io/client-go/plugin/pkg/client/auth"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/cache"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/controller"
	"sigs.k8s.io/controller-runtime/pkg/healthz"
	"sigs.k8s.io/controller-runtime/pkg/log/zap"
	"sigs.k8s.io/controller-runtime/pkg/metrics/filters"
	metricsserver "sigs.k8s.io/controller-runtime/pkg/metrics/server"
	"sigs.k8s.io/controller-runtime/pkg/webhook"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"
	gatewayv1beta1 "sigs.k8s.io/gateway-api/apis/v1beta1"

	pkgtls "github.com/kubeflow/notebooks/workspaces/controller/pkg/tls"

	kubefloworgv1beta1 "github.com/kubeflow/notebooks/workspaces/controller/api/v1beta1"
	"github.com/kubeflow/notebooks/workspaces/controller/internal/config"
	controllerInternal "github.com/kubeflow/notebooks/workspaces/controller/internal/controller"
	"github.com/kubeflow/notebooks/workspaces/controller/internal/helper"
	webhookInternal "github.com/kubeflow/notebooks/workspaces/controller/internal/webhook"
	// +kubebuilder:scaffold:imports
)

// +kubebuilder:webhookconfiguration:mutating=false,name=workspaces-validating-webhook-configuration

var (
	scheme   = runtime.NewScheme()
	setupLog = ctrl.Log.WithName("setup")
)

func init() {
	utilruntime.Must(clientgoscheme.AddToScheme(scheme))

	utilruntime.Must(istiov1.AddToScheme(scheme))

	utilruntime.Must(gatewayv1.Install(scheme))
	utilruntime.Must(gatewayv1beta1.Install(scheme))

	utilruntime.Must(kubefloworgv1beta1.AddToScheme(scheme))
	// +kubebuilder:scaffold:scheme
}

func main() {
	var debugMode bool
	var metricsAddr string
	var enableLeaderElection bool
	var probeAddr string
	var secureMetrics bool
	var enableHTTP2 bool
	var maxConcurrentReconciles int

	// Define command line flags
	cfg := &config.EnvConfig{}

	flag.BoolVar(&debugMode, "debug-mode", getEnvAsBool("DEBUG_MODE", false),
		"Enable development mode. Increases logging verbosity.")
	flag.StringVar(&metricsAddr, "metrics-bind-address", ":8080", "The address the metric endpoint binds to.")
	flag.StringVar(&probeAddr, "health-probe-bind-address", ":8081", "The address the probe endpoint binds to.")
	flag.BoolVar(&enableLeaderElection, "leader-elect", false,
		"Enable leader election for controller manager. "+
			"Enabling this will ensure there is only one active controller manager.")
	flag.BoolVar(&secureMetrics, "metrics-secure", true,
		"If set the metrics endpoint is served securely")
	flag.BoolVar(&enableHTTP2, "enable-http2", false,
		"If set, HTTP/2 will be enabled for the metrics and webhook servers")
	flag.StringVar(&cfg.IstioGateway, "istio-gateway", getEnvAsStr("ISTIO_GATEWAY", ""),
		"The name of the Istio gateway to use")
	flag.StringVar(&cfg.IstioHosts, "istio-hosts", getEnvAsStr("ISTIO_HOSTS", "*"),
		"The hosts to use for the Istio VirtualService")
	flag.StringVar(&cfg.ClusterDomain, "cluster-domain", getEnvAsStr("CLUSTER_DOMAIN", "cluster.local"),
		"The domain to use for the Istio VirtualService")
	flag.BoolVar(&cfg.UseIstio, "use-istio", getEnvAsBool("USE_ISTIO", false),
		"If set, Istio will be used")
	flag.BoolVar(&cfg.UseKubeGateway, "use-kube-gateway", getEnvAsBool("USE_KUBE_GATEWAY", false),
		"If set, Kubernetes Gateway API will be used for workspace access")
	flag.StringVar(&cfg.KubeGatewayName, "kube-gateway-name", getEnvAsStr("KUBE_GATEWAY_NAME", "kubeflow-gateway"),
		"The name of the Kubernetes Gateway to use")
	flag.StringVar(&cfg.KubeGatewayNamespace, "kube-gateway-namespace", getEnvAsStr("KUBE_GATEWAY_NAMESPACE", "kubeflow"),
		"The namespace of the Kubernetes Gateway")
	flag.StringVar(&cfg.KubeRbacProxyImage, "kube-rbac-proxy-image", getEnvAsStr("KUBE_RBAC_PROXY_IMAGE", ""),
		"The image to use for the kube-rbac-proxy sidecar")
	flag.IntVar(&maxConcurrentReconciles, "max-concurrent-reconciles", getEnvAsInt("MAX_CONCURRENT_RECONCILES", 10),
		"The maximum number of Workspaces reconciled (and probed) concurrently. "+
			"Higher values prevent a slow activity probe from blocking other Workspaces' reconciliation.")
	flag.Float64Var(&cfg.ClientQPS, "client-qps", getEnvAsFloat64("CLIENT_QPS", 50),
		"QPS configuration passed to the Kubernetes API client (rest.Config).")
	flag.IntVar(&cfg.ClientBurst, "client-burst", getEnvAsInt("CLIENT_BURST", 100),
		"Maximum Burst configuration passed to the Kubernetes API client (rest.Config).")
	flag.BoolVar(&cfg.WatchWarningEvents, "watch-warning-events", getEnvAsBool("WATCH_WARNING_EVENTS", true),
		"Enable watching Kubernetes Warning Events for owned Pods and StatefulSets. "+
			"Disabling this stops the controller from caching every Warning Event in the cluster "+
			"(which is unbounded during an event storm), at the cost of Workspaces taking longer to "+
			"report an Error state. Warning Events are still reported in `status.stateMessage`.")

	// Get controller namespace (from service account file or POD_NAMESPACE env var)
	cfg.ControllerNamespace = getControllerNamespace("kubeflow-workspaces")

	opts := zap.Options{}
	opts.BindFlags(flag.CommandLine)
	flag.Parse()

	// Calculate the log level
	zapLogLevelSet := false
	flag.Visit(func(f *flag.Flag) {
		if f.Name == "zap-log-level" {
			zapLogLevelSet = true
		}
	})
	if debugMode && !zapLogLevelSet {
		opts.Level = zapcore.Level(-2)
	}

	// Initialize the logger
	ctrl.SetLogger(zap.New(zap.UseFlagOptions(&opts)))

	if cfg.UseIstio && cfg.UseKubeGateway {
		setupLog.Error(nil, "use-istio and use-kube-gateway cannot both be enabled")
		os.Exit(1)
	}
	if cfg.UseKubeGateway && cfg.KubeRbacProxyImage == "" {
		setupLog.Error(nil, "kube-rbac-proxy-image is required when use-kube-gateway is enabled")
		os.Exit(1)
	}

	// Log configuration values for debugging
	setupLog.Info("Configuration loaded",
		"UseIstio", cfg.UseIstio,
		"UseKubeGateway", cfg.UseKubeGateway,
		"KubeGatewayName", cfg.KubeGatewayName,
		"KubeGatewayNamespace", cfg.KubeGatewayNamespace,
		"ControllerNamespace", cfg.ControllerNamespace,
		"ClusterDomain", cfg.ClusterDomain,
		"IstioGateway", cfg.IstioGateway,
		"IstioHosts", cfg.IstioHosts,
		"KubeRbacProxyImage", sanitizeImageReference(cfg.KubeRbacProxyImage))

	restCfg := ctrl.GetConfigOrDie()
	// controller-runtime no longer supplies a default client-side rate limiter.
	restCfg.QPS = float32(cfg.ClientQPS)
	restCfg.Burst = cfg.ClientBurst
	tlsResult, err := pkgtls.Resolve(context.Background(), restCfg)
	if err != nil {
		setupLog.Error(err, "unable to resolve TLS configuration")
		os.Exit(1)
	}
	// The controller applies the cluster profile unconditionally to its webhook and
	// metrics servers, so a Custom profile that resolves to no usable ciphers/groups
	// cannot be honored — reject it rather than silently serve hardened defaults.
	// (Denied/transient reads are handled fail-open with watcher self-heal above.)
	if tlsResult.ProfileUnusable {
		setupLog.Error(nil, "cluster TLS profile resolved to no usable ciphers/groups; refusing to start with an unenforceable profile")
		os.Exit(1)
	}
	tlsOpts := tlsResult.TLSOpts
	if !enableHTTP2 {
		tlsOpts = append(tlsOpts, func(c *tls.Config) {
			setupLog.Info("disabling http/2")
			c.NextProtos = []string{"http/1.1"}
		})
	}

	webhookServer := webhook.NewServer(webhook.Options{
		Port:    9443,
		TLSOpts: tlsOpts,
	})

	// build the REST config and a clientset for the activity probe pod-exec subresource
	// (the controller-runtime cached client cannot perform exec, so we use a raw clientset)
	clientset, err := kubernetes.NewForConfig(restCfg)
	if err != nil {
		setupLog.Error(err, "unable to create Kubernetes clientset")
		os.Exit(1)
	}

	// build the client options for the manager
	clientOpts := client.Options{
		Cache: &client.CacheOptions{
			// Disable caching for ConfigMaps and Secrets as caching all of them can take a LOT of memory in a large cluster.
			// We create special caches that are filtered by label selectors (e.g. the image source ConfigMaps).
			// REFERENCE: https://github.com/kubernetes-sigs/controller-runtime/issues/244#issuecomment-2466564541
			DisableFor: []client.Object{
				&corev1.ConfigMap{},
				&corev1.Secret{},
			},
		},
		FieldOwner: helper.ControllerFieldOwner,
	}

	// build the cache options for the manager
	cacheOpts := cache.Options{}

	if cfg.WatchWarningEvents {
		//
		// TODO: create two separate caches for Warning events so that we can process less total events:
		//        1. Warning events with involvedObject.kind=Pod and involvedObject.apiVersion=v1
		//        2. Warning events with involvedObject.kind=StatefulSet and involvedObject.apiVersion=apps/v1
		//       NOTE: we will need to index each event by only involved objects of the correct
		//             type so we can list them efficiently
		//
		cacheOpts.ByObject = map[client.Object]cache.ByObject{
			&corev1.Event{}: {
				// Filter to only Warning type events.
				Field: fields.OneTermEqualSelector("type", corev1.EventTypeWarning),
				// Drop the parts of each Event we never read before it is stored in the cache.
				// This cache holds every Warning Event in the cluster (client-side predicates filter
				// event *delivery*, not cache *contents*), so shrinking each entry directly shrinks
				// the worst-case memory usage during an event storm.
				Transform: helper.StripEventForCache,
			},
		}
	} else {
		// The Event cache is cluster-wide and its size is bounded only by the API server's
		// `--event-ttl` (1 hour by default), so an event storm in ANY namespace can grow it without
		// limit. When warning event watching is disabled, we therefore avoid caching Events
		// entirely: no watch is registered (see `SetupWithManager`), no field index is registered
		// (see `SetupManagerFieldIndexers`), and reads are sent straight to the API server.
		// Workspace state is still derived from Warning Events, it just requires a reconcile to be
		// triggered by something other than the Event itself (e.g. a Pod update or a requeue).
		clientOpts.Cache.DisableFor = append(clientOpts.Cache.DisableFor, &corev1.Event{})
	}
	setupLog.Info("configured Warning Event watching", "enabled", cfg.WatchWarningEvents)

	mgr, err := ctrl.NewManager(restCfg, ctrl.Options{
		Scheme: scheme,
		Client: clientOpts,
		Cache:  cacheOpts,
		Metrics: metricsserver.Options{
			BindAddress:    metricsAddr,
			SecureServing:  secureMetrics,
			CertDir:        "/tmp/k8s-metrics-server/metrics-certs",
			TLSOpts:        tlsOpts,
			FilterProvider: filters.WithAuthenticationAndAuthorization,
		},
		WebhookServer:                 webhookServer,
		HealthProbeBindAddress:        probeAddr,
		LeaderElection:                enableLeaderElection,
		LeaderElectionID:              "kubeflow-workspaces-controller",
		LeaderElectionReleaseOnCancel: true,
	})
	if err != nil {
		setupLog.Error(err, "unable to start manager")
		os.Exit(1)
	}

	// setup field indexers on the manager cache. we use these indexes to efficiently
	// query the cache for things like which Workspaces are using a particular WorkspaceKind
	// NOTE: We use retry logic here because OpenShift uses bound service account tokens
	// (projected volumes) which may take a few seconds to become available after pod startup.
	// This is different from standard Kubernetes which uses pre-created token secrets.
	var indexerErr error
	maxRetries := 5
	for i := range maxRetries {
		indexerErr = helper.SetupManagerFieldIndexers(mgr, cfg)
		if indexerErr == nil {
			break
		}
		setupLog.Info("failed to setup field indexers, retrying...",
			"attempt", i+1, "maxRetries", maxRetries, "error", indexerErr)
		time.Sleep(time.Duration(i+1) * time.Second) // exponential-ish backoff: 1s, 2s, 3s, 4s, 5s
	}
	if indexerErr != nil {
		setupLog.Error(indexerErr, "unable to setup field indexers after retries")
		os.Exit(1)
	}

	if err = (&controllerInternal.WorkspaceReconciler{
		Client:    mgr.GetClient(),
		APIReader: mgr.GetAPIReader(),
		Scheme:    mgr.GetScheme(),
		Config:    cfg,
		PodExecutor: &helper.RemoteCommandExecutor{
			Clientset:  clientset,
			RestConfig: restCfg,
		},
	}).SetupWithManager(mgr, &controller.Options{
		RateLimiter: helper.BuildRateLimiter(),
		// allow multiple Workspaces to be reconciled (and probed) in parallel so that a
		// slow activity probe does not block other Workspaces' reconciliation
		MaxConcurrentReconciles: maxConcurrentReconciles,
	}); err != nil {
		setupLog.Error(err, "unable to create controller", "controller", "Workspace")
		os.Exit(1)
	}
	imageSourceCache, err := helper.BuildImageSourceConfigMapCache(mgr)
	if err != nil {
		setupLog.Error(err, "unable to build image source ConfigMap cache")
		os.Exit(1)
	}
	if err = (&controllerInternal.WorkspaceKindReconciler{
		Client:           mgr.GetClient(),
		Scheme:           mgr.GetScheme(),
		ImageSourceCache: imageSourceCache,
	}).SetupWithManager(mgr, &controller.Options{
		RateLimiter: helper.BuildRateLimiter(),
	}); err != nil {
		setupLog.Error(err, "unable to create controller", "controller", "WorkspaceKind")
		os.Exit(1)
	}
	// +kubebuilder:scaffold:builder

	if os.Getenv("ENABLE_WEBHOOKS") != "false" {
		if err = (&webhookInternal.WorkspaceValidator{
			Client: mgr.GetClient(),
			Scheme: mgr.GetScheme(),
		}).SetupWebhookWithManager(mgr); err != nil {
			setupLog.Error(err, "unable to create webhook", "webhook", "Workspace")
			os.Exit(1)
		}
	}
	if os.Getenv("ENABLE_WEBHOOKS") != "false" {
		if err = (&webhookInternal.WorkspaceKindValidator{
			Client: mgr.GetClient(),
			Scheme: mgr.GetScheme(),
		}).SetupWebhookWithManager(mgr); err != nil {
			setupLog.Error(err, "unable to create webhook", "webhook", "WorkspaceKind")
			os.Exit(1)
		}
	}

	if err := mgr.AddHealthzCheck("healthz", healthz.Ping); err != nil {
		setupLog.Error(err, "unable to set up health check")
		os.Exit(1)
	}
	if err := mgr.AddReadyzCheck("readyz", healthz.Ping); err != nil {
		setupLog.Error(err, "unable to set up ready check")
		os.Exit(1)
	}

	ctx, cancel := context.WithCancel(ctrl.SetupSignalHandler())

	if tlsResult.APIAvailable {
		watcher := &pkgtls.ProfileWatcher{
			Client:           mgr.GetClient(),
			InitialProfile:   tlsResult.Profile,
			InitialAdherence: tlsResult.Adherence,
			OnProfileChange: func(_ context.Context) error {
				setupLog.Info("TLS profile changed, initiating shutdown to reload")
				cancel()
				return nil
			},
		}
		if err := watcher.SetupWithManager(mgr); err != nil {
			cancel()
			setupLog.Error(err, "unable to set up TLS profile watcher")
			os.Exit(1)
		}
	}

	setupLog.Info("starting manager")
	if err := mgr.Start(ctx); err != nil {
		cancel()
		setupLog.Error(err, "problem running manager")
		os.Exit(1)
	}
	cancel()
}

func sanitizeImageReference(image string) string {
	if image == "" {
		return ""
	}
	parsed, err := url.Parse(image)
	if err != nil || parsed.User == nil {
		return image
	}
	parsed.User = url.UserPassword("REDACTED", "REDACTED")
	return parsed.String()
}

func getEnvAsStr(name string, defaultVal string) string {
	if value, exists := os.LookupEnv(name); exists {
		return value
	}
	return defaultVal
}

func getEnvAsBool(name string, defaultVal bool) bool {
	if value, exists := os.LookupEnv(name); exists {
		if boolValue, err := strconv.ParseBool(value); err == nil {
			return boolValue
		}
	}
	return defaultVal
}

// getControllerNamespace returns the namespace the controller is running in.
// It first checks the standard Kubernetes service account namespace file,
// then falls back to the POD_NAMESPACE environment variable.
func getControllerNamespace(defaultVal string) string {
	// First, try to read from the service account namespace file
	// This works in both OpenShift and standard Kubernetes
	const namespaceFile = "/var/run/secrets/kubernetes.io/serviceaccount/namespace"
	if data, err := os.ReadFile(namespaceFile); err == nil {
		if namespace := strings.TrimSpace(string(data)); namespace != "" {
			return namespace
		}
	}

	// Fallback to environment variable (useful for local development or custom setups)
	if value, exists := os.LookupEnv("POD_NAMESPACE"); exists {
		if namespace := strings.TrimSpace(value); namespace != "" {
			return namespace
		}
	}

	return defaultVal
}

func getEnvAsInt(name string, defaultVal int) int {
	if value, exists := os.LookupEnv(name); exists {
		if intValue, err := strconv.Atoi(value); err == nil {
			return intValue
		}
	}
	return defaultVal
}

func getEnvAsFloat64(name string, defaultVal float64) float64 {
	if value, exists := os.LookupEnv(name); exists {
		if floatValue, err := strconv.ParseFloat(value, 64); err == nil {
			return floatValue
		}
	}
	return defaultVal
}
