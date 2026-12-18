import * as React from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import {
  KnownLabels,
  getDisplayNameFromK8sResource,
  isK8sDSGResource,
  type K8sResourceCommon,
  type ProjectKind,
} from '@odh-dashboard/k8s-core';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { useNotification } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getModelDeploymentQuotaCapacity } from '@odh-dashboard/k8s-core/kueue/messageUtils';
import type { Deployment } from '../../extension-points';
import { deploymentsLegacyPath } from '../components/global/deploymentsPaths';

export const MODEL_NOTIFICATION_ACTION_PARAM = 'modelAction';
export const MODEL_NOTIFICATION_UID_PARAM = 'modelUID';

export const ALERT_STATUSES = new Set([
  KueueWorkloadStatus.Failed,
  KueueWorkloadStatus.Inadmissible,
  KueueWorkloadStatus.Preempted,
]);
const MAX_ALERTED_EVENTS = 200;
const alertedKueueEvents = new Set<string>();
const observedAlertEvents = new Set<string>();

export const clearAlertedKueueEvents = (): void => {
  alertedKueueEvents.clear();
  observedAlertEvents.clear();
};

const recordEvent = (events: Set<string>, eventKey: string): void => {
  if (events.has(eventKey)) return;
  if (events.size >= MAX_ALERTED_EVENTS) {
    const oldest = events.values().next().value;
    if (oldest !== undefined) {
      events.delete(oldest);
      if (events === observedAlertEvents) alertedKueueEvents.delete(oldest);
    }
  }
  events.add(eventKey);
};

const releaseModelEvents = (modelKey: string, baselinedEvents: Set<string>): void => {
  for (const event of baselinedEvents) {
    if (event.startsWith(`${modelKey}/`)) baselinedEvents.delete(event);
  }
  for (const event of observedAlertEvents) {
    if (event.startsWith(`${modelKey}/`)) {
      alertedKueueEvents.delete(event);
      observedAlertEvents.delete(event);
    }
  }
};

const getDeploymentRoute = (namespace: string, params: Record<string, string>): string =>
  `${deploymentsLegacyPath(namespace)}?${new URLSearchParams(params).toString()}`;

const getModelKey = (model: K8sResourceCommon): string => {
  const { namespace = '', name = '', uid = '' } = model.metadata ?? {};
  return `${namespace}/${model.kind}/${name}/${uid}`;
};

// The startup poller can observe recovery even when no deployment list is mounted.
export const resetKueueDeploymentAlerts = (model: K8sResourceCommon): void => {
  const prefix = `${getModelKey(model)}/`;
  for (const event of alertedKueueEvents) {
    if (event.startsWith(prefix)) {
      alertedKueueEvents.delete(event);
      observedAlertEvents.delete(event);
    }
  }
};

const getEventKey = (model: K8sResourceCommon, info: KueueWorkloadStatusWithMessage): string =>
  `${getModelKey(model)}/${info.workloadName ?? ''}/${info.status}/${
    info.status === KueueWorkloadStatus.Preempted ? info.timestamp ?? '' : ''
  }`;

const getModelPreemptionToastBody = (name: string, timestamp?: string): string => {
  const date = timestamp ? new Date(timestamp) : undefined;
  const time =
    date && !Number.isNaN(date.getTime())
      ? ` at ${date.toLocaleString(undefined, {
          timeZone: 'UTC',
          day: '2-digit',
          month: 'short',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
          timeZoneName: 'short',
        })}`
      : '';
  return `The ${name} model deployment was preempted by a higher-priority job${time}. It has reentered the queue.`;
};

const getModelFailureToastBody = (name: string, info: KueueWorkloadStatusWithMessage): string => {
  const inadmissible = info.status === KueueWorkloadStatus.Inadmissible;
  const summary = `The ${name} model deployment ${inadmissible ? 'is inadmissible' : 'failed'}`;
  const message = info.message?.trim();
  const capacity = getModelDeploymentQuotaCapacity(message);
  if (capacity) {
    return `${summary} because its requested resources (${capacity.requested}) ${
      inadmissible ? 'exceed' : 'exceeded'
    } the maximum queue quota (${capacity.maximum}).`;
  }
  return `${summary}. ${message || 'View details for more information.'}`;
};

