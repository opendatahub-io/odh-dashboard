import { getCondition, getReadyCondition, isConditionTrue } from '~/odh/pages/mcpDeployments/utils';
import {
  McpConditionStatus,
  McpConditionType,
  McpProgressState,
  type McpDeployment,
  type McpDeploymentEvent,
  type McpDeploymentProgress,
  type McpProgressItem,
} from '~/odh/types/mcpDeploymentTypes';

/** What the deploy modal shows after Deploy is clicked. */
export enum McpDeployProgressPhase {
  /** The create request is in flight. */
  CREATING = 'creating',
  /** The MCPServer exists and the server is starting. */
  STARTING = 'starting',
  /** The server is running. */
  COMPLETE = 'complete',
  /** The server did not start within the time the modal waits. */
  TIMED_OUT = 'timedOut',
}

export enum McpDeployStepKey {
  CREATE = 'create',
  ACCEPTED = 'accepted',
  GATEWAY = 'gateway',
  READY = 'ready',
}

export enum McpDeployStepStatus {
  PENDING = 'pending',
  IN_PROGRESS = 'inProgress',
  DONE = 'done',
  FAILED = 'failed',
}

/** One line under a step: an object that was created, or a stage the step goes through. */
export type McpDeploySubStep = {
  key: string;
  label: string;
  status: McpDeployStepStatus;
  /** Why the sub-step is not done, from the cluster. */
  message?: string;
};

export type McpDeployStep = {
  key: McpDeployStepKey;
  label: string;
  status: McpDeployStepStatus;
  /** Why the step is not done, from the MCPServer's status. */
  message?: string;
  children: McpDeploySubStep[];
};

export type McpDeployStepsInput = {
  /** The latest read of the deployment; undefined until it is created. */
  deployment: McpDeployment | undefined;
  hasGateway: boolean;
  /** The create response, which alone says what the create made. */
  created?: McpDeployment;
  /** Gateway objects and pod events, when they could be read. */
  details?: McpDeploymentProgress;
};

const { DONE, FAILED, IN_PROGRESS, PENDING } = McpDeployStepStatus;

const done = (key: string, label: string): McpDeploySubStep => ({ key, label, status: DONE });

/**
 * Sub-steps that happen one after the other. A later one being done means the earlier ones
 * are too, even when the cluster no longer says so. The first one not done is in progress
 * (or failed, when it has a failure message); the ones after it have not started.
 */
