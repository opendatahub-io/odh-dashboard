import {
  getCondition,
  getSkippedHandshake,
  isConditionTrue,
  isMcpServerRunning,
} from '~/odh/pages/mcpDeployments/utils';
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
  /** The operator rejected the configuration, so nothing starts until it is fixed. */
  REJECTED = 'rejected',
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
  /** What the cluster says about the sub-step, when there is more to it than its status. */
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
  /** The current time in milliseconds, for telling how long the pod has been stuck. */
  now?: number;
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
 * Whether the server has started, by the same rule as the deployments table, and the
 * condition it is waiting on when it hasn't: the workload's first, then the handshake's.
 * A v1alpha1 MCPServer reports both as a single Ready condition.
 */
const getStartState = (
  conditions: McpDeployment['conditions'],
): { started: boolean; waitingOn?: McpDeployment['conditions'][number] } => {
  const started = isMcpServerRunning(conditions);
  const ready = getCondition(conditions, McpConditionType.READY);
  if (ready) {
    return { started, waitingOn: ready };
  }
  const available = getCondition(conditions, McpConditionType.AVAILABLE);
  const verified = getCondition(conditions, McpConditionType.VERIFIED);
  return { started, waitingOn: isConditionTrue(available) ? verified : available };
};

const POD_STAGES = [
  { key: 'pod-created', label: 'Pod created', success: 'SuccessfulCreate' },
  { key: 'pod-assigned', label: 'Pod assigned to a node', success: 'Scheduled' },
  { key: 'image-pulled', label: 'Image pulled', success: 'Pulled' },
  { key: 'container-started', label: 'Container started', success: 'Started' },
];

/**
 * Problems that mean the pod can't get further without a fix: it can't be created or
 * scheduled, its image can't be pulled, a volume can't be mounted, or its container can't
 * be created or keeps crashing. Any other warning is part of a normal start.
 */
const STUCK_REASONS = new Set([
  'FailedCreate',
  'FailedScheduling',
  'FailedMount',
  'FailedAttachVolume',
  'Failed',
  'InspectFailed',
  'BackOff',
]);

/** How long the pod may have such a problem before its stage is shown as failed. */
export const MCP_DEPLOY_STUCK_GRACE = 15000;

/** How long the pod has to keep going after a problem before the problem counts as over. */
export const MCP_DEPLOY_PROGRESS_SETTLE = 5000;

/**
 * A Warning, or a back-off. While an image can't be pulled, Kubernetes reports the back-off
 * as a normal event between the warnings, and it is no sign of progress.
 */
const isTrouble = (event: McpDeploymentEvent): boolean =>
  event.type === 'Warning' || event.reason === 'BackOff';

const eventMessage = (event: McpDeploymentEvent): string => event.message || event.reason;

/**
 * What the pod is waiting on at the stage it has reached. Kubernetes reports a problem on
 * the pod, or on the ReplicaSet when the pod can't be created, without saying which stage it
 * belongs to, so it is shown at the first stage that isn't done.
 *
 * A repeated event is one object whose time moves, so the events' order says little. What
 * counts is their times:
 *   - a problem is over once the pod has done something else since and kept at it for a
 *     moment. A retry that fails again within that moment doesn't end it, so a pod that
 *     keeps failing isn't shown as recovered at each attempt;
 *   - a problem is a failure when it is one that needs a fix and has lasted a while,
 *     counted from when it first appeared. Many clear on their own in a second or two, for
 *     example a volume that is mounted on the next try.
 *
 * Without a time to measure from, a problem is shown but never called a failure.
 */
