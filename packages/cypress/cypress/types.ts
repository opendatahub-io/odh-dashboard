import type { RouteMatcher } from 'cypress/types/net-stubbing';

export type Snapshot = {
  method: string;
  url: string;
  statusCode: number;
  body: string;
};

export type InterceptTrigger = () => void;

export type InterceptSnapshot = {
  (url: RouteMatcher, alias: string, controlled: true): Cypress.Chainable<InterceptTrigger>;
  (url: RouteMatcher, alias: string, controlled: false): Cypress.Chainable<null>;
  (
    url: RouteMatcher,
    alias: string,
    controlled?: boolean,
  ): Cypress.Chainable<InterceptTrigger | null>;
};

export type UserAuthConfig = {
  AUTH_TYPE: string;
  USERNAME: string;
  EMAIL?: string;
  PASSWORD: string;
};

export type MaaSPortalSetupResult = {
  kubeconfig: string;
  portalUrl: string;
  tenantName: string;
  tenantControlPlaneNamespace: string;
  tenantNamespace: string;
  apiGatewayName: string;
  apiGatewayNamespace: string;
  organizationId: string;
  userGroups: string[];
  adminUser: UserAuthConfig;
  portalUser: UserAuthConfig;
};

export type AWSS3BucketDetails = {
  NAME: string;
  REGION: string;
  ENDPOINT: string;
};

export type AWSS3Buckets = {
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  AWS_CA_BUNDLE?: string;
  BUCKET_1: AWSS3BucketDetails;
  BUCKET_2: AWSS3BucketDetails;
  BUCKET_3: AWSS3BucketDetails;
};

export type DataConnectionReplacements = {
  NAMESPACE: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_DEFAULT_REGION: string;
  AWS_S3_BUCKET: string;
  AWS_S3_ENDPOINT: string;
  AWS_SECRET_ACCESS_KEY: string;
};

export type DataConnectionUriReplacements = {
  NAMESPACE: string;
  MODEL_URI: string;
  CONNECTION_NAME: string;
};

export type DspaSecretReplacements = {
  DSPA_SECRET_NAME: string;
  NAMESPACE: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
};

export type DspaReplacements = {
  DSPA_SECRET_NAME: string;
  NAMESPACE: string;
  AWS_S3_BUCKET: string;
  AWS_REGION: string;
  AWS_S3_HOST: string;
  AWS_S3_SCHEME: string;
  MLFLOW_INTEGRATION_MODE: string;
  MLFLOW_INJECT_USER_ENV_VARS: string;
  PIPELINE_STORE: string;
};

export type StorageClassConfig = {
  isDefault: boolean;
  isEnabled: boolean;
  displayName: string;
  description?: string;
  accessModeSettings?: SCAccessMode;
};

export type SCReplacements = {
  SC_NAME: string;
  SC_IS_DEFAULT: string;
  SC_IS_ENABLED: string;
  SC_ACCESS_MODE: string;
  SC_PROVISIONER: string;
};

export type PVCReplacements = {
  NAMESPACE: string;
  PVC_NAME: string;
  PVC_DISPLAY_NAME: string;
  PVC_SIZE: string;
  STORAGE_CLASS: string;
  notebookImage?: string;
  hardwareProfileName?: string;
};

export type PVCLoaderPodReplacements = {
  NAMESPACE: string;
  PVC_NAME: string;
  AWS_S3_BUCKET: string;
  AWS_DEFAULT_REGION: string;
  AWS_S3_ENDPOINT: string;
  AWS_ACCESS_KEY_ID: string;
  AWS_SECRET_ACCESS_KEY: string;
  POD_NAME: string;
  MODEL_PATH: string;
};

export type WBEditTestData = {
  editTestNamespace: string;
  editedTestNamespace: string;
  editedTestDescription: string;
  pvcEditDisplayName: string;
  pvcStorageName: string;
  connectionDescription: string;
  notebookImage: string;
  hardwareProfileName: string;
};

export type KueueWorkbenchTestData = {
  projectName: string;
  flavorName: string;
  clusterQueueName: string;
  localQueueName: string;
  hardwareProfileName: string;
  hardwareProfileDisplayName: string;
  cpuQuota: number;
  memoryQuota: number;
  sectionTab: string;
  notebookImage: string;
};

export type KueueWorkbenchLifecycleTestData = KueueWorkbenchTestData & {
  updatedCpuQuota: number;
  updatedMemoryQuota: number;
  exceededQuotaMessage: string;
  queuedCpuQuota: number;
  queuedMemoryQuota: number;
  waitingForQuotaMessage: string;
};

export type KueueQuotaUsageNavigationTestData = {
  managedProjectName: string;
  nonKueueManagedProjectName: string;
  resourceFlavorName: string;
  parentCohortName: string;
  cohortName: string;
  emptyCohortName: string;
  cohortClusterQueueName: string;
  standaloneClusterQueueName: string;
  localQueueName: string;
  acceleratorResourceName: string;
  acceleratorQuota: number;
  cohortTypeLabel: string;
  clusterQueueTypeLabel: string;
};

