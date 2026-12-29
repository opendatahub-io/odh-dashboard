import { type DashboardConfigKind, KnownLabels } from '../k8sTypes';
import type { NotebookSize, ModelServingSize } from '../types';

export type MockDashboardConfigType = {
  disableInfo?: boolean;
  disableSupport?: boolean;
  disableClusterManager?: boolean;
  disableTracking?: boolean;
  disableBYONImageStream?: boolean;
  disableISVBadges?: boolean;
  disableAppLauncher?: boolean;
  disableUserManagement?: boolean;
  disableHome?: boolean;
  disableProjects?: boolean;
  disableProjectScoped?: boolean;
  disablePipelines?: boolean;
  disableModelServing?: boolean;
  disableCustomServingRuntimes?: boolean;
  disableKServe?: boolean;
  disableKServeAuth?: boolean;
  disableKServeMetrics?: boolean;
  disableKServeRaw?: boolean;
  disablePerformanceMetrics?: boolean;
  disableTrustyBiasMetrics?: boolean;
  disableDistributedWorkloads?: boolean;
  disableModelCatalog?: boolean;
  disableModelRegistry?: boolean;
  disableModelRegistrySecureDB?: boolean;
  disableServingRuntimeParams?: boolean;
  disableAdminConnectionTypes?: boolean;
  hideCommunityPluginsSettingsPage?: boolean;
  disableStorageClasses?: boolean;
  disableNotebookController?: boolean;
  notebookSizes?: NotebookSize[]; // deprecated
  disableNIMModelServing?: boolean;
  disableFineTuning?: boolean;
  modelServerSizes?: ModelServingSize[]; // deprecated
  disableLMEval?: boolean;
  disableKueue?: boolean;
  disableFeatureStore?: boolean;
  featureStoreAdmin?: boolean;
  dataRegistry?: boolean;
  genAiStudio?: boolean;
  genAiImageUpload?: boolean;
  genAiAudioUpload?: boolean;
  genAiTracing?: boolean;
  automl?: boolean;
  autorag?: boolean;
  modelAsService?: boolean;
  inferencePriorityField?: boolean;
  maasServiceTemplates?: boolean;
  externalVectorStores?: boolean;
  agentConfigManagement?: boolean;
  genAiAgentDeployment?: boolean;
  aiAssetCustomEndpoints?: boolean;
  trainingJobs?: boolean;
  observabilityDashboard?: boolean;
  hardwareProfileOrder?: string[];
  pvcSize?: string;
  mcpCatalog?: boolean;
  mcpRegistry?: boolean;
  skillRegistry?: boolean;
  genAiMcpRegistryServers?: boolean;
  toolCalling?: boolean;
  projectRBAC?: boolean;
  disableLLMd?: boolean;
  llmdTemplates?: boolean;
  deploymentWizardYAMLViewer?: boolean;
  bidirectionalYamlWizardGa?: boolean;
  vLLMDeploymentOnMaaS?: boolean;
  llmGatewayField?: boolean;
  promptManagement?: boolean;
  globalProjectPrompts?: boolean;
  nimWizard?: boolean;
  nimServiceOperator?: boolean;
  agentOps?: boolean;
  agentOpsDeploy?: boolean;
  agentsCatalog?: boolean;
  roleManagement?: boolean;
  gpuaas?: boolean;
  hardwareProfileDRA?: boolean;
  modelCapabilities?: boolean;
  globalMLflowNamespaces?: string[];
  isLLMdDefault?: boolean;
  deploymentStrategy?: string;
  genAiStudioConfig?: {
    aiAssetCustomEndpoints?: {
      externalProviders?: boolean;
      clusterDomains?: string[];
    };
  };
};