const sequence = (
  items: { key: string; label: string; isDone: boolean; failure?: string; waiting?: string }[],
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

const getCreateChildren = (created: McpDeployment | undefined): McpDeploySubStep[] =>
  created
    ? [
        done('server', `MCP server: ${created.name}`),
        ...(created.gateway?.configRef
          ? [done('gateway-configmap', `Gateway ConfigMap: ${created.gateway.configRef}`)]
          : []),
        ...(created.configMaps ?? []).map((configMap) =>
          done(
            `configmap-${configMap.name}`,
            `ConfigMap: ${configMap.name} (${configMap.created ? 'created' : 'already existed'})`,
          ),
        ),
      ]
    : [];

const OPERATOR_STATUS_LABEL = 'MCP lifecycle operator status';

const getAcceptedChildren = (
  deployment: McpDeployment | undefined,
  status: McpDeployStepStatus,
  message: string | undefined,
): McpDeploySubStep[] => {
  if (!deployment) {
    return [];
  }
  const text: Record<McpDeployStepStatus, string> = {
    [DONE]: 'Accepted',
    [FAILED]: 'Rejected',
    [IN_PROGRESS]: 'Waiting',
    [PENDING]: 'Waiting',
  };
  return [
    {
      key: 'operator',
      label: `${OPERATOR_STATUS_LABEL}: ${text[status]}`,
      status,
      message: status === FAILED ? message : undefined,
    },
  ];
};

const ROUTE_LABEL = 'Route created on the listener';
const REGISTRATION_LABEL = 'Server added to the gateway';

const getGatewayChildren = (
  status: McpDeployStepStatus,
  gateway: McpDeploymentProgress['gateway'],
): McpDeploySubStep[] => {
  if (status === DONE) {
    return [done('route', ROUTE_LABEL), done('registration', REGISTRATION_LABEL)];
  }
  const readable = (item?: McpProgressItem): item is McpProgressItem =>
    !!item && item.state !== McpProgressState.UNKNOWN;
  if (!gateway || !readable(gateway.route) || !readable(gateway.registration)) {
    return [];
  }
  const toItem = (key: string, label: string, item: McpProgressItem) => ({
    key,
    label,
    isDone: item.state === McpProgressState.DONE,
    failure: item.state === McpProgressState.FAILED ? item.message || 'Rejected' : undefined,
    waiting: item.message,
  });
  return sequence(
    [
      toItem('route', ROUTE_LABEL, gateway.route),
      toItem('registration', REGISTRATION_LABEL, gateway.registration),
    ],
    status === IN_PROGRESS,
  );
};

const isPullProblem = (event: McpDeploymentEvent): boolean =>
  /pull|image/i.test(`${event.reason} ${event.message ?? ''}`);

/** The message of the latest Warning event that matches, if any. */
const latestWarning = (
  events: McpDeploymentEvent[],
  matches: (event: McpDeploymentEvent) => boolean,
): string | undefined => {
  const warning = events.toReversed().find((event) => event.type === 'Warning' && matches(event));
  return warning ? warning.message || warning.reason : undefined;
};

const getReadyChildren = (
  status: McpDeployStepStatus,
  deployment: McpDeployment | undefined,
  details: McpDeploymentProgress | undefined,
): McpDeploySubStep[] => {
  const verified = getCondition(deployment?.conditions ?? [], McpConditionType.VERIFIED);
  const isVerified = status === DONE || isConditionTrue(verified);
  // Without the events, only a finished start can be shown stage by stage.
  if (!isVerified && !details?.eventsReadable) {
    return [];
  }
  const events = details?.events ?? [];
  const has = (reason: string) => events.some((event) => event.reason === reason);
  const isPod = (event: McpDeploymentEvent) => event.kind === 'Pod';
  return sequence(
    [
      {
        key: 'pod-created',
        label: 'Pod created',
        isDone: has('SuccessfulCreate') || events.some(isPod),
        failure: latestWarning(events, (event) => event.reason === 'FailedCreate'),
      },
      {
        key: 'pod-assigned',
        label: 'Pod assigned to a node',
        isDone: has('Scheduled'),
        failure: latestWarning(events, (event) => event.reason === 'FailedScheduling'),
      },
      {
        key: 'image-pulled',
        label: has('Pulling') && !has('Pulled') ? 'Pulling image' : 'Image pulled',
        isDone: has('Pulled'),
        failure: latestWarning(events, (event) => isPod(event) && isPullProblem(event)),
      },
      {
        key: 'container-started',
        label: 'Container started',
        isDone: has('Started'),
        failure: latestWarning(
          events,
          (event) => isPod(event) && !isPullProblem(event) && event.reason !== 'FailedScheduling',
        ),
      },
      {
        key: 'handshake',
        label: 'MCP handshake succeeded',
        isDone: isVerified,
        failure:
          verified?.status === McpConditionStatus.FALSE
            ? verified.message || 'The server did not answer the MCP handshake.'
            : undefined,
      },
    ],
    status === IN_PROGRESS,
  );
};

/**
 * The deploy steps and how far the MCPServer has got. The step statuses come from its
 * status conditions alone; the sub-steps add what was created, the gateway objects and the
 * pod's events. Once the configuration is accepted, the gateway registers the server while
 * its pod starts, so those two steps are in progress together.
 */
export const getMcpDeploySteps = ({
  deployment,
  hasGateway,
  created,
  details,
}: McpDeployStepsInput): McpDeployStep[] => {
  const conditions = deployment?.conditions ?? [];
  const accepted = getCondition(conditions, McpConditionType.ACCEPTED);
  const gateway = getCondition(conditions, McpConditionType.GATEWAY_REGISTERED);
  const ready = getReadyCondition(conditions);

  const isAccepted = isConditionTrue(accepted);
  const acceptedStatus = !deployment
    ? PENDING
    : isAccepted
      ? DONE
      : accepted?.status === McpConditionStatus.FALSE
        ? FAILED
        : IN_PROGRESS;
  const afterAccepted = (isDone: boolean) => (isDone ? DONE : isAccepted ? IN_PROGRESS : PENDING);
  const gatewayStatus = afterAccepted(isConditionTrue(gateway));
  const readyStatus = afterAccepted(isConditionTrue(ready));
  const gatewayChildren = getGatewayChildren(gatewayStatus, details?.gateway);

  return [
    {
      key: McpDeployStepKey.CREATE,
      label: 'Create the MCP server',
      status: deployment ? DONE : IN_PROGRESS,
      children: getCreateChildren(created ?? deployment),
    },
    {
      key: McpDeployStepKey.ACCEPTED,
      label: 'Validate the configuration',
      status: acceptedStatus,
      children: getAcceptedChildren(deployment, acceptedStatus, accepted?.message),
    },
    ...(hasGateway
      ? [
          {
            key: McpDeployStepKey.GATEWAY,
            label: 'Register with the MCP gateway',
            status: gatewayStatus,
            // The sub-steps say the same in more detail.
            message:
              gatewayStatus === IN_PROGRESS && gatewayChildren.length === 0
                ? gateway?.message || undefined
                : undefined,
            children: gatewayChildren,
          },
        ]
      : []),
    {
      key: McpDeployStepKey.READY,
      label: 'Start the MCP server',
      status: readyStatus,
      message: readyStatus === IN_PROGRESS ? ready?.message || undefined : undefined,
      children: getReadyChildren(readyStatus, deployment, details),
    },
  ];
};

export const isMcpDeploymentRunning = (
  deployment: McpDeployment | undefined,
  hasGateway: boolean,
): boolean => getMcpDeploySteps({ deployment, hasGateway }).every((step) => step.status === DONE);