export type InfrastructureWorkloadsTestData = {
  managedProjectName: string;
  nonKueueProjectName: string;
  emptyProjectName: string;
  trainJobName: string;
  trainingRuntimeName: string;
  managedProjectWorkbenchName: string;
  nonKueueProjectWorkbenchName: string;
  resourceFlavorName: string;
  clusterQueueName: string;
  localQueueName: string;
  initialCpuQuota: number;
  memoryQuota: number;
  notebookImage: string;
  hardwareProfileName: string;
  nonKueueLabel: string;
  priorityClassColumnLabel: string;
  expectedQueuePosition: number;
};

export type WBControlSuiteTestData = {
  controlSuiteTestNamespace: string;
  controlSuiteTestDescription: string;
  notebookImage: string;
  hardwareProfileName: string;
};

export type WBVariablesTestData = {
  wbVariablesTestNamespace: string;
  wbVariablesTestDescription: string;
  configMapYamlPath: string;
  secretYamlPath: string;
  MY_VAR2: string;
  MY_VAR1: string;
  FAKE_ID: string;
  FAKE_VALUE: string;
  FAKE_SECRET_KEY: string;
  FAKE_SECRET_VALUE: string;
  FAKE_CM_KEY: string;
  FAKE_CM_VALUE: string;
  notebookImage: string;
  hardwareProfileName: string;
};

export type WBTolerationsTestData = {
  wbTolerationsTestNamespace: string;
  wbTolerationsTestDescription: string;
  workbenchName: string;
  notebookImageName: string;
  resourceYamlPath: string;
  hardwareProfileName: string;
  tolerationValue: string;
  hardwareProfileDeploymentSize: string;
  hardwareProfileDisplayName?: string;
  hardwareProfileDescription?: string;
  deleteModalMessage?: string;
  deletedStatusBadge: string;
};

export type WBNodeSelectorsTestData = {
  testNamespace: string;
  testDescription: string;
  workbenchNameA: string;
  workbenchNameB: string;
  notebookImageName: string;
  resourceYamlPathA: string;
  resourceYamlPathB: string;
  hardwareProfileNameA: string;
  hardwareProfileNameB: string;
  hardwareProfileDeploymentSizeA: string;
  hardwareProfileDeploymentSizeB: string;
  nodeSelectorKey: string;
  nodeSelectorValue: string;
  tolerationValue: string;
};

export type ModifyHardwareProfileTestData = {
  wbTolerationsTestNamespace: string;
  wbTolerationsTestDescription: string;
  workbenchName: string;
  notebookImageName: string;
  resourceYamlPathA: string;
  resourceYamlPathB: string;
  hardwareProfileNameA: string;
  hardwareProfileNameB: string;
  hardwareProfileDisplayNameA: string;
  hardwareProfileDisplayNameB: string;
  tolerationValueA: string;
  tolerationValueB: string;
  tolerationKeyA: string;
  tolerationKeyB: string;
  hardwareProfileDeploymentSizeA: string;
  hardwareProfileDeploymentSizeB: string;
};

export type WBStatusTestData = {
  wbStatusTestNamespace: string;
  wbStatusTestDescription: string;
  notebookImage: string;
  hardwareProfileName: string;
  createdContainerEventPattern: string;
  startedContainerEventPattern: string;
  pulledImageEventText: string;
};

export type WBStorageClassesTestData = {
  projectName: string;
  storageClassRWO: string;
  storageClassMultiAccess: string;
  workbenchRWO: string;
  workbenchMultiAccessA: string;
  workbenchMultiAccessB: string;
  storageRWO: string;
  storageMultiAccess: string;
  notebookImage: string;
  hardwareProfileName: string;
  mountPathA: string;
  mountPathB: string;
  mountPathC: string;
  isS390x?: boolean;
};

export type ClusterStorageAccessModesTestData = {
  projectName: string;
  storageClassRWO: string;
  storageClassRWX: string;
  storageClassROX: string;
  storageClassRWOP: string;
  storageClassMultiAccess: string;
  storageName: string;
  storageDescription: string;
};

export type WBNegativeTestsData = {
  wbNegativeTestNamespace: string;
  hardwareProfileName: string;
  resourceYamlPath: string;
  invalidResourceNames: string[];
  notebookImage: string;
};

export type WBImagesTestData = {
  wbImagesTestNamespace: string;
};

export type StandaloneNotebookTestData = {
  notebookImage: string;
  notebookPodPrefix: string;
};

export type CommandLineResult = {
  exitCode: number;
  stdout: string;
  stderr: string;
};

export type FileMapping = Record<string, string>;

export type SharedE2EModel = {
  namespace: string;
  name: string;
  modelId: string;
  endpoint: string;
  maas: {
    modelAlias: string;
    subscriptionName: string;
  };
};

// Test credentials for the long-lived MaaS Portal Keycloak (ensure mode).
export type MaaSPortalKeycloakConfig = {
  CLIENT_SECRET: string;
  ADMIN_USER: { USERNAME: string; PASSWORD: string };
  USER: { USERNAME: string; PASSWORD: string };
  OTHER_USERS_PASSWORD: string;
};

