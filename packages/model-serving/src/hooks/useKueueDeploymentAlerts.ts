import * as React from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import {
  KnownLabels,
  getDisplayNameFromK8sResource,
  isK8sDSGResource,
  type K8sResourceCommon,
} from '@odh-dashboard/k8s-core';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { ProjectsContext, useNotification } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { Deployment } from '../../extension-points';

export const MODEL_NOTIFICATION_ACTION_PARAM = 'modelAction';
export const MODEL_NOTIFICATION_UID_PARAM = 'modelUID';
export type ModelNotificationAction = 'details' | 'redeploy';

const MAX_ALERTED_EVENTS = 200;
const alertedKueueEvents = new Set<string>();

export const clearAlertedKueueEvents = (): void => {
  alertedKueueEvents.clear();
};

const recordAlertedEvent = (eventKey: string): void => {
  if (alertedKueueEvents.size >= MAX_ALERTED_EVENTS) {
    const oldest = alertedKueueEvents.values().next().value;
    if (oldest !== undefined) {
      alertedKueueEvents.delete(oldest);
    }
  }
  alertedKueueEvents.add(eventKey);
};

export const getModelDeploymentNotificationRoute = (
  namespace: string,
  uid: string,
  action: ModelNotificationAction,
): string =>
  `/projects/${namespace}?${new URLSearchParams({
    section: 'model-server',
    [MODEL_NOTIFICATION_ACTION_PARAM]: action,
    [MODEL_NOTIFICATION_UID_PARAM]: uid,
  }).toString()}`;

const getModelKey = (model: K8sResourceCommon): string => {
  const { namespace = '', name = '', uid = '' } = model.metadata ?? {};
  return `${namespace}/${model.kind}/${name}/${uid}`;
};

const getEventKey = (model: K8sResourceCommon, info: KueueWorkloadStatusWithMessage): string =>
  `${getModelKey(model)}/${info.workloadName ?? ''}/${info.status}/${info.timestamp ?? ''}`;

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
  if (!message) {
    return `${summary}. View details for more information.`;
  }
  const quota =
    /^Requested resources \(([^()\r\n]+)\) exceed (?:the maximum )?queue quota \(([^()\r\n]+)\)\.?$/i.exec(
      message,
    );
  // Format only complete capacity messages; preserve unfamiliar or combined-pod-set reasons.
  const capacityMessage = /^couldn't assign flavors to pod set [^:]+: (.+)$/.exec(message);
  const capacities = capacityMessage?.[1]
    .split(/, (?=insufficient quota for )/)
    .map((part) =>
      /^insufficient quota for (cpu|memory|nvidia\.com\/gpu|amd\.com\/gpu) in flavor [^,]+, previously considered podsets requests \(0\) \+ current podset request \(([^()\s]+)\) > maximum capacity \(([^()\s]+)\)\.?$/.exec(
        part,
      ),
    );
  const resourceLabel = (resource: string) => {
    if (resource === 'cpu') return 'CPU';
    if (resource === 'memory') return 'memory';
    return 'GPUs';
  };
  const parsed = capacities?.every((capacity) => capacity !== null) ? capacities : undefined;
  const requested = quota?.[1] ?? parsed?.map((c) => `${c[2]} ${resourceLabel(c[1])}`).join(', ');
  const maximum = quota?.[2] ?? parsed?.map((c) => `${c[3]} ${resourceLabel(c[1])}`).join(', ');
  if (requested && maximum) {
    return `${summary} because its requested resources (${requested}) ${
      inadmissible ? 'exceed' : 'exceeded'
    } the maximum queue quota (${maximum}).`;
  }
  return `${summary}. ${message}`;
};

export const notifyKueueDeploymentStatus = (
  model: K8sResourceCommon,
  info: KueueWorkloadStatusWithMessage | null | undefined,
  notification: ReturnType<typeof useNotification>,
  navigate: NavigateFunction,
): void => {
  if (!info || !isK8sDSGResource(model)) return;

  const shouldTrack =
    Boolean(info.timestamp) ||
    info.status === KueueWorkloadStatus.Failed ||
    info.status === KueueWorkloadStatus.Inadmissible;
  const eventKey = shouldTrack ? getEventKey(model, info) : undefined;
  if (eventKey && alertedKueueEvents.has(eventKey)) return;

  const { namespace = '', uid = '' } = model.metadata;
  const displayName = getDisplayNameFromK8sResource(model);
  const open = (action: ModelNotificationAction) =>
    navigate(getModelDeploymentNotificationRoute(namespace, uid, action));
  const viewDetails = {
    title: 'View details',
    onClick: () => navigate(`/ai-hub/models/deployments/${namespace}`),
  };

  if (info.status === KueueWorkloadStatus.Preempted) {
    notification.warning(
      'Model deployment preempted',
      getModelPreemptionToastBody(displayName, info.timestamp),
      [viewDetails],
    );
    if (eventKey) recordAlertedEvent(eventKey);
  } else if (info.status === KueueWorkloadStatus.Inadmissible) {
    notification.warning(
      'Model deployment is inadmissible',
      getModelFailureToastBody(displayName, info),
      [viewDetails],
    );
    if (eventKey) recordAlertedEvent(eventKey);
  } else if (info.status === KueueWorkloadStatus.Failed) {
    notification.error('Model deployment failed', getModelFailureToastBody(displayName, info), [
      { title: 'Redeploy model', onClick: () => open('redeploy') },
      viewDetails,
    ]);
    if (eventKey) recordAlertedEvent(eventKey);
  }
};

export const useKueueDeploymentAlerts = (
  deployments: Deployment[] | undefined,
  loaded: boolean,
): void => {
  const notification = useNotification();
  const navigate = useNavigate();
  const { projects } = React.useContext(ProjectsContext);
  const isKueueEnabled = useIsAreaAvailable(SupportedArea.KUEUE).status;

  const notificationRef = React.useRef(notification);
  notificationRef.current = notification;
  const navigateRef = React.useRef(navigate);
  navigateRef.current = navigate;

  const managedNamespaces = React.useMemo(
    () =>
      projects.length > 0
        ? new Set(
            projects
              .filter((p) => p.metadata.labels?.[KnownLabels.KUEUE_MANAGED] === 'true')
              .map((p) => p.metadata.name),
          )
        : undefined,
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
    const activeNamespaces = new Set(managedNamespaces);

    for (const deployment of deployments) {
      const { namespace } = deployment.model.metadata;
      if (managedNamespaces && !managedNamespaces.has(namespace)) {
        continue;
      }
      activeNamespaces.add(namespace);
      const key = getModelKey(deployment.model);
      const info = deployment.status?.kueueStatus;

      if (!info) {
        continue;
      }

      const eventKey = getEventKey(deployment.model, info);
      const transition = `${info.workloadName ?? ''}/${info.status}`;
      nextTransitions.set(key, transition);
      if (!initializedNamespaces.current.has(namespace)) {
        // Baselines suppress list replay only; they are not delivered notifications.
        baselinedEvents.current.add(eventKey);
        continue;
      }
      if (
        previousTransitions.current.get(key) === transition ||
        baselinedEvents.current.has(eventKey)
      ) {
        continue;
      }
      notifyKueueDeploymentStatus(
        deployment.model,
        info,
        notificationRef.current,
        navigateRef.current,
      );
    }

    previousTransitions.current = nextTransitions;
    activeNamespaces.forEach((ns) => initializedNamespaces.current.add(ns));
  }, [deployments, loaded, isKueueEnabled, managedNamespaces]);
};
