import type { EitherOrBoth } from '@odh-dashboard/foundation';
import type { DashboardCommonConfig, DashboardConfigKind } from '@odh-dashboard/k8s-core';
import {
  DataScienceClusterInitializationKindStatus,
  DataScienceClusterKindStatus,
  DataScienceStackComponent,
} from '@odh-dashboard/k8s-core';

export { DataScienceStackComponent } from '@odh-dashboard/k8s-core';

export type FeatureFlag = keyof DashboardCommonConfig;

export type IsAreaAvailableStatus = {
  /** A single boolean status */
  status: boolean;
  /* Each status portion broken down -- null if no check made */
  devFlags: { [key in string]?: 'on' | 'off' } | null; // simplified. `disableX` flags are weird to read
  featureFlags: { [key in FeatureFlag]?: 'on' | 'off' } | null; // simplified. `disableX` flags are weird to read
  reliantAreas: { [key in SupportedAreaType]?: boolean } | null; // only needs 1 to be true
  requiredCapabilities: { [key in StackCapability]?: boolean } | null;
  requiredComponents: { [key in DataScienceStackComponent]?: boolean } | null;
};

/** All areas that we need to support in some fashion or another */
export enum SupportedArea {
  HOME = 'home',

  /* Standalone areas */
  // TODO: Jupyter Tile Support? (outside of feature flags today)
  WORKBENCHES = 'workbenches',
  // TODO: Support Applications/Tile area
  // TODO: Support resources area

  /* Pipelines areas */
  DS_PIPELINES = 'ds-pipelines',
  /**
   * Available when an Argo Workflows install not managed by the operator is blocking pipelines.
   * Inverted on purpose: this area is "available" when pipelines are broken.
   */
  DS_PIPELINES_ARGO_INVALID = 'ds-pipelines-argo-invalid',

  /* Admin areas */
  BYON = 'bring-your-own-notebook',
  CLUSTER_SETTINGS = 'cluster-settings',
  USER_MANAGEMENT = 'user-management',
  STORAGE_CLASSES = 'storage-classes',
  ADMIN_CONNECTION_TYPES = 'connection-types',
  COMMUNITY_PLUGINS_SETTINGS = 'community-plugins-settings',
  FINE_TUNING = 'fine-tuning',

  /* DS Projects specific areas */
  DS_PROJECTS_PERMISSIONS = 'ds-projects-permission',
  DS_PROJECTS_VIEW = 'ds-projects',
  DS_PROJECT_SCOPED = 'ds-project-scoped',

  /* Model Serving areas */
  MODEL_SERVING = 'model-serving-shell',
  CUSTOM_RUNTIMES = 'custom-serving-runtimes',
  K_SERVE = 'kserve',
  K_SERVE_AUTH = 'kserve-auth',
  K_SERVE_METRICS = 'kserve-metrics',
  K_SERVE_RAW = 'kserve-raw',
  BIAS_METRICS = 'bias-metrics',
  PERFORMANCE_METRICS = 'performance-metrics',
  TRUSTY_AI = 'trusty-ai',
  NIM_MODEL = 'nim-model',
  NIM_WIZARD = 'nim-wizard',
  NIM_SERVICE_OPERATOR = 'nim-service-operator',
  SERVING_RUNTIME_PARAMS = 'serving-runtime-params',
  MODEL_AS_SERVICE = 'model-as-service',
  INFERENCE_PRIORITY_FIELD = 'inference-priority-field',
  LLMD_SERVING = 'llmd-serving',
  LLMD_TOPOLOGY_CONFIGS = 'llmd-topology-configs',
  YAML_VIEWER = 'yaml-viewer',
  VLLM_ON_MAAS = 'vllm-on-maas',
  LLMD_GATEWAY_FIELD = 'llmd-gateway-field',
  MY_SUBSCRIPTIONS = 'my-subscriptions',

  /* Distributed Workloads areas */
  DISTRIBUTED_WORKLOADS = 'distributed-workloads',
  KUEUE = 'kueue',

  /* Model Registry areas */
  MODEL_REGISTRY = 'model-registry',
  MODEL_REGISTRY_SECURE_DB = 'model-registry-secure-db',
  /* Model catalog areas */
  MODEL_CATALOG = 'model-catalog',

  /* MCP catalog areas */
  MCP_CATALOG = 'mcp-catalog',

  /* Plugins */
  PLUGIN_MODEL_SERVING = 'plugin-model-serving',
  PLUGIN_GEN_AI = 'plugin-gen-ai',
  PLUGIN_AUTOML = 'plugin-automl',
  PLUGIN_AUTORAG = 'plugin-autorag',
  PLUGIN_NOTEBOOKS = 'plugin-notebooks',
  PLUGIN_DATA_REGISTRY = 'plugin-data-registry',
  PLUGIN_DATA_CONNECT_HUB = 'plugin-data-connect-hub',
  PLUGIN_AI_SAFETY = 'plugin-ai-safety',

  /* LM Eval */
  LM_EVAL = 'lm-eval',

  /* Feature store */
  FEATURE_STORE = 'feature-store',
  FEATURE_STORE_ADMIN = 'feature-store-admin',

  /* Data Registry */
  DATA_REGISTRY = 'data-registry',

  /* Model Training */
  MODEL_TRAINING = 'model-training',
  RAY_JOBS = 'ray-jobs',

  /* Agent Ops */
  AGENT_OPS = 'agent-ops',
  AGENT_OPS_DEPLOY = 'agent-ops-deploy',

  /* Agents catalog */
  AGENTS_CATALOG = 'agents-catalog',

  /* MLflow */
  MLFLOW = 'mlflow',
  MLFLOW_PIPELINES = 'mlflow-pipelines',

