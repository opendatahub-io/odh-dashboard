package controller

import (
	"context"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
	corev1 "k8s.io/api/core/v1"
	apierrors "k8s.io/apimachinery/pkg/api/errors"
	metav1 "k8s.io/apimachinery/pkg/apis/meta/v1"
	"sigs.k8s.io/controller-runtime/pkg/client"
	"sigs.k8s.io/controller-runtime/pkg/client/fake"
	"sigs.k8s.io/controller-runtime/pkg/client/interceptor"

	"github.com/opendatahub-io/odh-platform-utilities/api/common"
	"github.com/opendatahub-io/odh-platform-utilities/pkg/cluster"

	v1alpha1 "github.com/opendatahub-io/odh-dashboard/dashboard-operator/api/v1alpha1"
)

func TestResolveModuleStatuses(t *testing.T) {
	tests := []struct {
		name        string
		spec        v1alpha1.DashboardSpec
		wantLen     int
		wantPhases  map[string]v1alpha1.ModulePhase
		wantReason  map[string]string
		wantMessage map[string]string
	}{
		{
			name:    "default spec — notebooks requires explicit Workbenches V2 availability",
			wantLen: 11,
			spec:    v1alpha1.DashboardSpec{},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry":  v1alpha1.ModulePhaseDeployed,
				"genAi":          v1alpha1.ModulePhaseDeployed,
				"mlflow":         v1alpha1.ModulePhaseDeployed,
				"maas":           v1alpha1.ModulePhaseDeployed,
				"evalHub":        v1alpha1.ModulePhaseDeployed,
				"automl":         v1alpha1.ModulePhaseDeployed,
				"autorag":        v1alpha1.ModulePhaseDeployed,
				"agentOps":       v1alpha1.ModulePhaseDeployed,
				"notebooks":      v1alpha1.ModulePhaseDisabled,
				"dataRegistry":   v1alpha1.ModulePhaseDeployed,
				"dataConnectHub": v1alpha1.ModulePhaseDeployed,
			},
		},
		{
			name:    "explicit disable override",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Modules: map[string]v1alpha1.ModuleOverride{
					"genAi": {State: v1alpha1.ModuleDisabled},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi":         v1alpha1.ModulePhaseDisabled,
				"autorag":       v1alpha1.ModulePhaseDisabled,
				"modelRegistry": v1alpha1.ModulePhaseDeployed,
			},
			wantReason: map[string]string{
				"genAi":   "ExplicitOverride",
				"autorag": "DependencyNotMet",
			},
		},
		{
			name:    "explicit enable is treated as deployed",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Modules: map[string]v1alpha1.ModuleOverride{
					"modelRegistry": {State: v1alpha1.ModuleEnabled},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry": v1alpha1.ModulePhaseDeployed,
			},
		},
		{
			name:    "all modules disabled via overrides",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Modules: map[string]v1alpha1.ModuleOverride{
					"modelRegistry":  {State: v1alpha1.ModuleDisabled},
					"genAi":          {State: v1alpha1.ModuleDisabled},
					"mlflow":         {State: v1alpha1.ModuleDisabled},
					"maas":           {State: v1alpha1.ModuleDisabled},
					"evalHub":        {State: v1alpha1.ModuleDisabled},
					"automl":         {State: v1alpha1.ModuleDisabled},
					"autorag":        {State: v1alpha1.ModuleDisabled},
					"agentOps":       {State: v1alpha1.ModuleDisabled},
					"notebooks":      {State: v1alpha1.ModuleDisabled},
					"dataRegistry":   {State: v1alpha1.ModuleDisabled},
					"dataConnectHub": {State: v1alpha1.ModuleDisabled},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry":  v1alpha1.ModulePhaseDisabled,
				"genAi":          v1alpha1.ModulePhaseDisabled,
				"mlflow":         v1alpha1.ModulePhaseDisabled,
				"maas":           v1alpha1.ModulePhaseDisabled,
				"evalHub":        v1alpha1.ModulePhaseDisabled,
				"automl":         v1alpha1.ModulePhaseDisabled,
				"autorag":        v1alpha1.ModulePhaseDisabled,
				"agentOps":       v1alpha1.ModulePhaseDisabled,
				"notebooks":      v1alpha1.ModulePhaseDisabled,
				"dataRegistry":   v1alpha1.ModulePhaseDisabled,
				"dataConnectHub": v1alpha1.ModulePhaseDisabled,
			},
		},
		{
			name:    "unknown module override key produces UnknownModule status",
			wantLen: 12,
			spec: v1alpha1.DashboardSpec{
				Modules: map[string]v1alpha1.ModuleOverride{
					"modelregistry": {State: v1alpha1.ModuleEnabled},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelregistry": v1alpha1.ModulePhaseNotDeployed,
			},
			wantReason: map[string]string{
				"modelregistry": "UnknownModule",
			},
		},
		{
			name:    "DSC component removed disables module",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"modelregistry": {ManagementState: "Removed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry": v1alpha1.ModulePhaseDisabled,
				"genAi":         v1alpha1.ModulePhaseDeployed,
				"dataRegistry":  v1alpha1.ModulePhaseDisabled,
			},
			wantReason: map[string]string{
				"modelRegistry": "ComponentNotAvailable",
				"dataRegistry":  "ComponentNotAvailable",
			},
		},
		{
			name:    "DSC component Managed enables module",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"modelregistry": {ManagementState: "Managed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry": v1alpha1.ModulePhaseDeployed,
				"dataRegistry":  v1alpha1.ModulePhaseDisabled,
			},
			wantReason: map[string]string{
				"dataRegistry": "ComponentNotAvailable",
			},
		},
		{
			name:    "data registry Managed enables data registry module",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"dataRegistry": {ManagementState: "Managed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"dataRegistry": v1alpha1.ModulePhaseDeployed,
			},
		},
		{
			name:    "data registry Removed disables data registry module",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"dataRegistry": {ManagementState: "Removed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"dataRegistry": v1alpha1.ModulePhaseDisabled,
			},
			wantReason: map[string]string{
				"dataRegistry": "ComponentNotAvailable",
			},
		},
		{
			name:    "DSC component absent from non-nil map disables module",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"someother": {ManagementState: "Managed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"modelRegistry": v1alpha1.ModulePhaseDisabled,
				"genAi":         v1alpha1.ModulePhaseDeployed,
				"maas":          v1alpha1.ModulePhaseDeployed,
				"agentOps":      v1alpha1.ModulePhaseDeployed,
				"dataRegistry":  v1alpha1.ModulePhaseDisabled,
			},
			wantReason: map[string]string{
				"modelRegistry": "ComponentNotAvailable",
				"dataRegistry":  "ComponentNotAvailable",
			},
		},
		{
			name:    "inter-module dependency cascade: genAi disabled disables autorag",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Modules: map[string]v1alpha1.ModuleOverride{
					"genAi": {State: v1alpha1.ModuleDisabled},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi":        v1alpha1.ModulePhaseDisabled,
				"autorag":      v1alpha1.ModulePhaseDisabled,
				"automl":       v1alpha1.ModulePhaseDeployed,
				"maas":         v1alpha1.ModulePhaseDeployed,
				"dataRegistry": v1alpha1.ModulePhaseDeployed,
			},
			wantReason: map[string]string{
				"genAi":   "ExplicitOverride",
				"autorag": "DependencyNotMet",
			},
		},
		{
			name:    "aipipelines removed disables automl and autorag",
			wantLen: 11,
			spec: v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"aipipelines": {ManagementState: "Removed"},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"automl":       v1alpha1.ModulePhaseDisabled,
				"autorag":      v1alpha1.ModulePhaseDisabled,
				"genAi":        v1alpha1.ModulePhaseDeployed,
				"dataRegistry": v1alpha1.ModulePhaseDisabled,
			},
			wantReason: map[string]string{
				"automl":       "ComponentNotAvailable",
				"autorag":      "ComponentNotAvailable",
				"dataRegistry": "ComponentNotAvailable",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := resolveModuleStatuses(&tt.spec, false)

			require.Len(t, got, tt.wantLen, "result should have exact expected cardinality")

			for name, wantPhase := range tt.wantPhases {
				status, ok := got[name]
				require.True(t, ok, "module %q should be in results", name)
				assert.Equal(t, wantPhase, status.Phase, "module %q phase", name)
				assert.False(t, status.LastTransitionTime.IsZero(), "module %q should have LastTransitionTime set", name)
			}

			for name, wantReason := range tt.wantReason {
				assert.Equal(t, wantReason, got[name].Reason, "module %q reason", name)
			}

			for name, wantMsg := range tt.wantMessage {
				assert.Equal(t, wantMsg, got[name].Message, "module %q message", name)
			}
		})
	}
}