export type TestConfig = {
  ODH_DASHBOARD_URL: string;
  ODH_DASHBOARD_CANONICAL_URL?: string;
  OCP_API_URL?: string;
  TEST_USER: UserAuthConfig;
  TEST_USER_3: UserAuthConfig;
  TEST_USER_5: UserAuthConfig;
  OCP_ADMIN_USER: UserAuthConfig;
  S3: AWSS3Buckets;
  AWS_CLI_IMAGE?: string;
  APPLICATIONS_NAMESPACE: NamespaceConfig;
  ODH_DASHBOARD_PROJECT_NAME: string;
  PIP_INDEX_URL: string;
  PIP_TRUSTED_HOST: string;
  NGC_API_KEY: string;
  GEMINI_API_KEY: string;
  OCI_SECRET_VALUE: string;
  OCI_MODEL_URI: string;
  MAAS_URL?: string;
  MAAS_EXTERNAL_PROVIDER_ENDPOINT?: string;
  MAAS_EXTERNAL_PROVIDER_API_KEY?: string;
  ENABLE_MAAS_PORTAL_ONLY_E2E?: boolean | string;
  MAAS_OWNER_GROUPS?: string[] | string;
  MAAS_SUBSCRIPTION_NAMESPACE?: string;
  MAAS_API_KEY?: string;
  HF_API_KEY?: string;
  MAAS_GENERATION_MODEL_ID?: string;
  MAAS_EMBEDDING_MODEL_ID?: string;
  SHARED_E2E_MODEL_FIXTURE?: string;
  SHARED_E2E_MODEL?: SharedE2EModel;
  // BYOIDC cluster authentication settings
  CLUSTER_AUTH?: string;
  CLUSTER_OIDC_ISSUER?: string;
  // Explicit opt-in for the MaaS Portal OIDC E2E, which temporarily changes the default tenant issuer.
  ENABLE_MAAS_PORTAL_E2E?: boolean | string;
  MAAS_PORTAL_E2E_KEYCLOAK_NAMESPACE?: string;
  MAAS_PORTAL_KEYCLOAK?: MaaSPortalKeycloakConfig;
  FILEMAPPING?: FileMapping;
};

export type DataScienceProjectData = {
  projectDisplayName: string;
  projectDescription: string;
  projectResourceName: string;
  projectPermissionResourceName: string;
  projectContributorResourceName: string;
  projectEditName: string;
  projectEditDescription: string;
  projectEditResourceName: string;
  projectEditUpdatedName: string;
  projectSingleModelDisplayName: string;
  projectSingleModelResourceName: string;
  singleModelName: string;
  modelLocationType: string;
  modelFilePath: string;
  modelLocationURI: string;
  modelType: string;
  projectSingleModelAdminDisplayName: string;
  projectSingleModelAdminResourceName: string;
  singleModelAdminName: string;
  modelOpenVinoPath: string;
  modelOpenVinoExamplePath: string;
  projectDCResourceName: string;
  projectPVStorageResourceName: string;
  pvStorageName: string;
  pvStorageDescription: string;
  pvStorageNameEdited: string;
  invalidResourceNames: string[];
  modelFormat: string;
  servingRuntime: string;
  servingRuntimeVersion: string;
  servingRuntimeVersionStatus: string;
  modelStatus: string;
  hardwareProfileName: string;
  resourceType: string;
  resourceApiVersion: string;
  existingImage: string;
  replaceImage: string;
  replaceImageArm64?: string;
  secretName1: string;
  secretName2: string;
  connectionNameSuffix: string;
  adminRoleName: string;
  contributorRoleName: string;
  contributorK8sRoleName: string;
  connectionDescription: string;
  userSubjectKind: string;
  groupSubjectKind: string;
  yamlEditorModelName: string;
  yamlEditorModelPathArm64?: string;
  legacyServingRuntime?: string;
  legacyModelLocationURI?: string;
  legacyHardwareProfileName?: string;
  subscriptionDisplayName: string;
  subscriptionName: string;
  subscriptionNamespace: string;
  llmInferenceServiceConfigDisplayName: string;
  llmInferenceServiceConfigName: string;
  llmInferenceServiceConfigContainerImage: string;
  deploymentMethod: 'llm-inference-service-llmd' | 'llm-inference-service-simple-vllm' | 'legacy';
  awsBucket?: 'BUCKET_1' | 'BUCKET_3';
  servingRuntimeName?: string;
  servingRuntimeYamlPath?: string;
  llmInferenceServiceConfigYamlPath?: string;
  yamlEditorModelYamlPath?: string;
  singleModelResourceName?: string;
};

export type NIMProjectScopedTestData = {
  projectNamePrefix: string;
  modelNamePrefix: string;
  modelDescription: string;
  nimImageNameWithGpu: string;
  nimImageNameWithoutGpu: string;
  nimModelId: string;
  hardwareProfileName: string;
  hardwareProfileYamlPath: string;
  pvcNamePrefix: string;
  pvcSizeGi: number;
  tokenDisplayName: string;
};

