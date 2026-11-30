import type {
  McpConfigMapKey,
  McpConfigMapRequirement,
  McpPrerequisites,
  McpSecretKey,
} from '~/app/mcpServerCatalogTypes';
import {
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
  type McpDeploymentConfigMap,
  type McpPrerequisiteNames,
} from '~/odh/types/mcpDeploymentTypes';

/** Prerequisite kinds whose presence in the project the BFF can check. */
export enum McpPrerequisiteResourceType {
  SERVICE_ACCOUNT = 'serviceAccount',
  CONFIG_MAP = 'configMap',
}

export type McpPrerequisiteRow = {
  key: string;
  kind: string;
  name?: string;
  description?: string;
  required: boolean;
  /** Created on deploy from the catalog's default content when the project doesn't have it. */
  createdIfMissing?: boolean;
  /** Set when the row names an object whose presence can be checked. */
  resourceType?: McpPrerequisiteResourceType;
};

const CREATED_IF_MISSING_DESCRIPTION =
  "Created with the catalog's default settings if the project doesn't have it yet.";

const hasRequiredKey = (keys?: (McpSecretKey | McpConfigMapKey)[]): boolean =>
  !keys?.length || keys.some((key) => key.required);

const OPENSHIFT_MCP_SERVER_REPOSITORY = /^openshift-mcp-server(-rhel[0-9]+)?$/;

/**
 * Whether the image is the MCP server for Red Hat OpenShift, on any registry, tag, or digest.
 * Mirrors the BFF's isOpenShiftMcpServerImage, which decides whether a gateway is required.
 */
export const isOpenShiftMcpServerImage = (ref: string): boolean => {
  const [withoutDigest] = ref
    .trim()
    .toLowerCase()
    .replace(/^(oci|docker):\/\//, '')
    .split('@');
  const [repository] = withoutDigest.slice(withoutDigest.lastIndexOf('/') + 1).split(':');
  return OPENSHIFT_MCP_SERVER_REPOSITORY.test(repository);
};

/** The ConfigMap's data from the catalog's default content, when every key has some. */
const getDefaultConfigMapData = (
  configMap: McpConfigMapRequirement,
): Record<string, string> | undefined => {
  const keys = configMap.keys ?? [];
  if (keys.length === 0 || !keys.every((key) => key.defaultContent)) {
    return undefined;
  }
  return Object.fromEntries(keys.map((key) => [key.key, key.defaultContent ?? '']));
};

/** ConfigMaps the BFF can create on deploy, because the catalog gives default content for them. */
export const getDefaultConfigMaps = (prerequisites?: McpPrerequisites): McpDeploymentConfigMap[] =>
  (prerequisites?.configMaps ?? []).flatMap((configMap) => {
    const data = getDefaultConfigMapData(configMap);
    return data ? [{ name: configMap.name, data }] : [];
  });

/** Rows for the deploy modal's prerequisites panel, from the catalog entry's prerequisites. */
export const getPrerequisiteRows = (prerequisites?: McpPrerequisites): McpPrerequisiteRow[] => {
  if (!prerequisites) {
    return [];
  }
  const rows: McpPrerequisiteRow[] = [];
  const { serviceAccount } = prerequisites;
  if (serviceAccount) {
    rows.push({
      key: 'service-account',
      kind: 'Service account',
      name: serviceAccount.suggestedName,
      description: serviceAccount.hint,
      required: !!serviceAccount.required,
      resourceType: serviceAccount.suggestedName
        ? McpPrerequisiteResourceType.SERVICE_ACCOUNT
        : undefined,
    });
  }
  prerequisites.secrets?.forEach((secret) =>
    rows.push({
      key: `secret-${secret.name}`,
      kind: 'Secret',
      name: secret.name,
      description: secret.description,
      required: hasRequiredKey(secret.keys),
    }),
  );
  prerequisites.configMaps?.forEach((configMap) =>
    rows.push(
      getDefaultConfigMapData(configMap)
        ? {
            key: `configmap-${configMap.name}`,
            kind: 'ConfigMap',
            name: configMap.name,
            description: CREATED_IF_MISSING_DESCRIPTION,
            required: true,
            createdIfMissing: true,
            resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
          }
        : {
            key: `configmap-${configMap.name}`,
            kind: 'ConfigMap',
            name: configMap.name,
            description: configMap.description,
            required: hasRequiredKey(configMap.keys),
            resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
          },
    ),
  );
  prerequisites.environmentVariables?.forEach((envVar) =>
    rows.push({
      key: `env-${envVar.name}`,
      kind: 'Environment variable',
      name: envVar.name,
      description: envVar.description,
      required: !!envVar.required,
    }),
  );
  prerequisites.customResources?.forEach((resource, index) =>
    rows.push({
      key: `resource-${index}`,
      kind: 'Resource',
      name: resource,
      required: true,
    }),
  );
  return rows;
};

/** The ServiceAccounts and ConfigMaps whose presence in the project can be checked. */
export const getPrerequisiteNames = (prerequisites?: McpPrerequisites): McpPrerequisiteNames => ({
  serviceAccounts: prerequisites?.serviceAccount?.suggestedName
    ? [prerequisites.serviceAccount.suggestedName]
    : [],
  configMaps: (prerequisites?.configMaps ?? []).map((configMap) => configMap.name),
});

/** Whether the row's object exists in the project; undefined when that isn't known. */
export const getPrerequisiteState = (
  row: McpPrerequisiteRow,
  status?: McpDeployPrerequisitesStatus,
): McpPrerequisiteState.FOUND | McpPrerequisiteState.MISSING | undefined => {
  if (!status || !row.name || !row.resourceType) {
    return undefined;
  }
  const states =
    row.resourceType === McpPrerequisiteResourceType.SERVICE_ACCOUNT
      ? status.serviceAccounts
      : status.configMaps;
  const state = states.find((item) => item.name === row.name)?.state;
  return state === McpPrerequisiteState.FOUND || state === McpPrerequisiteState.MISSING
    ? state
    : undefined;
};

/** The row's description, saying what deploying does with a ConfigMap it can create. */
export const getPrerequisiteDescription = (
  row: McpPrerequisiteRow,
  state?: McpPrerequisiteState,
): string | undefined => {
  if (!row.createdIfMissing) {
    return row.description;
  }
  switch (state) {
    case McpPrerequisiteState.FOUND:
      return 'The project already has it, so deploying uses it as is.';
    case McpPrerequisiteState.MISSING:
      return "Created with the catalog's default settings when you deploy.";
    default:
      return row.description;
  }
};
