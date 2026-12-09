export type MCPEnvVarSource = {
  secretKeyRef?: {
    name: string;
    key: string;
  };
  configMapKeyRef?: {
    name: string;
    key: string;
  };
};

export type MCPEnvVar = {
  name: string;
  value?: string;
  valueFrom?: MCPEnvVarSource;
};

export type MCPStorageSource = {
  type: string;
  configMap?: { name: string };
  secret?: { secretName: string };
};

export type MCPStorageMount = {
  path: string;
  permissions?: string;
  source: MCPStorageSource;
};

export type MCPServerCR = {
  apiVersion: string;
  kind: string;
  metadata: {
    name: string;
    namespace?: string;
    annotations?: Record<string, string>;
  };
  spec: {
    source: {
      type: string;
      containerImage?: {
        ref: string;
      };
    };
    config: {
      port: number;
      path?: string;
      arguments?: string[];
      env?: MCPEnvVar[];
      envFrom?: unknown[];
      storage?: MCPStorageMount[];
    };
    runtime?: {
      replicas?: number;
      security?: {
        serviceAccountName?: string;
      };
      resources?: {
        requests?: Record<string, string>;
        limits?: Record<string, string>;
      };
    };
  };
};

export enum McpConditionType {
  ACCEPTED = 'Accepted',
  AVAILABLE = 'Available',
  VERIFIED = 'Verified',
  GATEWAY_REGISTERED = 'GatewayRegistered',
}

export enum McpConditionStatus {
  TRUE = 'True',
  FALSE = 'False',
  UNKNOWN = 'Unknown',
}

export enum McpVerifiedReason {
  AUTH_SKIPPED = 'AuthSkipped',
}

export enum McpAcceptedReason {
  VALID = 'Valid',
  INVALID = 'Invalid',
}

export enum McpAvailableReason {
  AVAILABLE = 'Available',
  CONFIGURATION_INVALID = 'ConfigurationInvalid',
  WORKLOAD_UNAVAILABLE = 'WorkloadUnavailable',
  GATEWAY_NOT_REGISTERED = 'GatewayNotRegistered',
  SCALED_TO_ZERO = 'ScaledToZero',
  INITIALIZING = 'Initializing',
}

export type McpDeploymentCondition = {
  type: string;
  status: string;
  lastTransitionTime?: string;
  reason?: string;
  message?: string;
};

export type McpDeploymentAddress = {
  url: string;
};

export type McpDeployment = {
  name: string;
  displayName?: string;
  serverName?: string;
  /** Distinct from `serverName`, which traces catalog (not registry) deployments. */
  registryServer?: string;
  registryVersion?: string;
  /** Resolved server-side from the MLflow BFF when `registryServer` is set. Best-effort:
   * empty if it couldn't be resolved, so consumers should fall back to `registryServer`. */
  registryServerDisplayName?: string;
  namespace: string;
  uid: string;
  creationTimestamp: string;
  image: string;
  /** Actually-applied spec.config values, not requested ones. */
  port: number;
  path?: string;
  yaml?: string;
  conditions: McpDeploymentCondition[];
  address?: McpDeploymentAddress;
};

export type McpDeploymentList = {
  items: McpDeployment[];
  size: number;
};

/** The MCP gateway and listener chosen for a new deployment. */
export type McpDeploymentGatewayRef = {
  extensionName: string;
  extensionNamespace: string;
  listener: string;
};

export type McpDeploymentCreateRequest = {
  name?: string;
  displayName?: string;
  serverName?: string;
  registryServer?: string;
  registryVersion?: string;
  image: string;
  yaml?: string;
  gatewayRef?: McpDeploymentGatewayRef;
  configMaps?: McpDeploymentConfigMap[];
};

/** Left as it is when the namespace already has a ConfigMap of that name. */
export type McpDeploymentConfigMap = {
  name: string;
  data: Record<string, string>;
};