export const notifyKueueDeploymentStatus = (
  model: K8sResourceCommon,
  info: KueueWorkloadStatusWithMessage | null | undefined,
  notification: ReturnType<typeof useNotification>,
  navigate: NavigateFunction,
): void => {
  if (!info || !ALERT_STATUSES.has(info.status) || !isK8sDSGResource(model)) return;

  const eventKey = getEventKey(model, info);
  if (alertedKueueEvents.has(eventKey)) return;

  const { namespace = '', uid = '' } = model.metadata;
  const displayName = getDisplayNameFromK8sResource(model);
  const viewDetails = {
    title: 'View details',
    onClick: () =>
      navigate(
        getDeploymentRoute(namespace, {
          [MODEL_NOTIFICATION_UID_PARAM]: uid,
        }),
      ),
  };

  if (info.status === KueueWorkloadStatus.Preempted) {
    notification.warning(
      'Model deployment preempted',
      getModelPreemptionToastBody(displayName, info.timestamp),
      [viewDetails],
    );
  } else if (info.status === KueueWorkloadStatus.Inadmissible) {
    notification.warning(
      'Model deployment is inadmissible',
      getModelFailureToastBody(displayName, info),
      [viewDetails],
    );
  } else {
    notification.error('Model deployment failed', getModelFailureToastBody(displayName, info), [
      {
        title: 'Redeploy model',
        onClick: () =>
          navigate(
            getDeploymentRoute(namespace, {
              [MODEL_NOTIFICATION_ACTION_PARAM]: 'redeploy',
              [MODEL_NOTIFICATION_UID_PARAM]: uid,
            }),
          ),
      },
      viewDetails,
    ]);
  }
  recordEvent(alertedKueueEvents, eventKey);
};

export const useKueueDeploymentAlerts = (
  deployments: Deployment[] | undefined,
  loaded: boolean,
  projects: ProjectKind[],
): void => {
  const notification = useNotification();
  const navigate = useNavigate();
  const isKueueEnabled = useIsAreaAvailable(SupportedArea.KUEUE).status;

  const managedNamespaces = React.useMemo(
    () =>
      new Set(
        projects
          .filter((p) => p.metadata.labels?.[KnownLabels.KUEUE_MANAGED] === 'true')
          .map((p) => p.metadata.name),
      ),
    [projects],
  );

  const previousTransitions = React.useRef(new Map<string, string>());
  const initializedNamespaces = React.useRef(new Set<string>());
  const baselinedEvents = React.useRef(new Set<string>());

  React.useEffect(() => {
    if (!isKueueEnabled) {
      previousTransitions.current.clear();
      initializedNamespaces.current.clear();
      baselinedEvents.current.clear();
      return;
    }
    if (!loaded || !deployments) {
      return;
    }

    const nextTransitions = new Map<string, string>();

    for (const deployment of deployments) {
      const { namespace } = deployment.model.metadata;
      if (!managedNamespaces.has(namespace)) {
        continue;
      }
      const key = getModelKey(deployment.model);
      const info = deployment.status?.kueueStatus;

      if (!info) {
        releaseModelEvents(key, new Set());
        continue;
      }

      const eventKey = getEventKey(deployment.model, info);
      // Only list-observed alerts can be cleared by recovery, including after remounting.
      if (ALERT_STATUSES.has(info.status)) {
        recordEvent(observedAlertEvents, eventKey);
      } else {
        releaseModelEvents(key, baselinedEvents.current);
      }

      nextTransitions.set(key, eventKey);
      if (!initializedNamespaces.current.has(namespace)) {
        // Baselines suppress list replay only; they are not delivered notifications.
        baselinedEvents.current.add(eventKey);
        continue;
      }
      if (
        previousTransitions.current.get(key) === eventKey ||
        baselinedEvents.current.has(eventKey)
      ) {
        continue;
      }
      notifyKueueDeploymentStatus(deployment.model, info, notification, navigate);
    }

    previousTransitions.current = nextTransitions;
    managedNamespaces.forEach((ns) => initializedNamespaces.current.add(ns));
  }, [deployments, loaded, isKueueEnabled, managedNamespaces, notification, navigate]);
};
