import {
  getCondition,
  getMcpServerPhase,
  isConditionTrue,
  isMcpServerRunning,
  McpServerPhase,
} from '~/odh/utils/mcpServerConditions';
import { getStatusInfo } from '~/odh/pages/mcpDeployments/utils';
import {
  McpConditionType,
  McpVerifiedReason,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentEvent,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getMcpDeployOperatorLabel,
  getMcpDeployServerLabel,
  MCP_DEPLOY_HANDSHAKE_LABELS,
  MCP_DEPLOY_IMAGE_PULLING_LABEL,
  MCP_DEPLOY_OPERATOR_STATUS_TEXT,
  MCP_DEPLOY_POD_STAGES,
  MCP_DEPLOY_PROGRESS_MESSAGES,
  MCP_DEPLOY_READ_FAILURE_PHASES,
  MCP_DEPLOY_STEP_LABELS,
  McpDeployProgressPhase,
  McpDeployReadFailure,
  McpDeployStepKey,
  McpDeployStepStatus,
  McpDeploySubStepKey,
} from '~/odh/components/mcpDeployProgress/const';

type StepState = {
  label: string;
  status: McpDeployStepStatus;
  message?: string;
};

export type McpDeploySubStep = StepState & { key: McpDeploySubStepKey };

export type McpDeployStep = StepState & {
  key: McpDeployStepKey;
  children: McpDeploySubStep[];
};

export type McpDeployStepsInput = {
  deployment: McpDeployment | undefined;
  details?: McpDeploymentProgress;
};

const { DONE, FAILED, IN_PROGRESS, PENDING } = McpDeployStepStatus;

const done = (key: McpDeploySubStepKey, label: string): McpDeploySubStep => ({
  key,
  label,
  status: DONE,
});

// A done sub-step implies the earlier ones, whose events may be gone.
const sequence = (
  items: {
    key: McpDeploySubStepKey;
    label: string;
    isDone: boolean;
    failure?: string;
    waiting?: string;
  }[],
  isActive: boolean,
): McpDeploySubStep[] => {
  const lastDone = items.reduce((last, item, index) => (item.isDone ? index : last), -1);
  return items.map(({ key, label, failure, waiting }, index) => {
    if (index <= lastDone) {
      return done(key, label);
    }
    if (index > lastDone + 1 || !isActive) {
      return { key, label, status: PENDING };
    }
    return failure
      ? { key, label, status: FAILED, message: failure }
      : { key, label, status: IN_PROGRESS, message: waiting };
  });
};

const getConditionText = (condition: McpDeploymentCondition | undefined): string | undefined =>
  condition?.message || condition?.reason || undefined;

const getHandshakeLabel = (isSkipped: boolean, isVerified: boolean): string => {
  if (isSkipped) {
    return MCP_DEPLOY_HANDSHAKE_LABELS.SKIPPED;
  }
  return isVerified ? MCP_DEPLOY_HANDSHAKE_LABELS.SUCCEEDED : MCP_DEPLOY_HANDSHAKE_LABELS.DEFAULT;
};

// While an image can't be pulled, Kubernetes reports the back-off as a Normal event.
const isTrouble = (event: McpDeploymentEvent): boolean =>
  event.type === 'Warning' || event.reason === 'BackOff';

const getPodProblem = (events: McpDeploymentEvent[]): string | undefined => {
  const at = (text: string | undefined) => Date.parse(text ?? '') || 0;
  const lastProgress = Math.max(
    0,
    ...events.filter((event) => !isTrouble(event)).map((event) => at(event.timestamp)),
  );
  const ongoing = events
    .filter((event) => isTrouble(event) && at(event.timestamp) >= lastProgress)
    .toSorted((a, b) => at(a.firstTimestamp ?? a.timestamp) - at(b.firstTimestamp ?? b.timestamp));
  if (ongoing.length === 0) {
    return undefined;
  }
  const problem = ongoing.find((event) => event.type === 'Warning') ?? ongoing[0];
  return problem.message || problem.reason;
};

