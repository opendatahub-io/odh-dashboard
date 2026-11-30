import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import { k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import {
  DeploymentApiContext,
  HostApiContext,
  HostApiCoreContext,
  HostApiInfraContext,
  type HostApiCoreServices,
  type HostApiInfraServices,
  type HostApiServices,
  type ClusterSettingsType,
  type DeploymentApi,
} from '@odh-dashboard/plugin-core/host-api';
import {
  createSecret,
  deleteSecret,
  getSecret,
  getSecretsByLabel,
} from '@odh-dashboard/k8s-core/api/secrets';
import { SecretModel } from '@odh-dashboard/k8s-core/api/models';
import { LLMInferenceServiceModel } from '@odh-dashboard/llmd-serving/types';
import type { K8sResourceCommon, SecretKind } from '@odh-dashboard/k8s-core';
import { getGatewayOptions } from '@odh-dashboard/model-serving/shared/api/gatewayDiscovery';
import {
  ModelServingDataContext,
  type ModelServingDataServices,
} from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { DashboardNamespaceContext } from './DashboardNamespaceContext';
import { checkAccess } from './checkAccess';
import { k8sFetch } from './k8sFetch';
import type { LLMdDiscovery } from './useLLMdDiscovery';

const ProjectDetailsContext = React.createContext(null);
const MODEL_SERVING_CONTEXT_VALUE = {
  inferenceServices: {
    data: { items: [] },
    loaded: true,
  },
};
const ModelServingContext = React.createContext(MODEL_SERVING_CONTEXT_VALUE);

const ModelServingContextProvider: HostApiServices['contexts']['ModelServingContextProvider'] = ({
  children,
}) => (
  <ModelServingContext.Provider value={MODEL_SERVING_CONTEXT_VALUE}>
    {children}
  </ModelServingContext.Provider>
);

const unsupportedCreateProject: HostApiServices['createProject'] = () =>
  Promise.reject(new Error('Project creation is not available in the RHAII host.'));

const patchSecretWithOwnerReference = (
  secret: SecretKind,
  resource: K8sResourceCommon & { metadata: { name: string } },
  uid: string,
): Promise<SecretKind> =>
  k8sPatchResource({
    model: SecretModel,
    queryOptions: { name: secret.metadata.name, ns: secret.metadata.namespace },
    patches: [
      ...(secret.metadata.resourceVersion
        ? [
            {
              op: 'test' as const,
              path: '/metadata/resourceVersion',
              value: secret.metadata.resourceVersion,
            },
          ]
        : []),
      {
        op: 'add',
        path: '/metadata/ownerReferences',
        value: [
          ...(secret.metadata.ownerReferences || []),
          {
            uid,
            name: resource.metadata.name,
            apiVersion: resource.apiVersion,
            kind: resource.kind,
            blockOwnerDeletion: false,
          },
        ],
      },
    ],
  });

const patchSecretWithProtocolAnnotation = (
  secret: SecretKind,
  protocol: string,
): Promise<SecretKind> =>
  k8sPatchResource({
    model: SecretModel,
    queryOptions: { name: secret.metadata.name, ns: secret.metadata.namespace },
    patches: [
      ...(secret.metadata.resourceVersion
        ? [
            {
              op: 'test' as const,
              path: '/metadata/resourceVersion',
              value: secret.metadata.resourceVersion,
            },
          ]
        : []),
      {
        op: 'add',
        path: '/metadata/annotations/opendatahub.io~1connection-type-protocol',
        value: protocol,
      },
    ],
  });

const createCoreApi = (
  dashboardNamespace: string,
  llmdAvailable: boolean,
): HostApiCoreServices => ({
  dashboardNamespace,
  checkAccess,
  fetchDashboardConfig: () =>
    Promise.reject(new Error('DashboardConfig is not available in the RHAII host.')),
  fetchClusterSettings: () =>
    Promise.resolve<ClusterSettingsType>({
      userTrackingEnabled: false,
      pvcSize: 0,
      cullerTimeout: 0,
      modelServingPlatformEnabled: { kServe: false, LLMd: llmdAvailable },
    }),
  updateClusterSettings: () =>
    Promise.reject(new Error('Cluster settings are not configurable in the RHAII host.')),
});

const infraApi: HostApiInfraServices = {
  createSecret,
  getSecret,
  deleteSecret,
  getSecretsByLabel,
  patchSecretWithOwnerReference,
  patchSecretWithProtocolAnnotation,
  createProject: () =>
    Promise.reject(new Error('Project creation is not available in the RHAII host.')),
  getDashboardPvcs: () => Promise.resolve([]),
};

const hostApi: HostApiServices = {
  useTemplates: () => [[], true, undefined],
  setProjectServingPlatform: (name) => Promise.resolve(name),
  useWatchConnectionTypes: () => [[], true, undefined, () => Promise.resolve([])],
  useServingConnections: () => [[], true, undefined, () => Promise.resolve([])],
  getDashboardConfigTemplateOrder: () => Promise.resolve([]),
  getDashboardConfigTemplateDisablement: () => Promise.resolve([]),
  isProjectNIMSupported: () => false,
  createProject: unsupportedCreateProject,
  ConnectionTypeFormFields: () => null,
  contexts: {
    ProjectDetailsContext,
    ModelServingContext,
    ModelServingContextProvider,
  },
};

// Core BFF serves gateway discovery natively on xKS (RHAI-50760). Kueue queue
// positions are not available in RHAII, so getPendingWorkloads stays unset.
const servingDataServices: ModelServingDataServices = { getGatewayOptions };

type HostApiProviderProps = {
  children: React.ReactNode;
  discovery?: LLMdDiscovery;
  discoveryAttempt?: number;
  retryDiscovery?: () => void;
};

/** Minimal xKS host services needed by the federated model-serving UI. */
// Tracking is intentionally disabled in RHAII until its Segment delivery integration is implemented.
// Consumers still need a mounted provider.
const HostApiProvider: React.FC<HostApiProviderProps> = ({
  children,
  discovery,
  discoveryAttempt,
  retryDiscovery,
}) => {
  const dashboardNamespace = React.useContext(DashboardNamespaceContext);
  const llmdAvailable = discovery?.status === 'available';
  const coreApi = React.useMemo(
    () => createCoreApi(dashboardNamespace, llmdAvailable),
    [dashboardNamespace, llmdAvailable],
  );
  const deploymentApi = React.useMemo<DeploymentApi>(
    () => ({
      group: LLMInferenceServiceModel.apiGroup,
      resource: LLMInferenceServiceModel.plural,
      resources: discovery?.status === 'available' ? discovery.resources : {},
      discovery: discovery?.status === 'available' ? undefined : discovery,
      watchFetch: k8sFetch,
      discoveryAttempt,
      retryDiscovery,
    }),
    [discovery, discoveryAttempt, retryDiscovery],
  );

  return (
    <NoopAnalyticsTrackingProvider>
      <HostApiCoreContext.Provider value={coreApi}>
        <HostApiInfraContext.Provider value={infraApi}>
          <HostApiContext.Provider value={hostApi}>
            <DeploymentApiContext.Provider value={deploymentApi}>
              <ModelServingDataContext.Provider value={servingDataServices}>
                {children}
              </ModelServingDataContext.Provider>
            </DeploymentApiContext.Provider>
          </HostApiContext.Provider>
        </HostApiInfraContext.Provider>
      </HostApiCoreContext.Provider>
    </NoopAnalyticsTrackingProvider>
  );
};

export default HostApiProvider;
