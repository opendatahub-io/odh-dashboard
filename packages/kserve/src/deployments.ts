import React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { K8sAPIOptions } from '@odh-dashboard/k8s-core';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import {
  type InferenceServiceKind,
  getAPIProtocolFromServingRuntime,
} from '@odh-dashboard/model-serving/shared';
import {
  Deployment,
  isModelServingExcludeDeployment,
} from '@odh-dashboard/model-serving/extension-points';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import {
  deleteInferenceService,
  deleteServingRuntime,
  getInferenceService,
  getInferenceServicePods,
} from '@odh-dashboard/internal/api/index';
import { resolveKueueStatusForInferenceService } from '@odh-dashboard/model-serving/shared/kueue/workloads';
import { useKueueStatusWithQueuePositions } from '@odh-dashboard/model-serving/shared/kueue/useKueueStatusWithQueuePositions';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import { buildModelDeploymentKey } from '@odh-dashboard/model-serving/shared/utils/deploymentKey';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import {
  useWatchDeploymentPods,
  useWatchServingRuntimes,
  useWatchInferenceServices,
} from './api/watch';
import { getKServeDeploymentEndpoints } from './deploymentEndpoints';
import { getKServeDeploymentStatus } from './deploymentStatus';
import { KServeDeployment } from './types';

export const isKServeDeployment = (deployment: Deployment): deployment is KServeDeployment =>
  deployment.modelServingPlatformId === SupportedArea.K_SERVE;

export const useWatchDeployments = (
  project: ProjectKind,
  labelSelectors?: { [key: string]: string },
  filterFn?: (inferenceService: InferenceServiceKind) => boolean,
  opts?: K8sAPIOptions,
): [KServeDeployment[] | undefined, boolean, Error[] | undefined] => {
  const [inferenceServices, inferenceServiceLoaded, inferenceServiceError] =
    useWatchInferenceServices(project, labelSelectors, opts);

  const [exclusionExtensions, exclusionsResolved] = useResolvedExtensions(
    isModelServingExcludeDeployment,
  );

  const kserveExclusions = React.useMemo(
    () =>
      exclusionExtensions.filter(
        (ext) => ext.properties.excludeFromPlatform === SupportedArea.K_SERVE,
      ),
    [exclusionExtensions],
  );

  const filteredInferenceServices = React.useMemo(() => {
    let services = inferenceServices;

    if (kserveExclusions.length > 0) {
      services = services.filter(
        (is) => !kserveExclusions.some((ext) => ext.properties.filter(is)),
      );
    }

    if (filterFn) {
      services = services.filter(filterFn);
    }

    return services;
  }, [inferenceServices, kserveExclusions, filterFn]);

  const hasInferenceServices = filteredInferenceServices.length > 0;

  const [servingRuntimes, servingRuntimeLoaded, servingRuntimeError] = useWatchServingRuntimes(
    project,
    opts,
    hasInferenceServices,
  );
  const [deploymentPods, deploymentPodsLoaded, deploymentPodsError] = useWatchDeploymentPods(
    project,
    opts,
    hasInferenceServices,
  );

  const { kueueStatusByDeploymentKey, isLoading: kueueLoading } = useKueueStatusWithQueuePositions(
    filteredInferenceServices,
    project,
    [],
    opts,
  );

  const deployments: KServeDeployment[] = React.useMemo(
    () =>
      filteredInferenceServices.map((inferenceService) => {
        const servingRuntime = servingRuntimes.find(
          (sr) => sr.metadata.name === inferenceService.spec.predictor.model?.runtime,
        );
        const kueueStatus = inferenceService.metadata.name
          ? kueueStatusByDeploymentKey[
              buildModelDeploymentKey('InferenceService', inferenceService.metadata.name)
            ] ?? null
          : null;
        return {
          modelServingPlatformId: SupportedArea.K_SERVE,
          model: inferenceService,
          server: servingRuntime,
          status: getKServeDeploymentStatus(inferenceService, deploymentPods, kueueStatus),
          podDiscovery: {
            pods: deploymentPods.filter(
              (pod) =>
                pod.metadata.labels?.['serving.kserve.io/inferenceservice'] ===
                inferenceService.metadata.name,
            ),
            loaded: deploymentPodsLoaded,
            error: deploymentPodsError,
          },
          endpoints: getKServeDeploymentEndpoints(inferenceService),
          apiProtocol: servingRuntime
            ? getAPIProtocolFromServingRuntime(servingRuntime)
            : undefined,
        };
      }),
    [
      filteredInferenceServices,
      servingRuntimes,
      deploymentPods,
      deploymentPodsLoaded,
      deploymentPodsError,
      kueueStatusByDeploymentKey,
    ],
  );

  const effectivelyLoaded = Boolean(
    (inferenceServiceLoaded || inferenceServiceError) &&
      (servingRuntimeLoaded || servingRuntimeError) &&
      (deploymentPodsLoaded || deploymentPodsError) &&
      !kueueLoading &&
      exclusionsResolved,
  );

  // Where the host decides access per project (RHAII, which grants it for
  // LLMInferenceServices), a caller who may not read KServe resources has no
  // KServe deployments there, so a denied read is not a page error. Elsewhere
  // every failure is reported, as before.
  const { getProjectDeploymentActions } = React.useContext(ProjectsContext);
  // Only where the host has actions for this project: a host without them
  // here (e.g. RHAII where discovery is absent) decides nothing.
  const hostDecidesAccess = getProjectDeploymentActions?.(project.metadata.name) !== undefined;
  // Only the InferenceService read: KServe rows keep Edit, and editing without
  // the ServingRuntime would lose it, so its denial stays a page error.
  const errors = React.useMemo(() => {
    const deniedHere =
      hostDecidesAccess &&
      inferenceServiceError !== undefined &&
      getGenericErrorCode(inferenceServiceError) === 403;
    return [
      deniedHere ? undefined : inferenceServiceError,
      servingRuntimeError,
      deploymentPodsError,
    ].filter((error): error is Error => Boolean(error));
  }, [inferenceServiceError, servingRuntimeError, deploymentPodsError, hostDecidesAccess]);

  return [deployments, effectivelyLoaded, errors];
};

