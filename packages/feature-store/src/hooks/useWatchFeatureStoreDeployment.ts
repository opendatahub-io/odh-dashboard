import React from 'react';
import { K8sCondition, PodKind } from '@odh-dashboard/k8s-core';
import useFetch, { FetchStateObject } from '@odh-dashboard/ui-core/hooks/useFetch';
import { NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetchState';
import { FAST_POLL_INTERVAL } from '@odh-dashboard/internal/utilities/const';
import { getPodContainerLogText } from '@odh-dashboard/internal/api/k8s/pods';
import { FeatureStoreKind } from '../k8sTypes';
import { getFeatureStore, getPodsForFeatureStore } from '../api/featureStores';

const LOG_TAIL_LINES = 200;
const MAX_LOG_PODS = 5;
const MAX_LOG_ENTRIES = 15;

export type DeploymentPhase = 'Pending' | 'Installing' | 'Ready' | 'Failed' | 'Unknown';

export const isTerminal = (phase: DeploymentPhase): boolean =>
  phase === 'Ready' || phase === 'Failed';

export const isTransientLogError = (e: unknown): boolean => {
  const msg = e instanceof Error ? e.message : String(e);
  return (
    msg.includes('ContainerCreating') || msg.includes('PodInitializing') || /\b400\b/.test(msg)
  );
};

export const transientLogMessage = (isInit: boolean): string =>
  isInit ? '(waiting for init container to start...)' : '(waiting for container to start...)';

type DeploymentData = {
  featureStore: FeatureStoreKind | null;
  pods: PodKind[];
};

export type DeploymentStatus = {
  featureStore: FeatureStoreKind | null;
  phase: DeploymentPhase;
  conditions: K8sCondition[];
  pods: PodKind[];
  podLogs: FetchStateObject<Record<string, string>> & { isPartialFailure: boolean };
  isComplete: boolean;
  isFailed: boolean;
  loaded: boolean;
  error: Error | undefined;
  refresh: () => Promise<DeploymentData | undefined>;
};

export const resolvePhase = (fs: FeatureStoreKind | null): DeploymentPhase => {
  if (!fs?.status?.phase) {
    return 'Pending';
  }
  const p = fs.status.phase;
  if (p === 'Ready') {
    return 'Ready';
  }
  if (p === 'Failed') {
    return 'Failed';
  }
  if (p === 'Installing' || p === 'Provisioning') {
    return 'Installing';
  }
  if (p === 'Pending') {
    return 'Pending';
  }
  return 'Unknown';
};

type ContainerLogResult = { key: string } & ({ text: string } | { error: Error });

type LogBatch = {
  logs: Record<string, string>;
  partialError?: Error;
};

const INITIAL_DATA: DeploymentData = { featureStore: null, pods: [] };

const useWatchFeatureStoreDeployment = (namespace: string, name: string): DeploymentStatus => {
  const fetchDeployment = React.useCallback(() => {
    if (!namespace || !name) {
      return Promise.reject(new NotReadyError('Missing namespace or name'));
    }
    return Promise.all([
      getFeatureStore(namespace, name),
      getPodsForFeatureStore(namespace, name),
    ]).then(([featureStore, pods]) => ({ featureStore, pods }));
  }, [namespace, name]);

  const phaseRef = React.useRef<DeploymentPhase>('Pending');

  const { data, loaded, error, refresh } = useFetch<DeploymentData>(fetchDeployment, INITIAL_DATA, {
    refreshRate: isTerminal(phaseRef.current) ? 0 : FAST_POLL_INTERVAL,
  });

  const { featureStore } = data;
  const phase = resolvePhase(featureStore);
  phaseRef.current = phase;
  const isComplete = phase === 'Ready';
  const isFailed = phase === 'Failed';

  const conditions = React.useMemo(
    () =>
      (Array.isArray(featureStore?.status?.conditions)
        ? featureStore.status.conditions
        : []
      ).filter((c) => {
        /* eslint-disable @typescript-eslint/no-unnecessary-condition */
        return (
          c != null &&
          typeof c.type === 'string' &&
          (c.status === undefined || typeof c.status === 'string') &&
          (c.message === undefined || typeof c.message === 'string') &&
          (c.reason === undefined || typeof c.reason === 'string')
        );
        /* eslint-enable @typescript-eslint/no-unnecessary-condition */
      }),
    [featureStore?.status?.conditions],
  );

  const pods = React.useMemo(
    () =>
      /* eslint-disable @typescript-eslint/no-unnecessary-condition */
      (Array.isArray(data.pods) ? data.pods : []).filter((p) => {
        return (
          p != null &&
          typeof p.metadata?.name === 'string' &&
          Array.isArray(p.spec?.containers) &&
          p.spec.containers.every((ct) => typeof ct?.name === 'string') &&
          (!Array.isArray(p.spec?.initContainers) ||
            p.spec.initContainers.every((ct) => typeof ct?.name === 'string')) &&
          (p.status?.phase === undefined || typeof p.status.phase === 'string')
        );
      }),
    /* eslint-enable @typescript-eslint/no-unnecessary-condition */
    [data.pods],
  );

  const fetchLogs = React.useCallback(async (): Promise<LogBatch> => {
    if (!namespace || pods.length === 0) {
      throw new NotReadyError('No pods available');
    }

    const fetchContainerLogs = async (
      podName: string,
      containerName: string,
      isInit: boolean,
    ): Promise<ContainerLogResult> => {
      const key = `${podName}/${isInit ? 'init:' : ''}${containerName}`;
      try {
        const text = await getPodContainerLogText(
          namespace,
          podName,
          containerName,
          LOG_TAIL_LINES,
        );
        return { key, text };
      } catch (cause) {
        if (isTransientLogError(cause)) {
          return { key, text: transientLogMessage(isInit) };
        }
        return { key, error: cause instanceof Error ? cause : new Error(String(cause)) };
      }
    };

    const entries: Promise<ContainerLogResult>[] = [];
    const recentPods = pods.slice(0, MAX_LOG_PODS);
    for (const pod of recentPods) {
      for (const initContainer of pod.spec.initContainers ?? []) {
        if (entries.length >= MAX_LOG_ENTRIES) {
          break;
        }
        entries.push(fetchContainerLogs(pod.metadata.name, initContainer.name, true));
      }
      if (entries.length >= MAX_LOG_ENTRIES) {
        break;
      }
      for (const container of pod.spec.containers) {
        if (entries.length >= MAX_LOG_ENTRIES) {
          break;
        }
        entries.push(fetchContainerLogs(pod.metadata.name, container.name, false));
      }
    }

    const results = await Promise.all(entries);
    const logs: Record<string, string> = {};
    const failures: { key: string; error: Error }[] = [];
    for (const result of results) {
      if ('text' in result) {
        logs[result.key] = result.text;
      } else {
        failures.push(result);
      }
    }

    const firstFailure = failures.at(0);
    if (!firstFailure) {
      return { logs };
    }
    if (failures.length === results.length) {
      throw firstFailure.error;
    }
    return {
      logs,
      partialError: new Error(
        failures.map((failure) => `${failure.key}: ${failure.error.message}`).join('; '),
      ),
    };
  }, [namespace, pods]);

  const logPollRate = isTerminal(phase) ? 0 : FAST_POLL_INTERVAL;
  const logBatch = useFetch(fetchLogs, { logs: {} }, { refreshRate: logPollRate });
  const { refresh: refreshLogBatch } = logBatch;
  const refreshLogs = React.useCallback(
    async () => (await refreshLogBatch())?.logs,
    [refreshLogBatch],
  );
  const podLogs = {
    data: logBatch.data.logs,
    loaded: logBatch.loaded,
    error: logBatch.error ?? logBatch.data.partialError,
    isPartialFailure: !logBatch.error && Boolean(logBatch.data.partialError),
    refresh: refreshLogs,
  };

  return {
    featureStore,
    phase,
    conditions,
    pods,
    podLogs,
    isComplete,
    isFailed,
    loaded,
    error,
    refresh,
  };
};

export default useWatchFeatureStoreDeployment;
