import * as React from 'react';
import { useNavigate, useParams, type NavigateFunction } from 'react-router-dom';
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
import { getModelDeploymentKueueDetailMessage } from '@odh-dashboard/k8s-core/kueue/messageUtils';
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
  `${getModelKey(model)}/${info.status}/${info.timestamp ?? ''}`;

const getModelPreemptionToastBody = (name: string, timestamp?: string): string => {
  const date = timestamp ? new Date(timestamp) : undefined;
  const time =
    date && !Number.isNaN(date.getTime())
      ? ` at ${date.toLocaleString('en-GB', {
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
  if (!info.message?.trim()) {
    return `The ${name} model deployment failed. View details for more information.`;
  }
  const reason = getModelDeploymentKueueDetailMessage(info);
  return `The ${name} model deployment failed. ${reason}`;
};

export const notifyKueueDeploymentStatus = (
  model: K8sResourceCommon,
  info: KueueWorkloadStatusWithMessage | null | undefined,
  notification: ReturnType<typeof useNotification>,
  navigate: NavigateFunction,
): void => {
  if (!info || !isK8sDSGResource(model)) return;

  const eventKey =
    info.timestamp || info.status === KueueWorkloadStatus.Failed
      ? getEventKey(model, info)
      : undefined;
  if (eventKey && alertedKueueEvents.has(eventKey)) return;

  const { namespace = '', uid = '' } = model.metadata;
  const displayName = getDisplayNameFromK8sResource(model);
  const open = (action: ModelNotificationAction) =>
    navigate(getModelDeploymentNotificationRoute(namespace, uid, action));
  const viewDetails = { title: 'View details', onClick: () => open('details') };

  if (info.status === KueueWorkloadStatus.Preempted) {
    notification.warning(
      'Model deployment preempted',
      getModelPreemptionToastBody(displayName, info.timestamp),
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
  const { namespace: routeNamespace } = useParams<{ namespace?: string }>();
  const { projects } = React.useContext(ProjectsContext);
  const isKueueEnabled = useIsAreaAvailable(SupportedArea.KUEUE).status;

  const notificationRef = React.useRef(notification);
  notificationRef.current = notification;
  const navigateRef = React.useRef(navigate);
  navigateRef.current = navigate;

  const managedNamespaces = React.useMemo(
    () =>
      new Set(
        projects
          .filter((p) => p.metadata.labels?.[KnownLabels.KUEUE_MANAGED] === 'true')
          .map((p) => p.metadata.name),
      ),
    [projects],
  );

  const previousEventKeys = React.useRef(new Map<string, string>());
  const initializedNamespaces = React.useRef(new Set<string>());
  const baselinedEvents = React.useRef(new Set<string>());

  React.useEffect(() => {
    if (!isKueueEnabled) {
      previousEventKeys.current.clear();
      initializedNamespaces.current.clear();
      baselinedEvents.current.clear();
      return;
    }
    if (!loaded || !deployments) {
      return;
    }

    const nextEventKeys = new Map<string, string>();
    const activeNamespaces = new Set<string>();

    if (routeNamespace) {
      activeNamespaces.add(routeNamespace);
    } else {
      managedNamespaces.forEach((ns) => activeNamespaces.add(ns));
    }

    for (const deployment of deployments) {
      const { namespace } = deployment.model.metadata;
      if (projects.length > 0 && !managedNamespaces.has(namespace)) {
        continue;
      }
      activeNamespaces.add(namespace);
      const key = getModelKey(deployment.model);
      const info = deployment.status?.kueueStatus;

      if (!info) {
        continue;
      }

      const eventKey = getEventKey(deployment.model, info);
      nextEventKeys.set(key, eventKey);
      if (!initializedNamespaces.current.has(namespace)) {
        // Baselines suppress list replay only; they are not delivered notifications.
        baselinedEvents.current.add(eventKey);
        continue;
      }
      if (
        previousEventKeys.current.get(key) === eventKey ||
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

    previousEventKeys.current = nextEventKeys;
    activeNamespaces.forEach((ns) => initializedNamespaces.current.add(ns));
  }, [deployments, loaded, isKueueEnabled, projects.length, managedNamespaces, routeNamespace]);
};
