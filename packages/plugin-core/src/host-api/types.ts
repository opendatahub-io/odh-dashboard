import type * as React from 'react';
import type {
  AccessReviewResourceAttributes,
  Connection,
  ConnectionTypeConfigMapObj,
  DashboardConfigKind,
  K8sResourceCommon,
  K8sWatchResult,
  NamespaceApplicationCase,
  PersistentVolumeClaimKind,
  ProjectKind,
  SecretKind,
  TemplateKind,
} from '@odh-dashboard/k8s-core';
import type { ConnectionTypeFormFieldsProps } from '../extension-points/connection-types';

export type { K8sWatchResult } from '@odh-dashboard/k8s-core';

/** Matches the shape of ui-core's `FetchState` without importing it. */
export type HostApiFetchState<T> = [
  data: T,
  loaded: boolean,
  loadError: Error | undefined,
  refresh: () => Promise<T | undefined>,
];

export type ModelServingPlatformEnabled = {
  kServe: boolean;
  LLMd: boolean;
};

export type ClusterSettingsType = {
  userTrackingEnabled: boolean;
  pvcSize: number;
  cullerTimeout: number;
  modelServingPlatformEnabled: ModelServingPlatformEnabled;
  isDistributedInferencingDefault?: boolean;
  defaultDeploymentStrategy?: string;
  globalMLflowNamespaces?: string[];
};

/** Shared host services provided by `HostApiCoreContext`. */
export type HostApiCoreServices = {
  /** Namespace where the dashboard operator is installed. */
  dashboardNamespace: string;

  /** Host-reported caller identity. Changes trigger fresh access reviews. */
  userName?: string;

  /**
   * Keep access reviews pending while retrying rejected `checkAccess` calls. Rejections settle
   * as denials by default or after retries are exhausted.
   */
  retryFailedAccessReviews?: boolean;

  /** Check the current user's permission via SelfSubjectAccessReview. */
  checkAccess: (attrs: Required<AccessReviewResourceAttributes>) => Promise<boolean>;

  /** Recheck access without compatibility fallbacks. Only an explicit grant returns true. */
  recheckAccess?: HostApiCoreServices['checkAccess'];

  /** Fetch the DashboardConfig CR. Use `forceRefresh` to request a fresh copy. */
  fetchDashboardConfig: (forceRefresh?: boolean) => Promise<DashboardConfigKind>;

  fetchClusterSettings: () => Promise<ClusterSettingsType>;

  updateClusterSettings: (
    settings: ClusterSettingsType,
  ) => Promise<{ success: boolean; error: string }>;
};

/** Kubernetes operations provided by `HostApiInfraContext`. */
export type HostApiInfraServices = {
  createSecret: (data: SecretKind, opts?: { dryRun?: boolean }) => Promise<SecretKind>;
  getSecret: (namespace: string, name: string) => Promise<SecretKind>;
  deleteSecret: (namespace: string, name: string) => Promise<unknown>;
  /** List Secrets matching a label selector. */
  getSecretsByLabel: (label: string, namespace: string) => Promise<SecretKind[]>;
  patchSecretWithOwnerReference: (
    secret: SecretKind,
    owner: K8sResourceCommon & { metadata: { name: string } },
    uid: string,
  ) => Promise<SecretKind>;
  /** Set the connection-type protocol annotation. */
  patchSecretWithProtocolAnnotation: (secret: SecretKind, protocol: string) => Promise<SecretKind>;
  /** Create an OpenShift project and return its name. */
  createProject: (
    username: string,
    displayName: string,
    description: string,
    k8sName?: string,
  ) => Promise<string>;
  /** List PVCs managed by the dashboard. */
  getDashboardPvcs: (projectName: string) => Promise<PersistentVolumeClaimKind[]>;
};

/** Domain-specific services provided by `HostApiContext` until they move to their owning packages. */
export type HostApiServices = {
  /** Watch serving runtime templates. */
  useTemplates: (namespace?: string) => K8sWatchResult<TemplateKind[]>;

  /** Mark a serving platform as supported for the project. */
  setProjectServingPlatform: (
    name: string,
    servingPlatform: NamespaceApplicationCase,
    dryRun?: boolean,
  ) => Promise<string>;

  /** Watch connection types, optionally filtering for model-serving compatibility. */
  useWatchConnectionTypes: (
    modelServingCompatible?: boolean,
  ) => HostApiFetchState<ConnectionTypeConfigMapObj[]>;

  /** Watch connections for model serving. */
  useServingConnections: (
    namespace?: string,
    includeDashboardFalse?: boolean,
    skipCompatibilityCheck?: boolean,
  ) => HostApiFetchState<Connection[]>;

  /** Read the serving runtime template order from DashboardConfig. */
  getDashboardConfigTemplateOrder: (ns: string) => Promise<string[]>;

  /** Read disabled serving runtime template names from DashboardConfig. */
  getDashboardConfigTemplateDisablement: (ns: string) => Promise<string[]>;

  isProjectNIMSupported: (currentProject: ProjectKind) => boolean;

  /** Create an OpenShift project using the host-reported caller identity. */
  createProject: (displayName: string, description: string, k8sName?: string) => Promise<string>;

  /** Connection type fields for the deployment wizard. */
  ConnectionTypeFormFields: React.ComponentType<ConnectionTypeFormFieldsProps>;

  contexts: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- React.Context is invariant.
    ProjectDetailsContext: React.Context<any>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- React.Context is invariant.
    ModelServingContext: React.Context<any>;
    ModelServingContextProvider: React.ComponentType<{
      children: React.ReactNode;
      namespace?: string;
      getErrorComponent?: (errorMessage?: string) => React.ReactElement;
    }>;
  };
};

export type SecretOps = Pick<
  HostApiInfraServices,
  | 'createSecret'
  | 'getSecret'
  | 'deleteSecret'
  | 'patchSecretWithOwnerReference'
  | 'patchSecretWithProtocolAnnotation'
>;
