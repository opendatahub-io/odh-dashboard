// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import type { McpEnvVarMetadata } from '../../app/mcpServerCatalogTypes';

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
    };
  };
};

/** A catalog entry converted for deploying, with the variables the user sets in its YAML. */
export type McpServerConversion = {
  mcpServer: MCPServerCR;
  /** Left out when the BFF did not say, so callers keep the catalog entry's own list. */
  environmentVariables?: McpEnvVarMetadata[];
};

export enum McpConditionType {
  ACCEPTED = 'Accepted',
  /** v1alpha1 only; v1beta1 splits it into Available and Verified. */
  READY = 'Ready',
  AVAILABLE = 'Available',
  VERIFIED = 'Verified',
  /** Set only on servers deployed with an MCP gateway. */
  GATEWAY_REGISTERED = 'GatewayRegistered',
}

export enum McpConditionStatus {
  TRUE = 'True',
  FALSE = 'False',
  UNKNOWN = 'Unknown',
}

export enum McpVerifiedReason {
  /** The server asked for authentication, so the operator did not attempt the handshake. */
  AUTH_SKIPPED = 'AuthSkipped',
}

export enum McpAcceptedReason {
  VALID = 'Valid',
  INVALID = 'Invalid',
}

/** Reasons of the workload's condition: Ready on v1alpha1, Available on v1beta1. */
export enum McpReadyReason {
  AVAILABLE = 'Available',
  CONFIGURATION_INVALID = 'ConfigurationInvalid',
  DEPLOYMENT_UNAVAILABLE = 'DeploymentUnavailable',
  WORKLOAD_UNAVAILABLE = 'WorkloadUnavailable',
  SERVICE_UNAVAILABLE = 'ServiceUnavailable',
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

export type McpDeploymentGateway = {
  provider: string;
  configRef?: string;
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
  gateway?: McpDeploymentGateway;
  /** Set only in the create response: what became of each ConfigMap the request asked for. */
  configMaps?: McpDeploymentConfigMapResult[];
};

export type McpDeploymentConfigMapResult = {
  name: string;
  /** False when the project already had the ConfigMap. */
  created: boolean;
};

export enum McpProgressState {
  DONE = 'done',
  PENDING = 'pending',
  FAILED = 'failed',
  /** The object could not be read, for example for lack of access. */
  UNKNOWN = 'unknown',
}

export type McpProgressItem = {
  state: McpProgressState;
  message?: string;
};

/** A Kubernetes event about the server's Deployment, ReplicaSet or Pod. */
export type McpDeploymentEvent = {
  type: string;
  reason: string;
  message?: string;
  /** When it was last seen. A repeated event is one object whose time moves. */
  timestamp?: string;
  /** When it was first seen. */
  firstTimestamp?: string;
  kind: string;
  name: string;
};

/** What the MCPServer's conditions don't say about a deployment that is starting. */
export type McpDeploymentProgress = {
  /** Set only for a server deployed with an MCP gateway. */
  gateway?: {
    route: McpProgressItem;
    registration: McpProgressItem;
  };
  /** False when the events could not be read, so an empty list doesn't mean "none yet". */
  eventsReadable: boolean;
  events: McpDeploymentEvent[];
  /** When the BFF read this, by its own clock. */
  checkedAt?: string;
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

/** A ConfigMap the BFF creates for the MCP server when the namespace doesn't have it. */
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
  /** The catalog entry's version, shown once a catalog deploy completes. */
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

/**
 * A ready MCPGatewayExtension from the MCPLifecycleOperator status, with its Gateway and that
 * Gateway's wildcard listeners.
 */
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
  /** Usable gateways, set only when a gateway is required and at least one is usable. */
  gateways?: McpAvailableGateway[];
};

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

export type McpPrerequisiteNames = {
  serviceAccounts: string[];
  configMaps: string[];
  secrets: string[];
};

/** Which of an MCP server's prerequisite objects exist in a project. */
export type McpDeployPrerequisitesStatus = {
  serviceAccounts: McpPrerequisiteStatus[];
  configMaps: McpPrerequisiteStatus[];
  secrets: McpPrerequisiteStatus[];
};
