import React from 'react';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { fetchPodLogSnapshot, PodLogHttpError } from '@odh-dashboard/k8s-core/api/podLogs';

export type PodLogTarget = {
  podUid: string;
  podName: string;
  containerName: string;
  previous: boolean;
};

type AccessState = 'allowed' | 'denied' | 'access-error';
type SnapshotResult =
  | { kind: 'ready'; text: string; refreshing: boolean }
  | { kind: 'denied' | 'unavailable' | 'not-started' | 'previous-unavailable' | 'fetch-error' };
type PodLogSnapshotState =
  | SnapshotResult
  | { kind: 'checking-access' | 'access-error' | 'no-target' | 'loading' };

const classifyFailure = (error: unknown, previous: boolean): SnapshotResult => {
  const code =
    error instanceof K8sStatusError
      ? error.statusObject.code
      : error instanceof PodLogHttpError
      ? error.status
      : undefined;
  if (code === 403) {
    return { kind: 'denied' };
  }
  if (code === 404) {
    return { kind: 'unavailable' };
  }
  const message =
    error instanceof K8sStatusError
      ? error.message
      : error instanceof PodLogHttpError
      ? error.kubernetesMessage
      : undefined;
  if (code === 400 && message) {
    if (previous && /previous terminated container .* not found/i.test(message)) {
      return { kind: 'previous-unavailable' };
    }
    if (/container .* is waiting to start/i.test(message)) {
      return { kind: 'not-started' };
    }
    if (/container .* is not available/i.test(message)) {
      return { kind: 'unavailable' };
    }
  }
  return { kind: 'fetch-error' };
};

export const useDeploymentLogSnapshot = (
  namespace: string | undefined,
  target: PodLogTarget | undefined,
): { state: PodLogSnapshotState; refresh: () => void } => {
  const [access, setAccess] = React.useState<{ namespace: string; result: AccessState }>();
  const [revision, setRevision] = React.useState(0);
  const [snapshot, setSnapshot] = React.useState<{
    key: string;
    revision: number;
    result: SnapshotResult;
  }>();
  const { podUid, podName, containerName, previous } = target ?? {};
  const key = JSON.stringify([namespace, podUid, podName, containerName, previous]);
  const [activeKey, setActiveKey] = React.useState(key);
  const [activeNamespace, setActiveNamespace] = React.useState(namespace);
  if (activeKey !== key) {
    setActiveKey(key);
    setSnapshot(undefined);
  }
  if (activeNamespace !== namespace) {
    setActiveNamespace(namespace);
    setAccess(undefined);
  }
  const permission = access?.namespace === namespace ? access?.result : undefined;
  const latest = snapshot?.key === key ? snapshot : undefined;

  React.useEffect(() => {
    if (!namespace) {
      return undefined;
    }
    let active = true;
    const update = (result: AccessState) => {
      if (active) {
        setAccess({ namespace, result });
      }
    };
    checkAccess(
      { group: '', resource: 'pods', subresource: 'log', verb: 'get', namespace },
      { failureMode: 'reject' },
    ).then(
      (allowed) => update(allowed ? 'allowed' : 'denied'),
      () => update('access-error'),
    );
    return () => {
      active = false;
    };
  }, [namespace]);

  React.useEffect(() => {
    if (
      permission !== 'allowed' ||
      !namespace ||
      !podUid ||
      !podName ||
      !containerName ||
      previous === undefined
    ) {
      return undefined;
    }
    const controller = new AbortController();
    const update = (result: SnapshotResult) => {
      if (!controller.signal.aborted) {
        setSnapshot({ key, revision, result });
      }
    };
    fetchPodLogSnapshot({
      namespace,
      podName,
      containerName,
      previous,
      signal: controller.signal,
    }).then(
      (text) => update({ kind: 'ready', text, refreshing: false }),
      (error: unknown) => update(classifyFailure(error, previous)),
    );
    return () => controller.abort();
  }, [namespace, podUid, podName, containerName, previous, permission, revision, key]);

  let state: PodLogSnapshotState;
  if (!namespace) {
    state = { kind: 'access-error' };
  } else if (permission !== 'allowed') {
    state = { kind: permission ?? 'checking-access' };
  } else if (!target) {
    state = { kind: 'no-target' };
  } else if (latest?.revision === revision) {
    state = latest.result;
  } else if (latest?.result.kind === 'ready') {
    state = { ...latest.result, refreshing: true };
  } else {
    state = { kind: 'loading' };
  }

  return {
    state,
    refresh: () => {
      if (latest?.revision === revision && latest.result.kind !== 'denied') {
        setRevision((value) => (value === revision ? value + 1 : value));
      }
    },
  };
};
