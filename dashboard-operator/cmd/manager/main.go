package main

import (
	"context"
	"flag"
	"fmt"
	"os"
	"strings"

	routev1 "github.com/openshift/api/route/v1"
	corev1 "k8s.io/api/core/v1"
	apiextensionsv1 "k8s.io/apiextensions-apiserver/pkg/apis/apiextensions/v1"
	"k8s.io/apimachinery/pkg/runtime"
	utilruntime "k8s.io/apimachinery/pkg/util/runtime"
	clientgoscheme "k8s.io/client-go/kubernetes/scheme"
	ctrl "sigs.k8s.io/controller-runtime"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/healthz"
	"sigs.k8s.io/controller-runtime/pkg/log/zap"
	metricsserver "sigs.k8s.io/controller-runtime/pkg/metrics/server"
	ctrlwebhook "sigs.k8s.io/controller-runtime/pkg/webhook"
	gatewayv1 "sigs.k8s.io/gateway-api/apis/v1"

	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
	"github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/controller"
	pkgtls "github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/tls"
	"github.com/opendatahub-io/odh-dashboard/dashboard-operator/internal/webhook"
)

var scheme = runtime.NewScheme()

const (
	platformTypeEnv       = "ODH_PLATFORM_TYPE"
	modulePlatformTypeEnv = "ODH_MODULE_OPERATOR_PLATFORM_TYPE"
)

func init() {
	utilruntime.Must(clientgoscheme.AddToScheme(scheme))
	utilruntime.Must(v1alpha1.AddToScheme(scheme))
	utilruntime.Must(routev1.AddToScheme(scheme))
	utilruntime.Must(gatewayv1.Install(scheme))
	utilruntime.Must(apiextensionsv1.AddToScheme(scheme))
}