  /* MCP Registry */
  MCP_REGISTRY = 'mcp-registry',

  /* Skill Registry */
  SKILL_REGISTRY = 'skill-registry',

  /* GPUaaS */
  GPUAAS_INFRASTRUCTURE = 'gpuaas-infrastructure',

  /* DRA hardware profiles */
  HARDWARE_PROFILE_DRA = 'hardware-profile-dra',

  /* Project RBAC Settings */
  PROJECT_RBAC_SETTINGS = 'project-rbac-settings',

  /* Role Management */
  ROLE_MANAGEMENT = 'role-management',

  /* Model Capabilities */
  MODEL_CAPABILITIES = 'model-capabilities',

  /* Guided tour (What's New) — hidden until tour content matches the installed version */
  GUIDED_TOUR = 'guided-tour',

  /* Unified Project Selector — development-only gate for the shared project-selection foundation */
  UNIFIED_PROJECT_SELECTOR = 'unified-project-selector',
}

export type SupportedAreaType = SupportedArea | string;

/**
 * Capabilities of the Operator. Part of the DSCI Status.
 * Preserved as string type for future capabilities.
 */
export type StackCapability = string;

/**
 * Optional function to check for a condition that is not covered by other checks.
 *
 * Example, checking there exists a specific condition in the DSC status.
 *
 * Declare conditions here, on the area, rather than evaluating cluster state in a consumer.
 * The result is AND-ed into the area's `status`, so callers only need to read that boolean.
 *
 * When matching a DSC condition `type`, use the **v2** name. The dashboard requests the v2
 * DataScienceCluster, and the operator's conversion webhook renames condition types on the way
 * out (for example v3 `DataReady` is surfaced as `FeastOperatorReady`).
 * @see https://github.com/opendatahub-io/opendatahub-operator/blob/b68a6fb48734ef7d2de91a1383c34bf68c47499a/api/datasciencecluster/v2/datasciencecluster_conversion.go#L422-L426
 *
 * @param state.dashboardConfigSpec The dashboard config spec
 * @param state.dscStatus The data science cluster status
 * @param state.dsciStatus The data science cluster initialization status
 * @returns True if the condition is met, false otherwise
 */
export type CustomConditionFunction = (state: {
  dashboardConfigSpec: DashboardConfigKind['spec'];
  dscStatus: DataScienceClusterKindStatus | null;
  dsciStatus: DataScienceClusterInitializationKindStatus | null;
}) => boolean;

// TODO: Support extra operators, like the pipelines operator -- maybe as a "external dependency need?"
export type SupportedComponentFlagValue = {
  /**
   * An area can be reliant on another area being enabled. The list is "OR"-ed together.
   *
   * Example, Model Serving is a shell for KServe. It has no value on its own.
   * It can also be a chain of reliance... example, Custom Runtimes is a Model Serving feature.
   *
   * TODO: support AND -- maybe double array?
   */
  reliantAreas?: SupportedAreaType[];
  /**
   * Required capabilities supported by the Operator. The list is "AND"-ed together.
   * If the Operator does not support the capability, the area is not available.
   * The capabilities are retrieved from the DSCI status.
   */
  requiredCapabilities?: StackCapability[];
} & EitherOrBoth<
  {
    /**
     * Flags that are only available to developers.
     */
    devFlags?: string[];
  },
  EitherOrBoth<
    {
      /**
       * Refers to OdhDashboardConfig's feature flags, any number of them to be "enabled", the result
       * is AND-ed. Omit to not be related to any feature flag.
       *
       * Note: "disable<FlagName>" methodology is confusing and needs to be removed
       * Note: "Enabled" will mean "disable<FlagName>" is false
       * @see https://github.com/opendatahub-io/odh-dashboard/issues/1108
       */
      featureFlags: FeatureFlag[];
    },
    EitherOrBoth<
      {
        /**
         * Refers to the related stack component names. If a backend component is not installed, this
         * can prevent the feature flag from enabling the item. Omit to not be reliant on a backend
         * component.
         */
        requiredComponents: DataScienceStackComponent[];
      },
      {
        /**
         * Optional function to check for a condition that is not covered by other checks.
         *
         * Example, checking there exists a specific condition in the DSC status.
         */
        customCondition: CustomConditionFunction;
      }
    >
  >
>;

/**
 * Relationships between areas and the state of the cluster.
 */
export type SupportedAreasState = {
  [key in SupportedAreaType]: SupportedComponentFlagValue;
};

/** Maps each DataScienceStackComponent to its human-readable name **/
export const DataScienceStackComponentMap: Record<string, string> = {
  [DataScienceStackComponent.DASHBOARD]: 'Dashboard',
  [DataScienceStackComponent.DS_PIPELINES]: 'Pipelines',
  [DataScienceStackComponent.KUEUE]: 'Kueue',
  [DataScienceStackComponent.MODEL_REGISTRY]: 'Model registry',
  [DataScienceStackComponent.FEAST_OPERATOR]: 'Feast operator',
  [DataScienceStackComponent.FEATURE_STORE]: 'Feature Store',
  [DataScienceStackComponent.DATA_REGISTRY]: 'Data Registry',
  [DataScienceStackComponent.K_SERVE]: 'Model server and metrics',
  [DataScienceStackComponent.RAY]: 'Ray',
  [DataScienceStackComponent.TRAINING_OPERATOR]: 'Training operator',
  [DataScienceStackComponent.TRUSTY_AI]: 'TrustyAI',
  [DataScienceStackComponent.WORKBENCHES]: 'Workbenches',
  [DataScienceStackComponent.WORKBENCHES_V2]: 'Workspaces',
  [DataScienceStackComponent.TRAINER]: 'Trainer',
  [DataScienceStackComponent.MLFLOW]: 'MLflow',
};