func TestDataRegistryModuleUsesOnlyDataRegistryAvailability(t *testing.T) {
	tests := []struct {
		name              string
		featureStoreState string
		dataRegistryState string
		wantPhase         v1alpha1.ModulePhase
		wantReason        string
	}{
		{
			name:              "data registry managed and feature store removed",
			featureStoreState: "Removed",
			dataRegistryState: "Managed",
			wantPhase:         v1alpha1.ModulePhaseDeployed,
			wantReason:        "Deployed",
		},
		{
			name:              "data registry removed and feature store managed",
			featureStoreState: "Managed",
			dataRegistryState: "Removed",
			wantPhase:         v1alpha1.ModulePhaseDisabled,
			wantReason:        "ComponentNotAvailable",
		},
		{
			name:              "both removed",
			featureStoreState: "Removed",
			dataRegistryState: "Removed",
			wantPhase:         v1alpha1.ModulePhaseDisabled,
			wantReason:        "ComponentNotAvailable",
		},
		{
			name:              "both managed",
			featureStoreState: "Managed",
			dataRegistryState: "Managed",
			wantPhase:         v1alpha1.ModulePhaseDeployed,
			wantReason:        "Deployed",
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			statuses := resolveModuleStatuses(&v1alpha1.DashboardSpec{
				Components: map[string]v1alpha1.ComponentAvailability{
					"featureStore": {ManagementState: tt.featureStoreState},
					"dataRegistry": {ManagementState: tt.dataRegistryState},
				},
			}, false)

			status, ok := statuses["dataRegistry"]
			require.True(t, ok)
			assert.Equal(t, tt.wantPhase, status.Phase)
			assert.Equal(t, tt.wantReason, status.Reason)
		})
	}
}

