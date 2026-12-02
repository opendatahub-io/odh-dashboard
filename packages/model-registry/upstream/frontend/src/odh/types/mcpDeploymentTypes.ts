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
  READY = 'Ready',
}

export enum McpConditionStatus {
  TRUE = 'True',
  FALSE = 'False',
}

export enum McpAcceptedReason {
  VALID = 'Valid',
  INVALID = 'Invalid',
}

export enum McpReadyReason {
  AVAILABLE = 'Available',
  CONFIGURATION_INVALID = 'ConfigurationInvalid',
  DEPLOYMENT_UNAVAILABLE = 'DeploymentUnavailable',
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
  /** Set only in the create response: what became of each ConfigMap the request asked for. */
  configMaps?: McpDeploymentConfigMapResult[];
};

export type McpDeploymentConfigMapResult = {
  name: string;
  /** False when the project already had the ConfigMap. */
  created: boolean;
};

export type McpDeploymentList = {
  items: McpDeployment[];
  size: number;
};

export type McpDeploymentCreateRequest = {
  name?: string;
  displayName?: string;
  serverName?: string;
  registryServer?: string;
  registryVersion?: string;
  image: string;
  yaml?: string;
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
  image: string;
  yaml?: string;
};

/** Why a catalog MCP server cannot be deployed (from the BFF deploy readiness endpoint). */
export enum McpDeployReadinessReason {
  OPERATOR_NOT_READY = 'OPERATOR_NOT_READY',
  GATEWAY_STATUS_UNAVAILABLE = 'GATEWAY_STATUS_UNAVAILABLE',
  NO_GATEWAY_AVAILABLE = 'NO_GATEWAY_AVAILABLE',
}

export type McpServerDeployReadiness = {
  /** True when the server can only be deployed with an MCP gateway. */
  gatewayRequired: boolean;
  /** False when a deploy prerequisite is missing. */
  deployable: boolean;
  /** Set only when `deployable` is false. */
  reason?: McpDeployReadinessReason;
  message?: string;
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