export type McpDeploymentUpdateRequest = {
  displayName?: string;
  serverName?: string;
  registryServer?: string;
  registryVersion?: string;
  image?: string;
  yaml?: string;
};

export type McpDeploymentEvent = {
  type: string;
  reason: string;
  message?: string;
  timestamp?: string;
  firstTimestamp?: string;
  kind: string;
  name: string;
};

export type McpDeploymentProgress = {
  hasGateway: boolean;
  eventsReadable: boolean;
  events: McpDeploymentEvent[];
};

export type McpDeployModalData = {
  name?: string;
  displayName?: string;
  namespace?: string;
  serverName?: string;
  /**
   * Distinct from `serverName`, which traces catalog (not registry) deployments.
   *
   * McpDeployModal also uses this field's presence as its sole signal for whether it's
   * prefilling from an external MCP Registry ("registry" flow, image editable, project
   * fixed) vs. from the internal catalog ("catalog" flow, image read-only, project
   * selectable). If you add a new caller/flow, set (or deliberately omit) `registryServer`
   * to match the UI behavior you want -- see `isRegistryPrefill` in McpDeployModal.
   */
  registryServer?: string;
  registryVersion?: string;
  catalogVersion?: string;
  image: string;
  yaml?: string;
};

/** Why an MCP server cannot be deployed (from the BFF deploy readiness endpoint). */
export enum McpDeployReadinessReason {
  OPERATOR_NOT_READY = 'OPERATOR_NOT_READY',
  GATEWAY_STATUS_UNAVAILABLE = 'GATEWAY_STATUS_UNAVAILABLE',
  NO_GATEWAY_AVAILABLE = 'NO_GATEWAY_AVAILABLE',
  /** There are ready gateways, but none has a wildcard listener. */
  NO_WILDCARD_LISTENER = 'NO_WILDCARD_LISTENER',
}

export type McpMissingPermission = {
  verb: string;
  resource: string;
};

export type McpGatewayListener = {
  name: string;
  hostname: string;
};

/** A ready MCPGatewayExtension, with its Gateway and that Gateway's wildcard listeners. */
export type McpAvailableGateway = {
  extensionName: string;
  extensionNamespace: string;
  gateway: {
    name: string;
    namespace: string;
    listeners: McpGatewayListener[];
  };
};

export type McpServerDeployReadiness = {
  /** True when the server can only be deployed with an MCP gateway. */
  gatewayRequired: boolean;
  /** False when a deploy prerequisite is missing. */
  deployable: boolean;
  /** Set only when `deployable` is false. */
  reason?: McpDeployReadinessReason;
  message?: string;
  /** Usable gateways, set only when a gateway is required and at least one is usable. */
  gateways?: McpAvailableGateway[];
};

/** The BFF's 403 to a deploy readiness check. It answers the check, so it is not an error. */
export type McpDeployForbidden = {
  forbidden: true;
  message?: string;
  missingPermission?: McpMissingPermission;
};

export type McpDeployReadinessAnswer = McpServerDeployReadiness | McpDeployForbidden;

export enum McpPrerequisiteState {
  FOUND = 'found',
  MISSING = 'missing',
  /** The object could not be read, for example for lack of access. */
  UNKNOWN = 'unknown',
}

export type McpPrerequisiteStatus = {
  name: string;
  state: McpPrerequisiteState;
};

export enum McpAccessState {
  ALLOWED = 'allowed',
  DENIED = 'denied',
  /** The access was not checked, or the check got no answer. */
  UNKNOWN = 'unknown',
}

export type McpPrerequisiteNames = {
  serviceAccounts: string[];
  configMaps: string[];
  secrets: string[];
};

export type McpDeployPrerequisitesStatus = {
  serviceAccounts: McpPrerequisiteStatus[];
  configMaps: McpPrerequisiteStatus[];
  secrets: McpPrerequisiteStatus[];
  configMapCreateAccess: McpAccessState;
};
