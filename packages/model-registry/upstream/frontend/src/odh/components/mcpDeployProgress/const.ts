export enum McpDeployReadFailure {
  NOT_FOUND = 'notFound',
  NOT_ALLOWED = 'notAllowed',
}

export enum McpDeployProgressPhase {
  CREATING = 'creating',
  STARTING = 'starting',
  COMPLETE = 'complete',
  TIMED_OUT = 'timedOut',
  INVALID = 'invalid',
  SCALED_TO_ZERO = 'scaledToZero',
  NOT_FOUND = 'notFound',
  NOT_ALLOWED = 'notAllowed',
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

export enum McpDeploySubStepKey {
  SERVER = 'server',
  OPERATOR = 'operator',
  POD_CREATED = 'pod-created',
  POD_ASSIGNED = 'pod-assigned',
  IMAGE_PULLED = 'image-pulled',
  CONTAINER_STARTED = 'container-started',
  HANDSHAKE = 'handshake',
}

export const MCP_DEPLOY_PROGRESS_TITLES: Record<McpDeployProgressPhase, string> = {
  [McpDeployProgressPhase.CREATING]: 'Deploying MCP server',
  [McpDeployProgressPhase.STARTING]: 'Deploying MCP server',
  [McpDeployProgressPhase.COMPLETE]: 'Deployment complete',
  [McpDeployProgressPhase.TIMED_OUT]: 'Deployment created',
  [McpDeployProgressPhase.INVALID]: 'Deployment created',
  [McpDeployProgressPhase.SCALED_TO_ZERO]: 'Deployment created',
  [McpDeployProgressPhase.NOT_FOUND]: 'Deployment created',
  [McpDeployProgressPhase.NOT_ALLOWED]: 'Deployment created',
};

export const MCP_DEPLOY_PROGRESS_BUTTON_LABELS = {
  WORKING: 'Working...',
  VIEW_DEPLOYMENTS: 'View deployments',
  CLOSE: 'Close',
} as const;

export const MCP_DEPLOY_STEP_LABELS: Record<McpDeployStepKey, string> = {
  [McpDeployStepKey.CREATE]: 'Create the MCP server',
  [McpDeployStepKey.ACCEPTED]: 'Validate the configuration',
  [McpDeployStepKey.GATEWAY]: 'Register with the MCP gateway',
  [McpDeployStepKey.READY]: 'Start the MCP server',
};

export const MCP_DEPLOY_HANDSHAKE_LABELS = {
  DEFAULT: 'MCP handshake',
  SUCCEEDED: 'MCP handshake succeeded',
  SKIPPED: 'MCP handshake skipped',
} as const;

export const getMcpDeployServerLabel = (name: string): string => `MCP server: ${name}`;

export const getMcpDeployOperatorLabel = (status: string): string =>
  `MCP lifecycle operator status: ${status}`;

export const getMcpDeployStepDetailsLabel = (label: string): string => `${label} details`;

export const MCP_DEPLOY_OPERATOR_STATUS_TEXT: Record<McpDeployStepStatus, string> = {
  [McpDeployStepStatus.DONE]: 'Accepted',
  [McpDeployStepStatus.FAILED]: 'Rejected',
  [McpDeployStepStatus.IN_PROGRESS]: 'Waiting',
  [McpDeployStepStatus.PENDING]: 'Waiting',
};

export const MCP_DEPLOY_STEP_STATUS_TEXT: Record<McpDeployStepStatus, string> = {
  [McpDeployStepStatus.DONE]: 'done',
  [McpDeployStepStatus.IN_PROGRESS]: 'in progress',
  [McpDeployStepStatus.PENDING]: 'not started',
  [McpDeployStepStatus.FAILED]: 'failed',
};

export const MCP_DEPLOY_PROGRESS_STEPPER_LABEL = 'Deployment progress';

export const MCP_DEPLOY_VERSION_LABEL = 'Version:';

export const MCP_DEPLOY_COMPLETE_DESCRIPTIONS = {
  REGISTRY_VERSION: 'Your MCP server was deployed.',
  CATALOG_VERSION: 'Your MCP server was deployed with the default catalog version.',
} as const;

export const MCP_DEPLOY_PROGRESS_ALERT_TITLES = {
  COMPLETE: 'MCP server is running',
  TIMED_OUT: "The MCP server hasn't started yet",
} as const;

export const MCP_DEPLOY_PROGRESS_MESSAGES = {
  STARTING:
    'This can take a few minutes. You can close this dialog and the deployment will continue. Its status is on the deployments page.',
  INVALID:
    'The deployment was created, but its configuration is invalid. Fix the problem shown above. This dialog keeps checking, and its status is also on the deployments page.',
  SCALED_TO_ZERO:
    'The deployment was created. The server starts when it is scaled up. This dialog keeps checking, and its status is also on the deployments page.',
  TIMED_OUT:
    'The deployment was created, but the server is still starting or needs attention. This dialog keeps checking, and its status is also on the deployments page.',
  HANDSHAKE_UNANSWERED: 'The server did not answer the MCP handshake.',
} as const;

export const MCP_DEPLOY_READ_FAILURE_ALERTS: Partial<
  Record<McpDeployProgressPhase, { title: string; body: string }>
> = {
  [McpDeployProgressPhase.NOT_FOUND]: {
    title: 'The MCP server no longer exists',
    body: 'The deployment was created, but it can no longer be found. It may have been deleted. This dialog has stopped checking.',
  },
  [McpDeployProgressPhase.NOT_ALLOWED]: {
    title: "The MCP server can't be read",
    body: 'The deployment was created, but you are not allowed to read it, or your session has expired. This dialog has stopped checking. Its status is on the deployments page.',
  },
};

export const MCP_DEPLOY_POD_STAGES = [
  { key: McpDeploySubStepKey.POD_CREATED, label: 'Pod created', success: 'SuccessfulCreate' },
  {
    key: McpDeploySubStepKey.POD_ASSIGNED,
    label: 'Pod assigned to a node',
    success: 'Scheduled',
  },
  { key: McpDeploySubStepKey.IMAGE_PULLED, label: 'Image pulled', success: 'Pulled' },
  { key: McpDeploySubStepKey.CONTAINER_STARTED, label: 'Container started', success: 'Started' },
];

export const MCP_DEPLOY_IMAGE_PULLING_LABEL = 'Pulling image';

export const MCP_DEPLOY_READ_FAILURE_PHASES: Record<McpDeployReadFailure, McpDeployProgressPhase> =
  {
    [McpDeployReadFailure.NOT_FOUND]: McpDeployProgressPhase.NOT_FOUND,
    [McpDeployReadFailure.NOT_ALLOWED]: McpDeployProgressPhase.NOT_ALLOWED,
  };

export const MCP_DEPLOY_READ_FAILURES_BY_STATUS: Record<string, McpDeployReadFailure | undefined> =
  {
    '404': McpDeployReadFailure.NOT_FOUND,
    '401': McpDeployReadFailure.NOT_ALLOWED,
    '403': McpDeployReadFailure.NOT_ALLOWED,
  };

export const MCP_DEPLOY_PROGRESS_POLL_INTERVAL = 2000;
export const MCP_DEPLOY_PROGRESS_TIMEOUT = 120000;
export const MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL = 10000;
export const MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT = 10000;
