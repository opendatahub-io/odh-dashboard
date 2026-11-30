import * as React from 'react';
import { useNavigate } from 'react-router-dom';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { useNotification } from '@odh-dashboard/ui-core';
import { getModelDeploymentKueueDetailMessage } from '@odh-dashboard/k8s-core/kueue/messageUtils';
import type { Deployment } from '../../extension-points';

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
  // Only use quota quantities when Kueue actually reports both of them.
  const quota = /^Requested resources \((.+)\) exceed queue quota \((.+)\)\.?$/i.exec(reason);
  if (quota) {
    return `The ${name} model deployment failed because its requested resources (${quota[1]}) exceeded the maximum queue quota (${quota[2]}).`;
  }
  return `The ${name} model deployment failed. ${reason}`;
};

/** Observe transitions, without replaying existing failures when a list first loads. */
export const useKueueDeploymentAlerts = (
  deployments: Deployment[] | undefined,
  loaded: boolean,
  enabled: boolean,
): void => {
  const notification = useNotification();
  const navigate = useNavigate();
  const previousStatuses = React.useRef(new Map<string, KueueWorkloadStatus>());
  const alertedEvents = React.useRef(new Set<string>());

  React.useEffect(() => {
    if (!enabled) {
      previousStatuses.current.clear();
      return;
    }
    if (!loaded || !deployments) {
      return;
    }

    const nextStatuses = new Map<string, KueueWorkloadStatus>();
    for (const deployment of deployments) {
      const { model } = deployment;
      const { namespace, name, uid } = model.metadata;
      const key = JSON.stringify([namespace, model.kind, name, uid]);
      const previous = previousStatuses.current.get(key);
      const info = deployment.status?.kueueStatus;

      // Missing Kueue data can mean a watch error. Do not treat it as recovery.
      if (!info) {
        if (previous) {
          nextStatuses.set(key, previous);
        }
        continue;
      }
      nextStatuses.set(key, info.status);
      const eventKey = JSON.stringify([key, info.status, info.timestamp]);
      if (!previous) {
        if (info.timestamp) alertedEvents.current.add(eventKey);
        continue;
      }
      if (previous === info.status || (info.timestamp && alertedEvents.current.has(eventKey))) {
        continue;
      }

      const displayName = getDisplayNameFromK8sResource(model);
      const open = (action: string) => {
        const params = new URLSearchParams({
          section: 'model-server',
          modelAction: action,
          modelUID: uid ?? '',
        });
        navigate(`/projects/${namespace}?${params.toString()}`);
      };
      const viewDetails = {
        title: 'View details',
        onClick: () => open('details'),
      };
      if (info.status === KueueWorkloadStatus.Preempted) {
        notification.warning(
          'Model deployment preempted',
          getModelPreemptionToastBody(displayName, info.timestamp),
          [viewDetails],
        );
        if (info.timestamp) alertedEvents.current.add(eventKey);
      } else if (info.status === KueueWorkloadStatus.Failed) {
        notification.error('Model deployment failed', getModelFailureToastBody(displayName, info), [
          {
            title: 'Redeploy model',
            onClick: () => open('redeploy'),
          },
          viewDetails,
        ]);
        if (info.timestamp) alertedEvents.current.add(eventKey);
      }
    }
    previousStatuses.current = nextStatuses;
  }, [deployments, loaded, enabled, notification, navigate]);
};