export const mockDashboardConfig = ({
  projectRBAC = false,
  disableInfo = false,
  disableSupport = false,
  disableClusterManager = false,
  disableTracking = false,
  disableBYONImageStream = false,
  disableISVBadges = false,
  genAiStudio = true,
  genAiImageUpload = false,
  genAiAudioUpload = false,
  genAiTracing = false,
  automl = true,
  autorag = true,
  modelAsService = true,
  inferencePriorityField = false,
  maasServiceTemplates = false,
  aiAssetCustomEndpoints = true,
  disableAppLauncher = false,
  disableUserManagement = false,
  disableHome = false,
  disableProjects = false,
  disableProjectScoped = false,
  disableModelServing = false,
  disableCustomServingRuntimes = false,
  disablePipelines = false,
  disableKServe = false,
  disableKServeAuth = false,
  disableKServeMetrics = true,
  disableKServeRaw = true,
  disablePerformanceMetrics = false,
  disableTrustyBiasMetrics = false,
  disableDistributedWorkloads = false,
  disableModelCatalog = false,
  mcpCatalog = false,
  mcpRegistry = false,
  skillRegistry = false,
  genAiMcpRegistryServers = false,
  toolCalling = false,
  disableModelRegistry = false,
  disableModelRegistrySecureDB = false,
  disableServingRuntimeParams = false,
  disableStorageClasses = false,
  hideCommunityPluginsSettingsPage = false,
  disableNotebookController = false,
  disableNIMModelServing = false,
  disableLMEval = true,
  disableKueue = true,
  disableFeatureStore = true,
  featureStoreAdmin = false,
  dataRegistry = false,
  trainingJobs = true,
  observabilityDashboard = true,
  disableLLMd = false,
  llmdTemplates = false,
  deploymentWizardYAMLViewer = false,
  bidirectionalYamlWizardGa = false,
  externalVectorStores = false,
  agentConfigManagement = false,
  genAiAgentDeployment = false,
  vLLMDeploymentOnMaaS = false,
  llmGatewayField = true,
  promptManagement = true,
  globalProjectPrompts = false,
  nimWizard = true,
  nimServiceOperator = false,
  agentOps = false,
  agentOpsDeploy = false,
  agentsCatalog = false,
  roleManagement = true,
  gpuaas = true,
  hardwareProfileDRA = false,
  modelCapabilities = false,
  hardwareProfileOrder = ['test-hardware-profile'],
  globalMLflowNamespaces = [],
  isLLMdDefault,
  deploymentStrategy,
  genAiStudioConfig = {
    aiAssetCustomEndpoints: {
      externalProviders: false,
      clusterDomains: [],
    },
  },
  modelServerSizes = [
    {
      name: 'Small',
      resources: {
        limits: {
          cpu: '2',
          memory: '8Gi',
        },
        requests: {
          cpu: '1',
          memory: '4Gi',
        },
      },
    },
    {
      name: 'Medium',
      resources: {
        limits: {
          cpu: '8',
          memory: '10Gi',
        },
        requests: {
          cpu: '4',
          memory: '8Gi',
        },
      },
    },
    {
      name: 'Large',
      resources: {
        limits: {
          cpu: '10',
          memory: '20Gi',
        },
        requests: {
          cpu: '6',
          memory: '16Gi',
        },
      },
    },
  ],
  disableFineTuning = true,
  notebookSizes = [
    {
      name: 'XSmall',
      resources: {
        limits: {
          cpu: '0.5',
          memory: '500Mi',
        },
        requests: {
          cpu: '0.1',
          memory: '100Mi',
        },
      },
    },
    {
      name: 'Small',
      resources: {
        limits: {
          cpu: '2',
          memory: '8Gi',
        },
        requests: {
          cpu: '1',
          memory: '8Gi',
        },
      },
    },
    {
      name: 'Medium',
      resources: {
        limits: {
          cpu: '6',
          memory: '24Gi',
        },
        requests: {
          cpu: '3',
          memory: '24Gi',
        },
      },
    },
    {
      name: 'Large',
      resources: {
        limits: {
          cpu: '14',
          memory: '56Gi',
        },
        requests: {
          cpu: '7',
          memory: '56Gi',
        },
      },
    },
    {
      name: 'X Large',
      resources: {
        limits: {
          cpu: '30',
          memory: '120Gi',
        },
        requests: {
          cpu: '15',
          memory: '120Gi',
        },
      },
    },
  ],
  pvcSize = '20Gi',
}: MockDashboardConfigType): DashboardConfigKind => ({
  apiVersion: 'opendatahub.io/v1alpha',
  kind: 'OdhDashboardConfig',
  metadata: {
    name: 'odh-dashboard-config',
    labels: {
      [KnownLabels.DASHBOARD_RESOURCE]: 'true',
    },
    namespace: 'opendatahub',
  },
  spec: {
    dashboardConfig: {
      projectRBAC,
      enablement: true,
      disableInfo,
      disableSupport,
      disableClusterManager,
      disableTracking,
      disableBYONImageStream,
      disableISVBadges,
      disableAppLauncher,
      disableUserManagement,
      disableHome,
      disableProjects,
      disableModelServing,
      disableCustomServingRuntimes,
      disablePipelines,
      disableProjectScoped,
      disableProjectSharing: false,
      disableTrustyBiasMetrics,
      disablePerformanceMetrics,
      disableKServe,
      genAiStudio,
      genAiImageUpload,
      genAiAudioUpload,
      genAiTracing,
      automl,
      autorag,
      modelAsService,
      aiAssetCustomEndpoints,
      inferencePriorityField,
      maasServiceTemplates,
      disableKServeAuth,
      disableKServeMetrics,
      disableKServeRaw,
      disableDistributedWorkloads,
      disableModelCatalog,
      mcpCatalog,
      mcpRegistry,
      skillRegistry,
      genAiMcpRegistryServers,
      toolCalling,
      disableModelRegistry,
      disableModelRegistrySecureDB,
      disableServingRuntimeParams,
      disableStorageClasses,
      disableNIMModelServing,
      disableAdminConnectionTypes: false,
      hideCommunityPluginsSettingsPage,
      disableFineTuning,
      disableLMEval,
      disableKueue,
      disableFeatureStore,
      featureStoreAdmin,
      dataRegistry,
      trainingJobs,
      observabilityDashboard,
      disableLLMd,
      llmdTemplates,
      deploymentWizardYAMLViewer,
      bidirectionalYamlWizardGa,
      externalVectorStores,
      agentConfigManagement,
      genAiAgentDeployment,
      vLLMDeploymentOnMaaS,
      llmGatewayField,
      promptManagement,
      globalProjectPrompts,
      nimWizard,
      nimServiceOperator,
      agentOps,
      agentOpsDeploy,
      agentsCatalog,
      roleManagement,
      gpuaas,
      hardwareProfileDRA,
      modelCapabilities,
    },
    notebookController: {
      enabled: !disableNotebookController,
      pvcSize,
    },
    groupsConfig: {
      adminGroups: 'openshift-ai-admins',
      allowedGroups: 'system:authenticated',
    },
    modelServerSizes,
    notebookSizes,
    templateOrder: ['test-model'],
    templateDisablement: ['test-model'],
    hardwareProfileOrder,
    globalMLflowNamespaces,
    genAiStudioConfig,
    ...(isLLMdDefault !== undefined || deploymentStrategy !== undefined
      ? {
          modelServing: {
            ...(isLLMdDefault !== undefined ? { isLLMdDefault } : {}),
            ...(deploymentStrategy !== undefined ? { deploymentStrategy } : {}),
          },
        }
      : {}),
  },
});