export const fetchDeploymentStatus = async (
  name: string,
  namespace: string,
  opts?: K8sAPIOptions,
): Promise<KServeDeployment | null> => {
  try {
    const inferenceService = await getInferenceService(name, namespace, opts);

    const deploymentPods = await getInferenceServicePods(name, namespace);
    const kueueStatus = await resolveKueueStatusForInferenceService(
      inferenceService,
      deploymentPods,
    );

    const deployment: KServeDeployment = {
      modelServingPlatformId: SupportedArea.K_SERVE,
      model: inferenceService,
      status: getKServeDeploymentStatus(inferenceService, deploymentPods, kueueStatus),
    };

    return deployment;
  } catch (error) {
    if (error instanceof Error && error.message.includes('404')) {
      return null;
    }
    throw error;
  }
};

export const deleteDeployment = async (
  deployment: KServeDeployment,
  options?: K8sAPIOptions,
): Promise<void> => {
  const dryRun = options?.dryRun === true;
  const deleteWithContext = async <T>(label: string, action: () => Promise<T>): Promise<T> => {
    try {
      return await action();
    } catch (error: unknown) {
      if (dryRun) {
        throw new Error(
          `Nothing was deleted. Dry run deletion failed: ${label}: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
      throw error;
    }
  };

  await Promise.all([
    deleteWithContext(`InferenceService ${deployment.model.metadata.name}`, () =>
      deleteInferenceService(
        deployment.model.metadata.name,
        deployment.model.metadata.namespace,
        options,
      ),
    ),
    ...(deployment.server
      ? [
          (() => {
            const { server } = deployment;
            return deleteWithContext(`ServingRuntime ${server.metadata.name}`, () =>
              deleteServingRuntime(server.metadata.name, server.metadata.namespace, options),
            );
          })(),
        ]
      : []),
  ]);
};