export type RoutingTestData = DataScienceProjectData & {
  routingConfigName: string;
  routingConfigFixture: string;
  topologyTypeTestId: string;
  topologyTypeLabel: string;
  configSourceEditorKey: string;
  modelLocationURI: string;
  deploymentMethod: string;
  defaultRoutingLabel: string;
};

/** Gateway MultiSelection option identity (UI label is `${name} | ${namespace}`). */
export type MultiGatewayFixtureRef = {
  name: string;
  namespace: string;
};

export type MultiGatewayTestData = DataScienceProjectData & {
  gatewayA: MultiGatewayFixtureRef;
  gatewayB: MultiGatewayFixtureRef;
  cpuContainerImage: string;
};

export type AcceleratorTestData = DataScienceProjectData & {
  unsupportedAcceleratorConfigFixturePath: string;
  acceleratorConfigName: string;
  version: string;
  replaceSourceString: string;
  replaceTargetString: string;
};

export type RuntimeLibraryInstallTestData = {
  searchTerm: string;
  resourceNamePrefix: string;
  displayNamePrefix: string;
  resourceKind: string;
  resourceApiVersion: string;
  listPath: string;
};

export type RuntimeLibraryTemplateTestData = RuntimeLibraryInstallTestData & {
  templateKind: string;
  templateApiVersion: string;
  modelServingSupport: string[];
};

export type RuntimeLibraryAcceleratorTestData = RuntimeLibraryInstallTestData & {
  editedVersion: string;
  configType: string;
};

export type ServingRuntimeSettingsTestData = DataScienceProjectData & {
  servingRuntimeId: string;
  servingRuntimeDisplayName: string;
  unsupportedServingRuntimeYamlFixturePath: string;
  apiProtocol: string;
  replaceSourceString: string;
  replaceTargetString: string;
};

export type ModelCapabilitiesTestData = DataScienceProjectData & {
  wellKnownCapabilities: string[];
  customCapabilities: string[];
  modelName: string;
  awsBucket: 'BUCKET_1' | 'BUCKET_3';
  uriConnectionName: string;
  uriConnectionModelUri: string;
};

export type NotebookImageData = {
  codeserverImageName: string;
};

export type SettingsTestData = {
  pvcDefaultSize: number;
};

export type NotebookController = {
  enabled: boolean;
  pvcSize: string;
};

export type DashboardConfig = {
  dashboardConfig: {
    disableModelServing: boolean;
    disableKServe: boolean;
  };
  notebookController: NotebookController;
  [key: string]: unknown;
};

export type NotebookControllerConfig = {
  ADD_FSGROUP: string;
  CLUSTER_DOMAIN: string;
  CULL_IDLE_TIME: string;
  ENABLE_CULLING: string;
  IDLENESS_CHECK_PERIOD: string;
  ISTIO_GATEWAY: string;
  ISTIO_HOST: string;
  USE_ISTIO: string;
};

export type NotebookControllerCullerConfig = {
  CULL_IDLE_TIME: string;
  ENABLE_CULLING: string;
  IDLENESS_CHECK_PERIOD: string;
};

export type ResourceData = {
  kind: string;
  labelSelector: string;
  createdName: string;
  metaDataName: string;
  description: string;
  yamlPath: string;
};

export type ResourcesData = {
  resources: {
    CustomQuickStart: ResourceData[];
    CustomApplication: ResourceData[];
    CustomHowTo: ResourceData[];
    CustomTutorial: ResourceData[];
  };
};

export type HardwareProfilesData = {
  hardwareProfileName: string;
  hardwareProfileDescription: string;
  hardwareProfileEditedDescription: string;
  updatedHardwareProfileName: string;
  projectNamespace: string;
  projectDescription: string;
  workbenchName: string;
  hardwareProfileDeploymentSize: string;
  notebookImageName: string;
  editWorkbenchAction: string;
  settingsHardwareProfilesUrl: string;
};

export type NamespaceConfig = {
  APPLICATIONS_NAMESPACE: string;
};

export enum OOTBConnectionTypes {
  s3 = 'S3 compatible object storage - v1',
  uri = 'URI - v1',
  oci = 'OCI compliant registry - v1',
}

export type OOTBConnectionTypesData = {
  s3: OOTBConnectionTypes.s3;
  uri: OOTBConnectionTypes.uri;
  oci: OOTBConnectionTypes.oci;
  projectResourceName: string;
  connectionTypeName: string;
  connectionTypeDescription: string;
  connectionTypeCategory: string[];
  connectionTypeModelServingCompatibleType: string[];
  connectionTypeSectionHeading: string;
  connectionTypeSectionHeadingDescription: string;
  connectionTypeAddFieldName: string;
  connectionTypeAddFieldDescription: string;
  connectionTypeAddFieldType: string;
  connectionTypeAddFieldDefaultValue: string;
  modelLocation: string;
};

export type WorkloadMetricsTestData = {
  projectName: string;
  resourceFlavour: string;
  clusterQueue: string;
  localQueue: string;
  cpuQuota: number;
  memoryQuota: number;
  refreshIntervals: string[];
};

export type DeployOCIModelData = {
  projectName: string;
  connectionName: string;
  ociRegistryHost: string;
  modelDeploymentName: string;
  modelFormat: string;
  servingRuntime: string;
  modelOciUri?: string;
  servingRuntimeName?: string;
  servingRuntimeYamlPath?: string;
};