func TestOverlayContainerReadiness(t *testing.T) {
	deployedStatuses := func() map[string]v1alpha1.ModuleStatus {
		s := make(map[string]v1alpha1.ModuleStatus, len(moduleRegistry))
		for name := range moduleRegistry {
			s[name] = v1alpha1.ModuleStatus{
				Phase:              v1alpha1.ModulePhaseDeployed,
				Reason:             "Deployed",
				Message:            "Module container deployed",
				LastTransitionTime: metav1.Now(),
			}
		}
		return s
	}

	tests := []struct {
		name       string
		statuses   map[string]v1alpha1.ModuleStatus
		pods       []corev1.Pod
		wantPhases map[string]v1alpha1.ModulePhase
		wantReason map[string]string
	}{
		{
			name:     "no pods — no changes",
			statuses: deployedStatuses(),
			pods:     nil,
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi":    v1alpha1.ModulePhaseDeployed,
				"agentOps": v1alpha1.ModulePhaseDeployed,
			},
		},
		{
			name:     "all containers ready — no changes",
			statuses: deployedStatuses(),
			pods: []corev1.Pod{
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{Name: "gen-ai-ui", Ready: true},
							{Name: "agent-ops-ui", Ready: true},
						},
					},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi":    v1alpha1.ModulePhaseDeployed,
				"agentOps": v1alpha1.ModulePhaseDeployed,
			},
		},
		{
			name:     "container in ImagePullBackOff — module degraded",
			statuses: deployedStatuses(),
			pods: []corev1.Pod{
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{Name: "gen-ai-ui", Ready: true},
							{
								Name:  "agent-ops-ui",
								Ready: false,
								State: corev1.ContainerState{
									Waiting: &corev1.ContainerStateWaiting{
										Reason:  "ImagePullBackOff",
										Message: "Back-off pulling image",
									},
								},
							},
						},
					},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi":    v1alpha1.ModulePhaseDeployed,
				"agentOps": v1alpha1.ModulePhaseDegraded,
			},
			wantReason: map[string]string{
				"agentOps": "ImagePullBackOff",
			},
		},
		{
			name:     "container in CrashLoopBackOff — module degraded",
			statuses: deployedStatuses(),
			pods: []corev1.Pod{
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{Name: "gen-ai-ui", Ready: true},
							{
								Name:  "mlflow-ui",
								Ready: false,
								State: corev1.ContainerState{
									Waiting: &corev1.ContainerStateWaiting{
										Reason: "CrashLoopBackOff",
									},
								},
							},
						},
					},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"mlflow": v1alpha1.ModulePhaseDegraded,
				"genAi":  v1alpha1.ModulePhaseDeployed,
			},
			wantReason: map[string]string{
				"mlflow": "CrashLoopBackOff",
			},
		},
		{
			name: "disabled module not affected by container status",
			statuses: func() map[string]v1alpha1.ModuleStatus {
				s := deployedStatuses()
				s["agentOps"] = v1alpha1.ModuleStatus{
					Phase:  v1alpha1.ModulePhaseDisabled,
					Reason: "ExplicitOverride",
				}
				return s
			}(),
			pods: []corev1.Pod{
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{
								Name:  "agent-ops-ui",
								Ready: false,
								State: corev1.ContainerState{
									Waiting: &corev1.ContainerStateWaiting{Reason: "ImagePullBackOff"},
								},
							},
						},
					},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"agentOps": v1alpha1.ModulePhaseDisabled,
			},
		},
		{
			name:     "multiple pods — worst status wins",
			statuses: deployedStatuses(),
			pods: []corev1.Pod{
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{Name: "gen-ai-ui", Ready: true},
						},
					},
				},
				{
					Status: corev1.PodStatus{
						ContainerStatuses: []corev1.ContainerStatus{
							{
								Name:  "gen-ai-ui",
								Ready: false,
								State: corev1.ContainerState{
									Waiting: &corev1.ContainerStateWaiting{Reason: "CrashLoopBackOff"},
								},
							},
						},
					},
				},
			},
			wantPhases: map[string]v1alpha1.ModulePhase{
				"genAi": v1alpha1.ModulePhaseDegraded,
			},
			wantReason: map[string]string{
				"genAi": "CrashLoopBackOff",
			},
		},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			overlayContainerReadiness(tt.statuses, tt.pods)

			for name, wantPhase := range tt.wantPhases {
				status, ok := tt.statuses[name]
				require.True(t, ok, "module %q should be in results", name)
				assert.Equal(t, wantPhase, status.Phase, "module %q phase", name)
			}

			for name, wantReason := range tt.wantReason {
				assert.Equal(t, wantReason, tt.statuses[name].Reason, "module %q reason", name)
			}
		})
	}
}

