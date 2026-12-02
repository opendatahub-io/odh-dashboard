import * as React from 'react';
import { Label, Popover } from '@patternfly/react-core';
import {
  CheckCircleIcon,
  ExclamationCircleIcon,
  ExclamationTriangleIcon,
  InProgressIcon,
} from '@patternfly/react-icons';
import { McpDeploymentCondition } from '~/odh/types/mcpDeploymentTypes';
import { getStatusInfo, getUnavailableGraceEnd, McpDeploymentStatusInfo } from './utils';

type McpDeploymentStatusLabelProps = {
  conditions: McpDeploymentCondition[];
  creationTimestamp?: string;
};

const statusIconMap: Record<McpDeploymentStatusInfo['status'], React.ReactNode> = {
  success: <CheckCircleIcon />,
  danger: <ExclamationCircleIcon />,
  warning: <ExclamationTriangleIcon />,
  info: <InProgressIcon />,
  neutral: undefined,
};

const McpDeploymentStatusLabel: React.FC<McpDeploymentStatusLabelProps> = ({
  conditions,
  creationTimestamp,
}) => {
  const graceEnd = getUnavailableGraceEnd(conditions, creationTimestamp);
  const [graceEndedAt, setGraceEndedAt] = React.useState(0);
  // The state alone would be stale for conditions that arrive after the timer fired.
  const now = Math.max(graceEndedAt, Date.now());

  // The list is polled less often than the grace period is long.
  React.useEffect(() => {
    if (graceEnd === undefined) {
      return undefined;
    }
    const remaining = graceEnd - Date.now();
    if (remaining <= 0) {
      return undefined;
    }
    // A timer may fire a moment early, so the time it was set for is the earliest reported.
    const timer = setTimeout(() => setGraceEndedAt(graceEnd), remaining);
    return () => clearTimeout(timer);
  }, [graceEnd]);

  const { label, status, popoverBody } = getStatusInfo(conditions, { creationTimestamp, now });

  return (
    <Popover bodyContent={popoverBody} data-testid="mcp-deployment-status-popover">
      <Label
        status={status === 'neutral' ? undefined : status}
        icon={statusIconMap[status]}
        data-testid="mcp-deployment-status-label"
      >
        {label}
      </Label>
    </Popover>
  );
};

export default McpDeploymentStatusLabel;