export type ModelTolerationsTestData = {
  modelServingTolerationsTestNamespace: string;
  resourceYamlPath: string;
  hardwareProfileName: string;
  tolerationValue: string;
  hardwareProfileDeploymentSize: string;
  modelName: string;
  dataConnectionName: string;
  modelFilePath: string;
  modelFormat: string;
  servingRuntime: string;
  clusterRole?: string;
  isS390x?: boolean;
  servingRuntimeName?: string;
  servingRuntimeYamlPath?: string;
  inferenceServicePatch?: string;
};

export type NotebookTolerationsTestData = {
  codeserverImageName: string;
  notebookImageName: string;
  resourceYamlPath: string;
  hardwareProfileName: string;
  tolerationKey: string;
  tolerationOperator: string;
  tolerationValue: string;
  podPrefix: string;
  podReadyTimeout: string;
  hardwareProfileDeploymentSize: string;
};

export type ModelRegistryTestData = {
  registryNamePrefix: string;
  createRegistryName: string;
  // Model Registry Operator Configuration
  operatorDeploymentName: string;
  // First model (Object Storage)
  objectStorageModelName: string;
  objectStorageModelDescription: string;
  version1Name: string;
  version1Description: string;
  modelFormatOnnx: string;
  formatVersion1_0: string;
  objectStorageEndpoint: string;
  objectStorageBucket: string;
  objectStorageRegion: string;
  objectStoragePath: string;
  modelOpenVinoPath: string;
  // Second model (URI)
  uriModelName: string;
  uriModelDescription: string;
  uriVersion1Description: string;
  modelFormatPytorch: string;
  formatVersion2_0: string;
  uriPrimary: string;
  modelFormat: string;
  servingRuntime: string;
  servingRuntimeS390x: string;
  servingRuntimeX86: string;
  servingRuntimeArm64: string;
  servingRuntimeArm64YamlPath: string;
  // New version registration (Versions view)
  version2Name: string;
  version2Description: string;
  modelFormatTensorflow: string;
  formatVersion3_0: string;
  uriVersion2: string;
  /** Standard KServe (Knative/Serverless) — status.deploymentMode is 'Standard'. */
  deploymentType: string;
  /**
   * KServe RawDeployment — status.deploymentMode is 'RawDeployment'.
   * Terminal load failures are signalled by:
   *   targetModelState === 'FailedToLoad'
   *   transitionStatus === 'BlockedByFailedLoad'
   *   modelStatus.lastFailureInfo.reason / .message
   */
  rawDeploymentType: string;

  newNameSuffix: string;
  newDescription: string;
  deployProjectNamePrefix: string;

  // Permissions management configuration
  permissionsRegistryNamePrefix: string;
  testProjectNamePrefix: string;
  rhodsUsersGroup: string;

  // Database credentials
  mysqlUsername: string;
  postgresUsername: string;
  databasePassword: string;

  // Default database form values
  defaultMysqlPort: string;
  defaultPostgresPort: string;
  defaultDatabaseName: string;
  defaultPostgresDatabaseName: string;
  statusAvailable: string;

  // Database configuration testing
  databaseName: string;
  newDatabaseHost: string;
  newDatabasePort: string;
  newDatabaseName: string;
  newDatabaseUsername: string;
  newDatabasePassword: string;

  // Object storage paths
  objectStoragePathV2: string;

  // OCI Register and Store
  ociModelName: string;
  ociModelDescription: string;
  ociVersionName: string;
  ociVersionDescription: string;
  ociModelFormat: string;
  ociModelFormatVersion: string;
  ociJobName: string;
  ociSourceEndpoint: string;
  ociSourceBucket: string;
  ociSourceRegion: string;
  ociSourcePath: string;
  ociTransferJobStartedNotification: string;
  ociTransferJobFailedNotification: string;
  ociDestinationRegistry: string;
  ociDestinationUri: string;
  ociDestinationUsername: string;
  ociDestinationPassword: string;

  // OCI Register and Store — URI origin variant
  ociUriModelName: string;
  ociUriJobName: string;
  ociUriOriginUri: string;

  // Custom properties retention test configuration
  modelNamePrefix: string;
  modelDescription: string;
  versionName: string;
  versionDescription: string;
  sourceModelFormat: string;
  sourceModelFormatVersion: string;
  modelCustomProperties: Array<{ key: string; value: string }>;
  versionCustomProperties: Array<{ key: string; value: string }>;
  newVersionPropertyKey: string;
  newVersionPropertyValue: string;

  // Hardware profile configuration
  hardwareProfileName: string;
  hardwareProfileYamlPath: string;

  // Advanced settings — serving runtime args and environment variables
  servingRuntimeArgs: string;
  envVars: Array<{ name: string; value: string }>;
};

export type ManageRegistryPermissionsTestData = {
  registryNamePrefix: string;
  testProjectNamePrefix: string;
  rhodsUsersGroup: string;
  // Model Registry Operator Configuration
  operatorDeploymentName: string;
};