func TestModuleRegistry(t *testing.T) {
	assert.Len(t, moduleRegistry, 11, "expected 11 modules in registry")

	for name, mod := range moduleRegistry {
		t.Run(name, func(t *testing.T) {
			assert.Equal(t, name, mod.Name, "module name must match registry key")
			assert.NotEmpty(t, mod.ContainerName, "module must have ContainerName")
			assert.Greater(t, mod.Port, int32(0), "module must have Port > 0")
			assert.NotEmpty(t, mod.ImageEnvVar, "module must have ImageEnvVar")
			assert.NotEmpty(t, mod.ManifestSlug, "module must have ManifestSlug")
		})
	}
}

func TestAddInterBFFParamsDataConnectHub(t *testing.T) {
	for _, platform := range []cluster.Platform{cluster.OpenDataHub, cluster.SelfManagedRhoai} {
		t.Run(string(platform), func(t *testing.T) {
			for _, tc := range []struct {
				name       string
				phase      v1alpha1.ModulePhase
				configured bool
			}{
				{name: "deployed", phase: v1alpha1.ModulePhaseDeployed, configured: true},
				{name: "degraded", phase: v1alpha1.ModulePhaseDegraded, configured: true},
				{name: "disabled", phase: v1alpha1.ModulePhaseDisabled},
				{name: "missing"},
			} {
				t.Run(tc.name, func(t *testing.T) {
					params := map[string]string{
						"BFF_DATA_REGISTRY_SERVICE_NAME": "stale",
						"BFF_DATA_REGISTRY_SERVICE_PORT": "9443",
						"data-connect-hub-ui-image":      "test-image",
					}
					statuses := map[string]v1alpha1.ModuleStatus{}
					if tc.phase != "" {
						statuses["dataRegistry"] = v1alpha1.ModuleStatus{Phase: tc.phase}
					}
					addInterBFFParams(params, "dataConnectHub", statuses, platform)

					if tc.configured {
						assert.Equal(t, "odh-dashboard-data-registry-ui", params["BFF_DATA_REGISTRY_SERVICE_NAME"])
						assert.Equal(t, "9143", params["BFF_DATA_REGISTRY_SERVICE_PORT"])
					} else {
						assert.NotContains(t, params, "BFF_DATA_REGISTRY_SERVICE_NAME")
						assert.NotContains(t, params, "BFF_DATA_REGISTRY_SERVICE_PORT")
					}
					assert.Equal(t, "test-image", params["data-connect-hub-ui-image"])
				})
			}
		})
	}
}