const getReadyChildren = (
  status: McpDeployStepStatus,
  conditions: McpDeployment['conditions'],
  details: McpDeploymentProgress | undefined,
): McpDeploySubStep[] => {
  const phase = getMcpServerPhase(conditions);
  if (phase.phase === McpServerPhase.SCALED_TO_ZERO) {
    return [];
  }
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  const isVerified = status === DONE || isConditionTrue(verified);
  if (!isVerified && !details?.eventsReadable) {
    return [];
  }
  const events = details?.events ?? [];
  const has = (reason: string) => events.some((event) => event.reason === reason);
  const problem = getPodProblem(events);
  const podState =
    phase.phase === McpServerPhase.UNAVAILABLE || phase.phase === McpServerPhase.CONFIG_INVALID
      ? { failure: problem ?? getStatusInfo(conditions).popoverBody }
      : { waiting: problem };
  const skippedHandshake =
    isConditionTrue(verified) && verified?.reason === McpVerifiedReason.AUTH_SKIPPED
      ? verified
      : undefined;
  const children = sequence(
    [
      ...MCP_DEPLOY_POD_STAGES.map((stage) => ({
        key: stage.key,
        label:
          stage.key === McpDeploySubStepKey.IMAGE_PULLED && has('Pulling') && !has('Pulled')
            ? MCP_DEPLOY_IMAGE_PULLING_LABEL
            : stage.label,
        isDone:
          has(stage.success) ||
          (stage.key === McpDeploySubStepKey.POD_CREATED &&
            events.some((event) => event.kind === 'Pod')),
        ...podState,
      })),
      {
        key: McpDeploySubStepKey.HANDSHAKE,
        label: getHandshakeLabel(!!skippedHandshake, isVerified),
        isDone: isVerified,
        ...(phase.phase === McpServerPhase.HANDSHAKE_FAILED
          ? {
              failure: phase.condition.message || MCP_DEPLOY_PROGRESS_MESSAGES.HANDSHAKE_UNANSWERED,
            }
          : podState),
      },
    ],
    status === IN_PROGRESS || status === FAILED,
  );
  return skippedHandshake?.message
    ? children.map((child) =>
        child.key === McpDeploySubStepKey.HANDSHAKE
          ? { ...child, message: skippedHandshake.message }
          : child,
      )
    : children;
};

const getReadyStatus = (
  phase: McpServerPhase,
  isRunning: boolean,
  isAccepted: boolean,
): McpDeployStepStatus => {
  if (isRunning) {
    return DONE;
  }
  if (!isAccepted || phase === McpServerPhase.SCALED_TO_ZERO) {
    return PENDING;
  }
  return phase === McpServerPhase.CONFIG_INVALID ? FAILED : IN_PROGRESS;
};

