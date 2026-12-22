import * as React from 'react';
import { useNavigate, type NavigateFunction } from 'react-router-dom';
import { useNotification } from '@odh-dashboard/ui-core';
import {
  KnownLabels,
  isK8sDSGResource,
  getDisplayNameFromK8sResource,
  type K8sResourceCommon,
  type ProjectKind,
} from '@odh-dashboard/k8s-core';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { getModelDeploymentAlertMessage } from '@odh-dashboard/k8s-core/kueue/messageUtils';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { deploymentsInternalPath } from '../components/global/deploymentsPaths';
import type { Deployment } from '../../extension-points';

export const ALERT_STATUSES = new Set([
  KueueWorkloadStatus.Failed,
  KueueWorkloadStatus.Inadmissible,
  KueueWorkloadStatus.Preempted,
]);
const events = new Map<string, { event: string; notified: boolean; observed: boolean }>();
const modelKey = (model: K8sResourceCommon): string =>
  `${model.metadata?.namespace ?? ''}/${model.kind}/${model.metadata?.name ?? ''}/${
    model.metadata?.uid ?? ''
  }`;
const eventKey = (info: KueueWorkloadStatusWithMessage): string =>
  `${info.workloadName ?? ''}/${info.status}/${
    info.status === KueueWorkloadStatus.Preempted ? info.timestamp ?? '' : ''
  }`;
export const clearAlertedKueueEvents = (): void => events.clear();
export const resetKueueDeploymentAlerts = (model: K8sResourceCommon): void => {
  events.delete(modelKey(model));
};

export const notifyKueueDeploymentStatus = (
  model: K8sResourceCommon,
  info: KueueWorkloadStatusWithMessage | null | undefined,
  notification: ReturnType<typeof useNotification>,
  navigate: NavigateFunction,
): void => {
  if (!info || !ALERT_STATUSES.has(info.status) || !isK8sDSGResource(model)) return;
  const key = modelKey(model);
  const event = eventKey(info);
  const previous = events.get(key);
  if (previous?.event === event && previous.notified) return;
  const { title, message } = getModelDeploymentAlertMessage(
    getDisplayNameFromK8sResource(model),
    info,
  );
  const open = (redeploy = false) =>
    navigate(
      `${deploymentsInternalPath(model.metadata.namespace)}?${new URLSearchParams({
        modelUID: model.metadata.uid ?? '',
        ...(redeploy && { modelAction: 'redeploy' }),
      }).toString()}`,
    );
  const actions = [{ title: 'View details', onClick: () => open() }];
  const failed = info.status === KueueWorkloadStatus.Failed;
  if (failed) actions.unshift({ title: 'Redeploy model', onClick: () => open(true) });
  notification[failed ? 'error' : 'warning'](title, message, actions);
  events.set(key, { event, notified: true, observed: previous?.observed ?? false });
};

export const useKueueDeploymentAlerts = (
  deployments: Deployment[] | undefined,
  loaded: boolean,
  projects: ProjectKind[],
): void => {
  const notification = useNotification();
  const navigate = useNavigate();
  const enabled = useIsAreaAvailable(SupportedArea.KUEUE).status;
  const initialized = React.useRef(new Set<string>());
  React.useEffect(() => {
    if (!enabled) {
      initialized.current.clear();
      return;
    }
    if (!loaded || !deployments) return;
    const namespaces = new Set(
      projects
        .filter((p) => p.metadata.labels?.[KnownLabels.KUEUE_MANAGED] === 'true')
        .map((p) => p.metadata.name),
    );
    for (const { model, status } of deployments) {
      const { namespace } = model.metadata;
      const info = status?.kueueStatus;
      if (!namespaces.has(namespace) || !info) continue;
      const key = modelKey(model);
      const previous = events.get(key);
      if (!ALERT_STATUSES.has(info.status)) {
        // A stale list must not clear an event seen only by the startup poller.
        if (previous?.observed) events.delete(key);
        continue;
      }
      const event = eventKey(info);
      if (initialized.current.has(namespace) && previous?.event !== event) {
        notifyKueueDeploymentStatus(model, info, notification, navigate);
      }
      events.set(key, {
        event,
        notified: events.get(key)?.event === event && Boolean(events.get(key)?.notified),
        observed: true,
      });
    }
    namespaces.forEach((namespace) => initialized.current.add(namespace));
  }, [deployments, loaded, projects, enabled, notification, navigate]);
};