func TestDataConnectHubInterBFFDependency(t *testing.T) {
	deps := moduleRegistry["dataConnectHub"].InterBFFDeps
	require.Len(t, deps, 1)
	assert.Equal(t, "BFF_DATA_REGISTRY_SERVICE_NAME", deps[0].EnvServiceName)
	assert.Equal(t, "BFF_DATA_REGISTRY_SERVICE_PORT", deps[0].EnvServicePort)
	assert.Equal(t, "dataRegistry", deps[0].TargetModule)
}

func TestModuleNames(t *testing.T) {
	names := ModuleNames()
	assert.Equal(t, []string{
		"agentOps", "automl", "autorag",
		"dataConnectHub", "dataRegistry",
		"evalHub", "genAi",
		"maas", "mlflow", "modelRegistry", "notebooks",
	}, names)
}

func TestProxyPathsFor(t *testing.T) {
	tests := []struct {
		name   string
		module string
		want   []proxyRoute
	}{
		{"modelRegistry_default", "modelRegistry", []proxyRoute{{Path: "/model-registry/api", PathRewrite: "/api"}}},
		{"genAi_default", "genAi", []proxyRoute{{Path: "/gen-ai/api", PathRewrite: "/api"}}},
		{"maas_default", "maas", []proxyRoute{{Path: "/maas/api", PathRewrite: "/api"}}},
		{"evalHub_default", "evalHub", []proxyRoute{{Path: "/eval-hub/api", PathRewrite: "/api"}}},
		{"automl_default", "automl", []proxyRoute{{Path: "/automl/api", PathRewrite: "/api"}}},
		{"autorag_default", "autorag", []proxyRoute{{Path: "/autorag/api", PathRewrite: "/api"}}},
		{"notebooks_default", "notebooks", []proxyRoute{{Path: "/notebooks/api", PathRewrite: "/api"}}},
		{"dataRegistry_custom", "dataRegistry", []proxyRoute{{Path: "/data-registry/api", PathRewrite: "/api"}}},
		{"mlflow_custom", "mlflow", []proxyRoute{{Path: "/_bff/mlflow/api", PathRewrite: "/api"}}},
		{"agentOps_custom", "agentOps", []proxyRoute{
			{Path: "/agent-ops/api", PathRewrite: "/api"},
			{Path: "/agent-ops/healthcheck", PathRewrite: "/healthcheck"},
		}},
		{"dataConnectHub_custom", "dataConnectHub", []proxyRoute{
			{Path: "/data-connect-hub/api", PathRewrite: "/api"},
			{Path: "/data-connect-hub/healthcheck", PathRewrite: "/healthcheck"},
		}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			assert.Equal(t, tt.want, proxyPathsFor(moduleRegistry[tt.module]))
		})
	}
}

func TestWorkbenchesV2DSCLookupOnDemand(t *testing.T) {
	for _, tt := range []struct {
		name       string
		spec       v1alpha1.DashboardSpec
		wantLookup bool
	}{
		{name: "default demand", wantLookup: true},
		{name: "disabled notebooks", spec: v1alpha1.DashboardSpec{Modules: map[string]v1alpha1.ModuleOverride{"notebooks": {State: v1alpha1.ModuleDisabled}}}},
		{name: "removed dashboard", spec: v1alpha1.DashboardSpec{ManagementSpec: common.ManagementSpec{ManagementState: common.Removed}}},
	} {
		t.Run(tt.name, func(t *testing.T) {
			called := false
			reader := fake.NewClientBuilder().WithInterceptorFuncs(interceptor.Funcs{
				List: func(_ context.Context, _ client.WithWatch, _ client.ObjectList, _ ...client.ListOption) error {
					called = true
					return apierrors.NewServiceUnavailable("DSC unavailable")
				},
			}).Build()
			r := DashboardReconciler{APIReader: reader}
			managed, err := r.workbenchesV2Managed(context.Background(), &tt.spec)
			assert.False(t, managed)
			assert.Equal(t, tt.wantLookup, called)
			if tt.wantLookup {
				require.Error(t, err)
				assert.True(t, apierrors.IsServiceUnavailable(err))
			} else {
				require.NoError(t, err)
			}
		})
	}
}