// The gateway registers the server while its pod starts, so those two steps run together.
export const getMcpDeploySteps = ({
  deployment,
  details,
}: McpDeployStepsInput): McpDeployStep[] => {
  const conditions = deployment?.conditions ?? [];
  const { phase } = getMcpServerPhase(conditions);
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const gateway = getCondition(conditions, McpConditionType.GATEWAY_REGISTERED);
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const waitingOn = isConditionTrue(available)
    ? getCondition(conditions, McpConditionType.VERIFIED)
    : available;

  const isRunning = isMcpServerRunning(conditions);
  const isAccepted = isRunning || isConditionTrue(accepted);
  const getAcceptedStatus = () => {
    if (!deployment) {
      return PENDING;
    }
    if (phase === McpServerPhase.REJECTED) {
      return FAILED;
    }
    return isAccepted ? DONE : IN_PROGRESS;
  };
  const acceptedStatus = getAcceptedStatus();
  const getGatewayStatus = () => {
    if (isConditionTrue(gateway)) {
      return DONE;
    }
    return isAccepted ? IN_PROGRESS : PENDING;
  };
  const gatewayStatus = getGatewayStatus();
  const readyStatus = getReadyStatus(phase, isRunning, isAccepted);
  const readyChildren = getReadyChildren(readyStatus, conditions, details);
  const gatewayMessage =
    details?.hasGateway && gatewayStatus === IN_PROGRESS ? getConditionText(gateway) : undefined;
  const getReadyMessage = () => {
    if (readyStatus === IN_PROGRESS) {
      const message = waitingOn?.message || undefined;
      const isShownElsewhere =
        readyChildren.some((child) => child.message) || message === gatewayMessage;
      return isShownElsewhere ? undefined : message;
    }
    return readyStatus === FAILED && readyChildren.length === 0
      ? getStatusInfo(conditions).popoverBody
      : undefined;
  };

  return [
    {
      key: McpDeployStepKey.CREATE,
      label: MCP_DEPLOY_STEP_LABELS[McpDeployStepKey.CREATE],
      status: deployment ? DONE : IN_PROGRESS,
      children: deployment
        ? [done(McpDeploySubStepKey.SERVER, getMcpDeployServerLabel(deployment.name))]
        : [],
    },
    {
      key: McpDeployStepKey.ACCEPTED,
      label: MCP_DEPLOY_STEP_LABELS[McpDeployStepKey.ACCEPTED],
      status: acceptedStatus,
      children: deployment
        ? [
            {
              key: McpDeploySubStepKey.OPERATOR,
              label: getMcpDeployOperatorLabel(MCP_DEPLOY_OPERATOR_STATUS_TEXT[acceptedStatus]),
              status: acceptedStatus,
              message: acceptedStatus === FAILED ? accepted?.message : undefined,
            },
          ]
        : [],
    },
    ...(details?.hasGateway
      ? [
          {
            key: McpDeployStepKey.GATEWAY,
            label: MCP_DEPLOY_STEP_LABELS[McpDeployStepKey.GATEWAY],
            status: gatewayStatus,
            message: gatewayMessage,
            children: [],
          },
        ]
      : []),
    {
      key: McpDeployStepKey.READY,
      label: MCP_DEPLOY_STEP_LABELS[McpDeployStepKey.READY],
      status: readyStatus,
      message: getReadyMessage(),
      children: readyChildren,
    },
  ];
};

// Polling stops here. No earlier than COMPLETE, since the gateway step must be done too.
export const isMcpDeployProgressSettled = (
  deployment: McpDeployment | undefined,
  details: McpDeploymentProgress | undefined,
): boolean => getMcpDeploySteps({ deployment, details }).every((step) => step.status === DONE);

export const getMcpDeployProgressPhase = ({
  created,
  deployment,
  timedOut,
  readFailure,
}: {
  created: McpDeployment | undefined;
  deployment: McpDeployment | undefined;
  timedOut: boolean;
  readFailure?: McpDeployReadFailure;
}): McpDeployProgressPhase => {
  if (!created) {
    return McpDeployProgressPhase.CREATING;
  }
  if (readFailure) {
    return MCP_DEPLOY_READ_FAILURE_PHASES[readFailure];
  }
  const conditions = deployment?.conditions ?? [];
  if (isMcpServerRunning(conditions)) {
    return McpDeployProgressPhase.COMPLETE;
  }
  switch (getMcpServerPhase(conditions).phase) {
    case McpServerPhase.REJECTED:
    case McpServerPhase.CONFIG_INVALID:
      return McpDeployProgressPhase.INVALID;
    case McpServerPhase.SCALED_TO_ZERO:
      return McpDeployProgressPhase.SCALED_TO_ZERO;
    default:
      return timedOut ? McpDeployProgressPhase.TIMED_OUT : McpDeployProgressPhase.STARTING;
  }
};