const getPodWarning = (
  events: McpDeploymentEvent[],
  now: number,
): { failure?: string; waiting?: string } => {
  const at = (text: string | undefined) => Date.parse(text ?? '');
  const progressTimes = events
    .filter((event) => !isTrouble(event))
    .map((event) => at(event.timestamp));
  const active = events.filter(isTrouble).filter((trouble) => {
    const lastSeen = at(trouble.timestamp);
    return !progressTimes.some(
      (progress) => progress > lastSeen && now - progress >= MCP_DEPLOY_PROGRESS_SETTLE,
    );
  });
  if (active.length === 0) {
    return {};
  }
  const firstSeen = (event: McpDeploymentEvent) => at(event.firstTimestamp ?? event.timestamp);
  const stuck = active
    .filter(
      (event) =>
        STUCK_REASONS.has(event.reason) && now - firstSeen(event) >= MCP_DEPLOY_STUCK_GRACE,
    )
    .toSorted((a, b) => firstSeen(a) - firstSeen(b));
  if (stuck.length > 0) {
    // The earliest warning is the cause; the ones after it only say it is being retried.
    return { failure: eventMessage(stuck.find((event) => event.type === 'Warning') ?? stuck[0]) };
  }
  return {
    waiting: eventMessage(
      active.findLast((event) => event.type === 'Warning') ?? active[active.length - 1],
    ),
  };
};

const getReadyChildren = (
  status: McpDeployStepStatus,
  deployment: McpDeployment | undefined,
  details: McpDeploymentProgress | undefined,
  now: number,
): McpDeploySubStep[] => {
  const verified = getCondition(deployment?.conditions ?? [], McpConditionType.VERIFIED);
  const isVerified = status === DONE || isConditionTrue(verified);
  // Without the events, only a finished start can be shown stage by stage.
  if (!isVerified && !details?.eventsReadable) {
    return [];
  }
  const events = details?.events ?? [];
  const has = (reason: string) => events.some((event) => event.reason === reason);
  const podWarning = getPodWarning(events, now);
  const skippedHandshake = getSkippedHandshake(deployment?.conditions ?? []);
  const children = sequence(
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
        ...podWarning,
      })),
      {
        key: 'handshake',
        label: skippedHandshake ? 'MCP handshake skipped' : 'MCP handshake succeeded',
        isDone: isVerified,
        ...(verified?.status === McpConditionStatus.FALSE
          ? { failure: verified.message || 'The server did not answer the MCP handshake.' }
          : podWarning),
      },
    ],
    status === IN_PROGRESS,
  );
  return skippedHandshake?.message
    ? children.map((child) =>
        child.key === 'handshake' ? { ...child, message: skippedHandshake.message } : child,
      )
    : children;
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
  now = Date.now(),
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
      // The BFF's clock is nearer the cluster's than the browser's is.
      children: getReadyChildren(
        readyStatus,
        deployment,
        details,
        Date.parse(details?.checkedAt ?? '') || now,
      ),
    },
  ];
};

/** Whether the operator has rejected the server's configuration. */
export const isMcpDeploymentRejected = (deployment: McpDeployment | undefined): boolean =>
  getCondition(deployment?.conditions ?? [], McpConditionType.ACCEPTED)?.status ===
  McpConditionStatus.FALSE;

export const isMcpDeploymentRunning = (
  deployment: McpDeployment | undefined,
  hasGateway: boolean,
): boolean => getMcpDeploySteps({ deployment, hasGateway }).every((step) => step.status === DONE);

/** What the deploy modal shows once Deploy is clicked; `created` is unset while the create is out. */
export const getMcpDeployProgressPhase = ({
  created,
  deployment,
  hasGateway,
  timedOut,
}: {
  created: McpDeployment | undefined;
  /** The deployment as last read, which starts as the created one. */
  deployment: McpDeployment | undefined;
  hasGateway: boolean;
  timedOut: boolean;
}): McpDeployProgressPhase => {
  if (!created) {
    return McpDeployProgressPhase.CREATING;
  }
  if (isMcpDeploymentRunning(deployment, hasGateway)) {
    return McpDeployProgressPhase.COMPLETE;
  }
  if (isMcpDeploymentRejected(deployment)) {
    return McpDeployProgressPhase.REJECTED;
  }
  return timedOut ? McpDeployProgressPhase.TIMED_OUT : McpDeployProgressPhase.STARTING;
};