export enum AccessMode {
  RWO = 'ReadWriteOnce',
  RWX = 'ReadWriteMany',
  ROX = 'ReadOnlyMany',
  RWOP = 'ReadWriteOncePod',
}

export const AccessModeLabelMap: Record<AccessMode, string> = {
  [AccessMode.RWO]: 'RWO',
  [AccessMode.RWX]: 'RWX',
  [AccessMode.ROX]: 'ROX',
  [AccessMode.RWOP]: 'RWOP',
};

export enum NotebookStatusLabel {
  Ready = 'Ready',
  Starting = 'Starting',
  Stopping = 'Stopping',
  Stopped = 'Stopped',
  Failed = 'Failed',
}

export type SCAccessMode = {
  ReadWriteOnce?: boolean;
  ReadWriteMany?: boolean;
  ReadOnlyMany?: boolean;
  ReadWriteOncePod?: boolean;
};

export type ResourcesFiltersTestData = {
  enabledFilterId: string;
  notEnabledFilterId: string;
  resourceTypeFilters: string[];
  providerTypeFilter: string;
  multiFilterIds: string[];
  multiFilterCountId: string;
  rhoaiProviderFilters: string[];
};

export type FeatureStoreTestData = {
  projectName: string;
  feastInstanceName: string;
  feastCreditScoringProject: string;
  feastDriverRankingProject: string;
  datasetName: string;
  featureServiceName: string;
  dspProjectName: string;
  workbenchName: string;
  sectionTab: string;
  notebookImage: string;
  hardwareProfileName: string;
};

export type FeatureStoreAdminLifecycleTestData = {
  createPageTitle: string;
  managePageTitle: string;
  statusReady: string;
  wizardSteps: {
    details: string;
    registry: string;
    onlineOfflineStores: string;
    advancedOptions: string;
    review: string;
  };
  expandedDetails: {
    feastProject: string;
    conditions: string;
  };
  deleteAction: string;
};

export type GenAiTestData = {
  projectNamePrefix: string;
  projectDescription: string;
  connectionName: string;
  connectionDescription: string;
  connectionType: string;
  connectionURI: string;
  modelDeploymentName: string;
  inferenceServiceName: string;
  modelType: string;
  servingRuntime: string;
  servingRuntimeArm64: string;
  servingRuntimeYamlPath: string;
  servingRuntimeArm64YamlPath: string;
  testMessage: string;
  cpuRequested: number;
  cpuLimit: number;
  memoryRequested: number;
  memoryLimit: number;
  hardwareProfileResourceYamlPath: string;
  hardwareProfileName: string;
  hardwareProfileDeploymentSize: string;
  configMapName: string;
  playgroundServiceName: string;
  servingRuntimesPath: string;
};

export type GenAiMaaSTestData = {
  llmInferenceServiceFixturePath: string;
  subscriptionFixturePath: string;
  authPolicyFixturePath: string;
  phase: string;
  playgroundServiceName: string;
  playgroundPodPrefix: string;
  playgroundPodReadyTimeout: string;
  testMessage: string;
};

export type GenAiTracingTestData = {
  modelId: string;
  modelType: string;
  displayName: string;
  endpointUrl: string;
  lsdServiceName: string;
  lsdPodPrefix: string;
  lsdPodReadyTimeout: string;
  tracing: {
    testPrompt: string;
    mlflowTraceDetailExpectedSpans: string[];
    openTelemetryCondition: string;
    tempoCondition: string;
  };
};

export type CustomEndpointTestData = {
  modelId: string;
  modelType: string;
  displayName: string;
  endpointUrl: string;
  testMessage: string;
  lsdServiceName: string;
  lsdPodPrefix: string;
  lsdPodReadyTimeout: string;
  prompt: {
    name: string;
    template: string;
    commitMessage: string;
    testMessageWithPrompt: string;
    variableName: string;
    variableValue: string;
  };
  prompt2: {
    name: string;
    template: string;
    commitMessage: string;
  };
  rag: {
    fileName: string;
    fixturePath: string;
    testQuestion: string;
    expectedContentFragment: string;
  };
  guardrails: {
    safeMessage: string;
    maliciousMessage: string;
  };
  agent: {
    name: string;
    description: string;
  };
  mcp: {
    configMapName: string;
    namespace: string;
    serverKey: string;
    serverName: string;
    image: string;
    serverDescription: string;
    testQuestion: string;
  };
};

export type ExternalVectorStoreTestData = {
  model: {
    id: string;
    displayName: string;
    endpointUrl: string;
  };
  provider: {
    id: string;
    type: string;
    resourceName: string;
    credentialsSecretName: string;
    database: string;
    user: string;
    password: string;
  };
  vectorStore: {
    id: string;
    name: string;
    description: string;
    embeddingModel: string;
    embeddingModelId: string;
    embeddingDimension: number;
  };
  seed: {
    id: string;
    fileId: string;
    fileName: string;
    content: string;
    question: string;
    expectedContentFragment: string;
  };
  llamaStack: {
    deploymentName: string;
    serviceName: string;
  };
};

