import { getCondition, isConditionTrue } from '~/odh/pages/mcpDeployments/utils';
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

/**
 * Whether the server has started, and why not when it hasn't. A v1beta1 MCPServer has
 * started once the MCP handshake is verified, which the operator only attempts after the
 * workload is available. Available alone is not enough: the handshake may still fail.
 * A v1alpha1 MCPServer reports both as a single Ready condition.
 */
const getStartState = (
  conditions: McpDeployment['conditions'],
): { started: boolean; waitingOn?: McpDeployment['conditions'][number] } => {
  const ready = getCondition(conditions, McpConditionType.READY);
  if (ready) {
    return { started: isConditionTrue(ready), waitingOn: ready };
  }
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  return {
    started: isConditionTrue(available) && isConditionTrue(verified),
    waitingOn: isConditionTrue(available) ? verified : available,
  };
};

const POD_STAGES = [
  { key: 'pod-created', label: 'Pod created', success: 'SuccessfulCreate' },
  { key: 'pod-assigned', label: 'Pod assigned to a node', success: 'Scheduled' },
  { key: 'image-pulled', label: 'Image pulled', success: 'Pulled' },
  { key: 'container-started', label: 'Container started', success: 'Started' },
];

/** Warnings that are part of a normal start and say nothing is wrong yet. */
const TRANSIENT_WARNINGS = new Set(['Unhealthy']);

/**
 * What stops the pod at the stage it has reached: the latest Warning since the last stage
 * it completed. Kubernetes reports a problem on the pod, or on the ReplicaSet when the pod
 * can't be created, without saying which stage it belongs to. Tying it to the first stage
 * that isn't done shows it wherever the pod is stuck, for example a volume that can't be
 * mounted before the image is pulled, or a container that keeps crashing after it started.
 */
const getBlockingWarning = (events: McpDeploymentEvent[]): string | undefined => {
  const successes = new Set(POD_STAGES.map((stage) => stage.success));
  const lastSuccess = events.findLastIndex((event) => successes.has(event.reason));
  const warning = events
    .slice(lastSuccess + 1)
    .findLast((event) => event.type === 'Warning' && !TRANSIENT_WARNINGS.has(event.reason));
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
  const blockingWarning = getBlockingWarning(events);
  return sequence(
    [
      ...POD_STAGES.map((stage) => ({
        key: stage.key,
        label:
          stage.key === 'image-pulled' && has('Pulling') && !has('Pulled')
            ? 'Pulling image'
            : stage.label,
        isDone:
          has(stage.success) ||
          // Any event about the pod means it was created.
          (stage.key === 'pod-created' && events.some((event) => event.kind === 'Pod')),
        failure: blockingWarning,
      })),
      {
        key: 'handshake',
        label: 'MCP handshake succeeded',
        isDone: isVerified,
        failure:
          verified?.status === McpConditionStatus.FALSE
            ? verified.message || 'The server did not answer the MCP handshake.'
            : blockingWarning,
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
  const start = getStartState(conditions);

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
  const readyStatus = afterAccepted(start.started);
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
      message: readyStatus === IN_PROGRESS ? start.waitingOn?.message || undefined : undefined,
      children: getReadyChildren(readyStatus, deployment, details),
    },
  ];
};

export const isMcpDeploymentRunning = (
  deployment: McpDeployment | undefined,
  hasGateway: boolean,
): boolean => getMcpDeploySteps({ deployment, hasGateway }).every((step) => step.status === DONE);
