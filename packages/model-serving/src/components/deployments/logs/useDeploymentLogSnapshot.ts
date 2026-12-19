import React from 'react';
import { K8sStatusError } from '@odh-dashboard/k8s-core';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { fetchPodLogSnapshot, PodLogHttpError } from '@odh-dashboard/k8s-core/api/podLogs';
import { POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';

export type PodLogTarget = {
  podUid: string;
  podName: string;
  containerName: string;
  previous: boolean;
};

export enum PodLogSnapshotStatus {
  CHECKING_ACCESS = 'checking-access',
  ACCESS_ERROR = 'access-error',
  DENIED = 'denied',
  NO_TARGET = 'no-target',
  LOADING = 'loading',
  READY = 'ready',
  UNAVAILABLE = 'unavailable',
  NOT_STARTED = 'not-started',
  PREVIOUS_UNAVAILABLE = 'previous-unavailable',
  FETCH_ERROR = 'fetch-error',
}

type AccessState = 'allowed' | PodLogSnapshotStatus.DENIED | PodLogSnapshotStatus.ACCESS_ERROR;
type SnapshotResult =
  | {
      status: PodLogSnapshotStatus.READY;
      text: string;
      refreshing: boolean;
      lastRefreshedAt: number;
      hasNewOutput: boolean;
    }
  | {
      status:
        | PodLogSnapshotStatus.DENIED
        | PodLogSnapshotStatus.UNAVAILABLE
        | PodLogSnapshotStatus.FETCH_ERROR;
    }
  | {
      status: PodLogSnapshotStatus.NOT_STARTED | PodLogSnapshotStatus.PREVIOUS_UNAVAILABLE;
      message: string;
    };
type PodLogSnapshotState =
  | SnapshotResult
  | {
      status:
        | PodLogSnapshotStatus.CHECKING_ACCESS
        | PodLogSnapshotStatus.ACCESS_ERROR
        | PodLogSnapshotStatus.NO_TARGET
        | PodLogSnapshotStatus.LOADING;
    };

const classifyFailure = (error: unknown, previous: boolean): SnapshotResult => {
  const code =
    error instanceof K8sStatusError
      ? error.statusObject.code
      : error instanceof PodLogHttpError
      ? error.status
      : undefined;
  if (code === 403) {
    return { status: PodLogSnapshotStatus.DENIED };
  }
  if (code === 404) {
    return { status: PodLogSnapshotStatus.UNAVAILABLE };
  }
  const message =
    error instanceof K8sStatusError
      ? error.message
      : error instanceof PodLogHttpError
      ? error.kubernetesMessage
      : undefined;
  if (code === 400 && message) {
    if (previous && /previous terminated container .* not found/i.test(message)) {
      return { status: PodLogSnapshotStatus.PREVIOUS_UNAVAILABLE, message };
    }
    if (/container .* is waiting to start/i.test(message)) {
      return { status: PodLogSnapshotStatus.NOT_STARTED, message };
    }
    if (/container .* is not available/i.test(message)) {
      return { status: PodLogSnapshotStatus.UNAVAILABLE };
    }
  }
  return { status: PodLogSnapshotStatus.FETCH_ERROR };
};

export const useDeploymentLogSnapshot = (
  namespace: string | undefined,
  target: PodLogTarget | undefined,
): { state: PodLogSnapshotState; refresh: () => void } => {
  const [access, setAccess] = React.useState<{ namespace: string; result: AccessState }>();
  const [revision, setRevision] = React.useState(0);
  const probeController = React.useRef<AbortController>();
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
      (allowed) => update(allowed ? 'allowed' : PodLogSnapshotStatus.DENIED),
      () => update(PodLogSnapshotStatus.ACCESS_ERROR),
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
      (text) =>
        update({
          status: PodLogSnapshotStatus.READY,
          text,
          refreshing: false,
          lastRefreshedAt: Date.now(),
          hasNewOutput: false,
        }),
      (error: unknown) => update(classifyFailure(error, previous)),
    );
    return () => controller.abort();
  }, [namespace, podUid, podName, containerName, previous, permission, revision, key]);

  React.useEffect(() => {
    if (
      permission !== 'allowed' ||
      !namespace ||
      !podUid ||
      !podName ||
      !containerName ||
      previous !== false ||
      latest?.revision !== revision ||
      latest.result.status !== PodLogSnapshotStatus.READY
    ) {
      return undefined;
    }
    const appliedText = latest.result.text;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        const controller = new AbortController();
        probeController.current = controller;
        fetchPodLogSnapshot({
          namespace,
          podName,
          containerName,
          previous: false,
          signal: controller.signal,
        }).then(
          (text) => {
            if (!active || controller.signal.aborted) return;
            setSnapshot((current) => {
              if (
                current?.key !== key ||
                current.revision !== revision ||
                current.result.status !== PodLogSnapshotStatus.READY
              )
                return current;
              return {
                ...current,
                result: { ...current.result, hasNewOutput: Boolean(text) && text !== appliedText },
              };
            });
          },
          (error: unknown) => {
            if (!active || controller.signal.aborted) return;
            const failure = classifyFailure(error, false);
            if (
              failure.status === PodLogSnapshotStatus.DENIED ||
              failure.status === PodLogSnapshotStatus.UNAVAILABLE
            ) {
              setSnapshot({ key, revision, result: failure });
            } else {
              schedule();
            }
          },
        );
      }, POLL_INTERVAL);
    };
    schedule();
    return () => {
      active = false;
      clearTimeout(timer);
      probeController.current?.abort();
      probeController.current = undefined;
    };
  }, [namespace, podUid, podName, containerName, previous, permission, revision, key, latest]);

  let state: PodLogSnapshotState;
  if (!namespace) {
    state = { status: PodLogSnapshotStatus.ACCESS_ERROR };
  } else if (permission !== 'allowed') {
    state = { status: permission ?? PodLogSnapshotStatus.CHECKING_ACCESS };
  } else if (!target) {
    state = { status: PodLogSnapshotStatus.NO_TARGET };
  } else if (latest?.revision === revision) {
    state = latest.result;
  } else if (latest?.result.status === PodLogSnapshotStatus.READY) {
    state = { ...latest.result, refreshing: true };
  } else {
    state = { status: PodLogSnapshotStatus.LOADING };
  }

  return {
    state,
    refresh: React.useCallback(() => {
      if (latest?.revision === revision && latest.result.status !== PodLogSnapshotStatus.DENIED) {
        probeController.current?.abort();
        setRevision((value) => (value === revision ? value + 1 : value));
      }
    }, [latest, revision]),
  };
};