/** Shared fixture fields used by the Eval Hub E2E tests. */
export type EvalHubTestData = {
  projectNamePrefix: string;
  evalHubCrName: string;
  evalHubInstanceResourceYamlPath: string;
  mlflowInstanceResourceYamlPath: string;
  /** Title text on the benchmark card to select (must match provider catalog on the cluster). */
  benchmarkCardTitle: string;
  /** Provider ID of the benchmark card to select (must match provider catalog on the cluster). */
  benchmarkProviderId: string;
  /** Benchmark ID of the benchmark card to select (must match provider catalog on the cluster). */
  benchmarkId: string;
  /** Value entered through the benchmark's dedicated Num examples field. */
  numExamples?: number;
  /** Model name sent to the inference API (matches vLLM `--served-model-name`). */
  inferenceModelName: string;
  /** MLflow experiment name entered when starting an evaluation. */
  mlflowExperimentName: string;
  /** JSON object string of additional benchmark parameters (valid JSON object). */
  additionalBenchmarkParams: string;
  /** OCI URI for the model (e.g. `oci://quay.io/.../llama-3.2-1b-instruct`). */
  modelOciUri: string;
  /** Name of the InferenceService CR created in the tenant namespace. */
  inferenceServiceName: string;
  /** Fixture path for the vLLM ServingRuntime YAML applied to the tenant namespace. */
  servingRuntimeYamlPath: string;
  /** Fixture path for the HardwareProfile CR. */
  hardwareProfileResourceYamlPath: string;
};

export type EvalHubBenchmarkSuiteTestData = Omit<
  EvalHubTestData,
  'benchmarkCardTitle' | 'benchmarkProviderId' | 'benchmarkId'
> & {
  /** Base name for the tenant suite created by this spec. */
  suiteName: string;
  /** Category IDs assigned to suites created from this fixture. */
  suiteDomains: string[];
  /** Provider ID used to disambiguate benchmark IDs in the catalog. */
  benchmarkProviderId: string;
  /** LM Evaluation Harness benchmarks added to each tenant suite. */
  benchmarks: {
    id: string;
    name: string;
    /** Value entered through this benchmark's dedicated Num examples field. */
    numExamples: number;
  }[];
  /** Benchmark IDs expected on the completed suite results page. */
  expectedBenchmarkIds: string[];
  /** Curated system collection ID used by the Gallery Run scenario. */
  curatedCollectionId?: string;
  /** Runtime sample limit applied to every benchmark in the curated Gallery Run request. */
  curatedRunNumExamples?: number;
};

export type ModelCatalogSourceTestData = {
  validatedSourceName: string;
  validatedSourceId: string;
  otherSourceName: string;
  otherSourceId: string;
  toolCallingLabel: string;
  toolCallingArg: string;
  /** Catalog card title of a model that has servingConfig tool-calling args. */
  toolCallingModelName: string;
};

export type ModelAsAServiceTestData = {
  projectResourceName: string;
  singleModelName: string;
  singleModelDescription: string;
  llmInferenceServiceConfigName: string;
  llmInferenceServiceConfigContainerImage: string;
  llmInferenceServiceFixturePath: string;
  hardwareProfileName: string;
  modelLocationURI: string;
  connectionNameSuffix: string;
  subscriptionName: string;
  subscriptionNamespace: string;
  subscriptionDescription: string;
  subscriptionPriority: number;
  subscriptionGroups: string[];
  policiesName: string;
  policiesDescription: string;
  policiesGroups: string[];
  tokenRateLimit: { limit: string; window: string; unit: string };
  policiesGroupsCount: number;
  policiesModelsCount: number;
  apiKeyName: string;
  apiKeyDescription: string;
  apiKeyExpirationTimeId: string;
  apiKeyExpirationTime: string;
  apiKeyExpirationTimeInvalid: string;
  phase: string;
  apiKeyStatus: {
    active: string;
    expired: string;
    revoked: string;
  };
  apiKeyCount: number;
  apiVersion: string;
  kind: string;
};

export type ExternalModelTestData = {
  kind: string;
  projectResourceName: string;
  existingSecretName: string;
  createSecretName: string;
  externalProviderName: string;
  providerDescription: string;
  providerReferenceName: string;
  externalModelName: string;
  externalModelDescription: string;
  providerType: string;
  providerAuthType: string;
  providerPhase: string;
  providerConfigPair: {
    key: string;
    value: string;
  };
  targetModel: string;
  targetPath: string;
  overrideTargetModel: string;
  weight: number;
  weightPercentage: number;
  providerRef: {
    displayName: string;
    providerType: string;
    newSecret: {
      name: string;
      apiKey: string;
    };
  };
  pathPlaceholderKey: string;
};

export enum ApiKeyStatus {
  active = 'Active',
  expired = 'Expired',
  revoked = 'Revoked',
}

export enum PhaseStatus {
  ACTIVE = 'Active',
  READY = 'Ready',
  PENDING = 'Pending',
  FAILED = 'Failed',
  INVALID = 'Invalid',
  DEGRADED = 'Degraded',
  UNAVAILABLE = 'Unavailable',
  UNHEALTHY = 'Unhealthy',
  UNKNOWN = 'Unknown',
}

