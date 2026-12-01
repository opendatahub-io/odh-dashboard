import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import * as React from 'react';
import { k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import {
  HostApiContext,
  HostApiCoreContext,
  HostApiInfraContext,
  type HostApiCoreServices,
  type HostApiInfraServices,
  type HostApiServices,
  type ClusterSettingsType,
} from '@odh-dashboard/plugin-core/host-api';
import {
  createSecret,
  deleteSecret,
  getSecret,
  getSecretsByLabel,
} from '@odh-dashboard/k8s-core/api/secrets';
import { PodModel, SecretModel } from '@odh-dashboard/k8s-core/api/models';
import {
  LLMInferenceServiceConfigModel,
  LLMInferenceServiceModel,
} from '@odh-dashboard/llmd-serving/types';
import type { K8sResourceCommon, SecretKind } from '@odh-dashboard/k8s-core';
import { getGatewayOptions } from '@odh-dashboard/model-serving/shared/api/gatewayDiscovery';
import {
  ModelServingDataContext,
  type ModelResourceApi,
  type ModelServingDataServices,
} from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import {
  K8sListWatchContext,
  type K8sListWatchAdapter,
} from '@odh-dashboard/ui-core/hooks/useK8sWatchResourceList';
import { DashboardNamespaceContext } from './DashboardNamespaceContext';
import { checkAccess } from './checkAccess';
import { k8sFetch } from './k8sFetch';
import type { LLMdDiscovery } from './useLLMdDiscovery';
import { watchK8sResourceList } from './watchK8sResourceList';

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
const isLLMInferenceService = (model: { apiGroup?: string; plural: string }) =>
  model.apiGroup === LLMInferenceServiceModel.apiGroup &&
  model.plural === LLMInferenceServiceModel.plural;

const servingWatchAdapter: K8sListWatchAdapter = {
  supports: (model, resource) =>
    !!resource.namespace &&
    !resource.name &&
    !resource.fieldSelector &&
    !resource.selector?.matchExpressions?.length &&
    !resource.limit &&
    !resource.partialMetadata &&
    (isLLMInferenceService(model) ||
      (model.apiGroup === LLMInferenceServiceConfigModel.apiGroup &&
        model.plural === LLMInferenceServiceConfigModel.plural) ||
      (model.apiGroup === PodModel.apiGroup &&
        model.plural === PodModel.plural &&
        resource.selector?.matchLabels?.['app.kubernetes.io/part-of'] === 'llminferenceservice')),
  watch: (model, resource, signal, onChange) => {
    const { namespace } = resource;
    if (!namespace) {
      return Promise.resolve();
    }
    return watchK8sResourceList(
      k8sFetch,
      model,
      namespace,
      resource.selector?.matchLabels,
      signal,
      (result) => {
        const error = result[2];
        if (error && !isLLMInferenceService(model)) {
          console.warn(`Could not watch ${model.plural} in project ${namespace}.`, error);
        }
        onChange(result);
      },
    );
  },
};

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
  const servingDataServices = React.useMemo<ModelServingDataServices>(() => {
    const modelResourceApi: ModelResourceApi = {
      platformId: SupportedArea.LLMD_SERVING,
      group: LLMInferenceServiceModel.apiGroup,
      resource: LLMInferenceServiceModel.plural,
      resources: discovery?.status === 'available' ? discovery.resources : {},
      discovery: discovery?.status === 'available' ? undefined : discovery,
      retryDiscovery,
    };
    return { getGatewayOptions, modelResourceApi };
  }, [discovery, retryDiscovery]);
  const watchAdapter = React.useMemo(
    () => ({ ...servingWatchAdapter, generation: discoveryAttempt }),
    [discoveryAttempt],
  );

  return (
    <NoopAnalyticsTrackingProvider>
      <HostApiCoreContext.Provider value={coreApi}>
        <HostApiInfraContext.Provider value={infraApi}>
          <HostApiContext.Provider value={hostApi}>
            <K8sListWatchContext.Provider value={watchAdapter}>
              <ModelServingDataContext.Provider value={servingDataServices}>
                {children}
              </ModelServingDataContext.Provider>
            </K8sListWatchContext.Provider>
          </HostApiContext.Provider>
        </HostApiInfraContext.Provider>
      </HostApiCoreContext.Provider>
    </NoopAnalyticsTrackingProvider>
  );
};

export default HostApiProvider;
