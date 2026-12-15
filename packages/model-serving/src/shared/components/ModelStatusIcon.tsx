import React from 'react';
import { Icon, Label, LabelProps, Popover } from '@patternfly/react-core';
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  InProgressIcon,
  OffIcon,
  OutlinedQuestionCircleIcon,
} from '@patternfly/react-icons';
import type { ToggleState } from '@odh-dashboard/ui-core';
import { getKueueStatusInfo } from '@odh-dashboard/ui-core/kueue/statusInfo';
import {
  KUEUE_STATUSES_OVERRIDE_MODEL_DEPLOYMENT,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { ModelDeploymentState } from '../types';

type ModelStatusIconProps = {
  state: ModelDeploymentState;
  defaultHeaderContent?: string;
  bodyContent?: string;
  isCompact?: boolean;
  onClick?: LabelProps['onClick'];
  stoppedStates?: ToggleState;
  hideLabel?: boolean;
  /** Kueue scheduling status. When present and "interesting" (queued/failed/etc.), overrides the normal state. */
  kueueStatus?: KueueWorkloadStatusWithMessage | null;
  /** PatternFly Label variant. "filled" renders a taller, higher-contrast label than the default "outline". */
  variant?: LabelProps['variant'];
};

export const isModelDeploymentStarting = (
  state: ModelDeploymentState,
  stoppedStates?: ToggleState,
): boolean =>
  stoppedStates?.isStarting === true ||
  state === ModelDeploymentState.LOADING ||
  state === ModelDeploymentState.PENDING ||
  state === ModelDeploymentState.STANDBY;

export const ModelStatusIcon: React.FC<ModelStatusIconProps> = ({
  state,
  defaultHeaderContent = 'Status',
  bodyContent = '',
  isCompact,
  onClick,
  stoppedStates,
  hideLabel,
  kueueStatus,
  variant,
}) => {
  const statusSettings = React.useMemo((): {
    label: string;
    color?: LabelProps['color'];
    status?: LabelProps['status'];
    icon: React.ReactNode;
    message?: string;
  } => {
    if (state === ModelDeploymentState.DELETING) {
      return {
        label: 'Deleting',
        color: 'grey',
        icon: <InProgressIcon className="ai-u-spin" />,
        message:
          'Waiting for Kubernetes and serving controllers to finish deleting this deployment.',
      };
    }
    // Highest-priority: service explicitly stopped
    if (stoppedStates?.isStopped) {
      return {
        label: 'Stopped',
        color: 'grey',
        icon: <OffIcon />,
        message: 'Offline and not using resources. To use the model, restart it.',
      };
    }

    if (stoppedStates?.isStopping) {
      return {
        label: 'Stopping',
        color: 'grey',
        icon: <InProgressIcon className="ai-u-spin" />,
        message:
          'Waiting for the deployment to stop. You can still delete or restart the deployment.',
      };
    }

    if (
      kueueStatus?.status &&
      KUEUE_STATUSES_OVERRIDE_MODEL_DEPLOYMENT.includes(kueueStatus.status)
    ) {
      const info = getKueueStatusInfo(kueueStatus.status);
      return {
        label: info.label,
        color: info.color,
        status: info.status,
        icon: <info.IconComponent className={info.iconClassName} />,
        message: kueueStatus.message,
      };
    }

    // Show 'Starting' for optimistic updates or for loading/pending states from the backend.
    const displayState = isModelDeploymentStarting(state, stoppedStates)
      ? ModelDeploymentState.LOADING
      : state;
    switch (displayState) {
      case ModelDeploymentState.LOADED:
        return {
          label: 'Ready',
          status: 'success',
          icon: <CheckCircleIcon />,
          message: 'Model deployment is active.',
        };
      case ModelDeploymentState.LOADING:
      case ModelDeploymentState.PENDING:
      case ModelDeploymentState.STANDBY:
        return {
          label: 'Starting',
          color: 'blue',
          icon: <InProgressIcon className="ai-u-spin" />,
          message: 'Model deployment is starting.',
        };
      case ModelDeploymentState.FAILED_TO_LOAD:
        return {
          label: 'Failed',
          status: 'danger',
          icon: <ExclamationCircleIcon />,
        };
      case ModelDeploymentState.UNKNOWN:
        return {
          label: defaultHeaderContent || 'Status',
          color: 'grey',
          icon: <OutlinedQuestionCircleIcon />,
        };
    }
  }, [state, defaultHeaderContent, stoppedStates, kueueStatus]);

  const content = hideLabel ? (
    <Icon
      style={{ cursor: 'pointer' }}
      status={statusSettings.status}
      aria-label={statusSettings.label}
      color={statusSettings.color}
      onClick={onClick}
    >
      {statusSettings.icon}
    </Icon>
  ) : (
    <Label
      isCompact={isCompact}
      variant={variant}
      color={statusSettings.color}
      status={statusSettings.status}
      icon={statusSettings.icon}
      data-testid="model-status-text"
      style={{ width: 'fit-content', cursor: onClick || bodyContent ? 'pointer' : undefined }}
      onClick={onClick}
    >
      {statusSettings.label}
    </Label>
  );

  if (onClick) {
    return content;
  }

  return (
    <Popover
      data-testid="model-status-tooltip"
      className="odh-u-scrollable"
      position="top"
      headerContent={statusSettings.label}
      bodyContent={statusSettings.message || bodyContent}
      isVisible={bodyContent ? undefined : false}
    >
      {content}
    </Popover>
  );
};