func main() {
	var (
		manifestsBasePath     string
		metricsAddr           string
		healthProbeAddr       string
		leaderElect           bool
		secureMetrics         bool
		operatorNamespace     string
		enableWebhook         bool
		webhookPort           int
		namespacedRBACWriters string
		enforceRBACConsent    bool
	)

	flag.StringVar(&manifestsBasePath, "manifests-base-path", "/opt/manifests/dashboard", "Base path for dashboard manifests")
	flag.StringVar(&metricsAddr, "metrics-bind-address", ":8443", "Address the metrics endpoint binds to")
	flag.StringVar(&healthProbeAddr, "health-probe-bind-address", ":8081", "Address the health probe endpoint binds to")
	flag.BoolVar(&leaderElect, "leader-elect", false, "Enable leader election for controller manager")
	flag.BoolVar(&secureMetrics, "secure-metrics", true, "Serve metrics over HTTPS using cert-manager certificates")
	flag.StringVar(&operatorNamespace, "namespace", "", "Namespace where the operator is deployed")
	flag.BoolVar(&enableWebhook, "enable-webhook", false, "Enable the validating webhook server (requires TLS certs)")
	flag.IntVar(&webhookPort, "webhook-port", 9443, "Port the webhook server binds to")
	flag.StringVar(&namespacedRBACWriters, "namespaced-rbac-writers", "", "Comma-separated usernames allowed to set namespaced RBAC target fields")
	flag.BoolVar(&enforceRBACConsent, "enforce-namespaced-rbac-consent", false, "Require explicit target namespace consent before granting namespaced RBAC")

	opts := zap.Options{Development: true}
	opts.BindFlags(flag.CommandLine)
	flag.Parse()
	writers := make([]string, 0)
	for _, writer := range strings.Split(namespacedRBACWriters, ",") {
		if writer = strings.TrimSpace(writer); writer != "" {
			writers = append(writers, writer)
		}
	}

	ctrl.SetLogger(zap.New(zap.UseFlagOptions(&opts)))
	setupLog := ctrl.Log.WithName("setup")
	if enforceRBACConsent && (!enableWebhook || len(writers) == 0) {
		setupLog.Error(fmt.Errorf("consent enforcement requires the webhook and at least one trusted writer"), "invalid namespaced RBAC configuration")
		os.Exit(1)
	}

	if operatorNamespace == "" {
		operatorNamespace = os.Getenv("OPERATOR_NAMESPACE")
	}
	if operatorNamespace == "" {
		setupLog.Error(fmt.Errorf("namespace is required"), "set --namespace flag or OPERATOR_NAMESPACE env var")
		os.Exit(1)
	}

	applicationsNamespace := os.Getenv("APPLICATIONS_NAMESPACE")
	if applicationsNamespace == "" {
		applicationsNamespace = operatorNamespace
	}

	restCfg := ctrl.GetConfigOrDie()

	tlsResult, err := pkgtls.Resolve(context.Background(), restCfg)
	if err != nil {
		setupLog.Error(err, "unable to resolve TLS configuration")
		os.Exit(1)
	}
	tlsOpts := tlsResult.TLSOpts

	metricsOpts := metricsserver.Options{BindAddress: metricsAddr}
	if secureMetrics {
		metricsOpts.SecureServing = true
		metricsOpts.CertDir = "/tmp/k8s-metrics-server/serving-certs"
		metricsOpts.TLSOpts = tlsOpts
	}
	mgrOpts := ctrl.Options{
		Scheme:                 scheme,
		NewCache:               controller.NewManagerCache(applicationsNamespace),
		Metrics:                metricsOpts,
		HealthProbeBindAddress: healthProbeAddr,
		LeaderElection:         leaderElect,
		LeaderElectionID:       "dashboard.components.platform.opendatahub.io",
		Client: client.Options{Cache: &client.CacheOptions{DisableFor: []client.Object{
			&corev1.ConfigMap{},
			&corev1.Secret{},
		}}},
	}
	if enableWebhook {
		mgrOpts.WebhookServer = ctrlwebhook.NewServer(ctrlwebhook.Options{
			Port:    webhookPort,
			TLSOpts: tlsOpts,
		})
	}

	mgr, err := ctrl.NewManager(restCfg, mgrOpts)
	if err != nil {
		setupLog.Error(err, "unable to create manager")
		os.Exit(1)
	}

	platform, err := cluster.DetectPlatform(
		context.Background(),
		mgr.GetAPIReader(),
		platformTypeOverride(os.Getenv(platformTypeEnv), os.Getenv(modulePlatformTypeEnv)),
		operatorNamespace,
	)
	if err != nil {
		setupLog.Error(err, "unable to detect platform")
		os.Exit(1)
	}
	setupLog.Info("Detected platform", "platform", platform)

	if err := controller.SetupWithManager(mgr, controller.Options{
		ManifestsBasePath:              manifestsBasePath,
		Platform:                       platform,
		Namespace:                      operatorNamespace,
		ApplicationsNamespace:          applicationsNamespace,
		NamespacedRBACAdmissionEnabled: enforceRBACConsent,
		NamespacedRBACWebhookEnabled:   enableWebhook,
	}); err != nil {
		setupLog.Error(err, "unable to create Dashboard controller")
		os.Exit(1)
	}

	if enableWebhook {
		serviceAccountName := os.Getenv("OPERATOR_SERVICE_ACCOUNT_NAME")
		if serviceAccountName == "" {
			serviceAccountName = "dashboard-operator"
		}
		controllerWriter := fmt.Sprintf("system:serviceaccount:%s:%s", operatorNamespace, serviceAccountName)
		mgr.GetWebhookServer().Register("/validate-dashboard", webhook.NewDashboardHandler(
			mgr.GetAPIReader(),
			writers,
			enforceRBACConsent,
			controllerWriter,
			operatorNamespace,
		))
		setupLog.Info("Registered Dashboard validation webhook", "path", "/validate-dashboard")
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
			Client:         mgr.GetClient(),
			InitialProfile: tlsResult.Profile,
			OnProfileChange: func(_ context.Context) {
				setupLog.Info("TLS profile changed, initiating shutdown to reload")
				cancel()
			},
		}
		if err := watcher.SetupWithManager(mgr); err != nil {
			cancel()
			setupLog.Error(err, "unable to set up TLS profile watcher")
			os.Exit(1)
		}
	}

	setupLog.Info("Starting manager")
	if err := mgr.Start(ctx); err != nil {
		cancel()
		setupLog.Error(err, "problem running manager")
		os.Exit(1)
	}
	cancel()
}

// platformTypeOverride preserves the explicit dashboard-operator override and
// accepts the platform orchestrator's XKS signal when that override is absent.
//
// TODO: ODH_MODULE_OPERATOR_PLATFORM_TYPE currently uses display-name values for
// ODH and RHOAI that do not match DetectPlatform's override vocabulary. Align
// the cross-operator platform contract before accepting non-XKS values here.
func platformTypeOverride(explicitPlatformType, modulePlatformType string) string {
	if explicitPlatformType != "" {
		return explicitPlatformType
	}
	if modulePlatformType == string(cluster.XKS) {
		return modulePlatformType
	}
	return ""
}