export enum APIFormat {
  OPENAI_CHAT = 'OpenAI Chat',
  MESSAGES = 'Anthropic Messages',
}

export enum Path {
  OPENAI_CHAT = '/v1/chat/completions',
  MESSAGES = '/v1/messages',
}

export type TrainJobTestData = {
  projectName: string;
  trainJobName: string;
  trainingRuntimeName: string;
  flavorName: string;
  clusterQueueName: string;
  localQueueName: string;
  cpuQuota: number;
  memoryQuota: number;
  gpuQuota: number;
};

/** E2E fixture for RayJob pause / scale / delete (RHOAIENG-56125). */
export type RayJobE2eTestData = {
  projectName: string;
  rayJobName: string;
  flavorName: string;
  clusterQueueName: string;
  localQueueName: string;
  cpuQuota: number;
  memoryQuota: number;
  gpuQuota: number;
  workerGroupName: string;
  rayImage: string;
  rayImageArm64: string;
  rayVersion: string;
};

export type RayJobTestData = {
  projectName: string;
  rayJobName: string;
  rayImage: string;
  rayImageArm64: string;
  flavorName: string;
  clusterQueueName: string;
  localQueueName: string;
  cpuQuota: number;
  memoryQuota: number;
  gpuQuota: number;
};

export type PipelineTestData = {
  projectNamePrefix: string;
  pipelineName: string;
  pipelineDescription: string;
  runName: string;
  runDescription: string;
  experimentName: string;
  dspaSecretName: string;
  pipelineUrl: string;
};

export type PromptManagementPromptData = {
  name: string;
  versionLabel: string;
  template: string;
  commitMessage: string;
};

export type PromptManagementTestData = {
  projectName: string;
  prompts: PromptManagementPromptData[];
};

export type MlflowExperimentRunData = {
  name: string;
  parameters: Record<string, string>;
  metrics: Record<string, string>;
};

export type MlflowExperimentData = {
  name: string;
  renamedName: string;
};

export type AutomlTestData = {
  projectNamePrefix: string;
  dspaSecretName: string;
  secretName: string;
  runName: string;
  runDescription: string;
  trainingDataFile: string;
  validationDataFile?: string;
  taskType: 'binary' | 'multiclass' | 'regression' | 'timeseries';
  awsBucket: 'BUCKET_2' | 'BUCKET_3';
  // AutoGluon preset ('speed' or 'balanced')
  preset?: string;
  // Number of top models to train (min 1, default 3)
  topN?: number;
  // Optimization metric
  defaultMetricLabel?: string;
  changedMetricKey?: string;
  changedMetricLabel?: string;
  // Tabular task types (binary, multiclass, regression)
  labelColumn?: string;
  // Timeseries task type
  targetColumn?: string;
  idColumn?: string;
  timestampColumn?: string;
};

export type AutomlConfigurationTestData = Pick<
  AutomlTestData,
  'projectNamePrefix' | 'dspaSecretName' | 'awsBucket'
> & {
  completedRunStatus: string;
  defaultPreset: string;
  changedPreset: string;
  recommendedBadgeLabel: string;
  defaultMetricKeys: Record<AutomlTestData['taskType'], string>;
  topModels: {
    min: number;
  };
  singleSeriesTrainingDataFile: string;
  autoGeneratedIdLabel: string;
  columnPlaceholder: string;
  reconfigure: {
    runNameSuffix: string;
    preset: string;
    topN: number;
  };
  replacementDataset: {
    trainingDataFile: string;
    targetColumn: string;
    timestampColumn: string;
    idColumn: string;
  };
  invalidDatasets: Record<
    'noDataRows' | 'insufficientRows',
    { trainingDataFile: string; errorMessage: string }
  >;
  predictionLength: {
    default: number;
    changed: number;
  };
};

export type MlflowExperimentsTestData = {
  projectName: string;
  experiments: MlflowExperimentData[];
  runs: MlflowExperimentRunData[];
  nonExistentExperiment: string;
};

export type MlflowAgentObservabilityTestData = {
  projectName: string;
  experimentName: string;
};

export type AutoragTestData = {
  projectNamePrefix: string;
  dspaSecretName: string;
  s3SecretName: string;
  maasSecretName: string;
  vectorDbSecretName: string;
  runName: string;
  runDescription: string;
  documentFile: string;
  evaluationFile: string;
  awsBucket: 'BUCKET_2' | 'BUCKET_3';
  maxRagPatterns: number;
  optimizationMetric?: string;
};

export type AgentRuntimesTestData = {
  pageTitle: string;
  projectResourceName: string;
  filterSearchTerm: string;
  filterOptionStatus: string;
  statusPending: string;
  statusReady: string;
};

export type MlflowIrisRunData = {
  name: string;
  description: string;
  neighbors: string;
  standardScaler: 'true' | 'false';
};

export type MlflowPipelineIntegrationTestData = {
  projectNamePrefix: string;
  dspaSecretName: string;
  pipelineName: string;
  pipelineDescription: string;
  experimentName: string;
  mlflowExperimentName: string;
  run1: MlflowIrisRunData;
  run2: MlflowIrisRunData;
};
