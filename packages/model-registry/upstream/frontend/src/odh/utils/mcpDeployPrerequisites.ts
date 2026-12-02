import type {
  McpConfigMapKey,
  McpConfigMapRequirement,
  McpPrerequisites,
  McpRuntimeMetadata,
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
  SECRET = 'secret',
}

/** Where the user sets a prerequisite up. */
export enum McpPrerequisiteGroup {
  /** An object that has to exist in the project. */
  PROJECT = 'project',
  /** An environment variable, set in the YAML configuration. */
  ENVIRONMENT = 'environment',
}

/** How many environment variables are listed before the rest go behind "Show more". */
export const MCP_PREREQUISITE_ENVIRONMENT_VISIBLE = 4;

export type McpPrerequisiteRow = {
  key: string;
  group: McpPrerequisiteGroup;
  kind: string;
  name?: string;
  description?: string;
  /** The description is the catalog's command for creating the object, offered ready to copy. */
  isDescriptionCopyable?: boolean;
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

/**
 * The catalog entry's prerequisites, with every environment variable the entry describes.
 * Its three variable lists are written by hand and can disagree, so the ones only the other
 * two lists have are added, by the rules the BFF's mergeEnvVars writes the YAML with.
 */
export const getDeployPrerequisites = (
  runtimeMetadata?: McpRuntimeMetadata,
): McpPrerequisites | undefined => {
  const prerequisites = runtimeMetadata?.prerequisites;
  const listed = prerequisites?.environmentVariables ?? [];
  const required = runtimeMetadata?.requiredEnvironmentVariables ?? [];
  const described = [...required, ...(runtimeMetadata?.optionalEnvironmentVariables ?? [])];
  // A variable's own flag wins over the list it is in.
  const isRequired = (name: string): boolean =>
    described.find((envVar) => envVar.name === name && typeof envVar.required === 'boolean')
      ?.required ?? required.some((envVar) => envVar.name === name);
  const added = described.filter(
    (envVar, index) =>
      !listed.some((other) => other.name === envVar.name) &&
      described.findIndex((other) => other.name === envVar.name) === index,
  );
  if (added.length === 0) {
    return prerequisites;
  }
  return {
    ...prerequisites,
    environmentVariables: [
      ...listed,
      ...added.map((envVar) => ({ ...envVar, required: isRequired(envVar.name) })),
    ],
  };
};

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
      group: McpPrerequisiteGroup.PROJECT,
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
      group: McpPrerequisiteGroup.PROJECT,
      kind: 'Secret',
      name: secret.name,
      description: secret.description,
      isDescriptionCopyable: true,
      required: hasRequiredKey(secret.keys),
      resourceType: McpPrerequisiteResourceType.SECRET,
    }),
  );
  prerequisites.configMaps?.forEach((configMap) =>
    rows.push(
      getDefaultConfigMapData(configMap)
        ? {
            key: `configmap-${configMap.name}`,
            group: McpPrerequisiteGroup.PROJECT,
            kind: 'ConfigMap',
            name: configMap.name,
            description: CREATED_IF_MISSING_DESCRIPTION,
            required: true,
            createdIfMissing: true,
            resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
          }
        : {
            key: `configmap-${configMap.name}`,
            group: McpPrerequisiteGroup.PROJECT,
            kind: 'ConfigMap',
            name: configMap.name,
            description: configMap.description,
            required: hasRequiredKey(configMap.keys),
            resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
          },
    ),
  );
  prerequisites.customResources?.forEach((resource, index) =>
    rows.push({
      key: `resource-${index}`,
      group: McpPrerequisiteGroup.PROJECT,
      kind: 'Resource',
      name: resource,
      required: true,
    }),
  );
  // The required variables come first; within each half the catalog's order is kept.
  const environmentVariables = prerequisites.environmentVariables ?? [];
  [
    ...environmentVariables.filter((envVar) => envVar.required),
    ...environmentVariables.filter((envVar) => !envVar.required),
  ].forEach((envVar) =>
    rows.push({
      key: `env-${envVar.name}`,
      group: McpPrerequisiteGroup.ENVIRONMENT,
      kind: 'Environment variable',
      name: envVar.name,
      description: envVar.description,
      required: !!envVar.required,
    }),
  );
  return rows;
};

export type McpPrerequisiteKindGroup = {
  kind: string;
  rows: McpPrerequisiteRow[];
};

/** Rows gathered by kind, so the panel says each kind once for all of its rows. */
export const groupPrerequisiteRowsByKind = (
  rows: McpPrerequisiteRow[],
): McpPrerequisiteKindGroup[] =>
  rows.reduce<McpPrerequisiteKindGroup[]>((groups, row) => {
    const existing = groups.find((group) => group.kind === row.kind);
    return existing
      ? groups.map((group) =>
          group === existing ? { kind: group.kind, rows: [...group.rows, row] } : group,
        )
      : [...groups, { kind: row.kind, rows: [row] }];
  }, []);

/** The ServiceAccounts, ConfigMaps and Secrets whose presence in the project can be checked. */
export const getPrerequisiteNames = (prerequisites?: McpPrerequisites): McpPrerequisiteNames => ({
  serviceAccounts: prerequisites?.serviceAccount?.suggestedName
    ? [prerequisites.serviceAccount.suggestedName]
    : [],
  configMaps: (prerequisites?.configMaps ?? []).map((configMap) => configMap.name),
  secrets: (prerequisites?.secrets ?? []).map((secret) => secret.name),
});

/** Whether the row's object exists in the project; undefined when that isn't known. */
export const getPrerequisiteState = (
  row: McpPrerequisiteRow,
  status?: McpDeployPrerequisitesStatus,
): McpPrerequisiteState.FOUND | McpPrerequisiteState.MISSING | undefined => {
  if (!status || !row.name || !row.resourceType) {
    return undefined;
  }
  const states = {
    [McpPrerequisiteResourceType.SERVICE_ACCOUNT]: status.serviceAccounts,
    [McpPrerequisiteResourceType.CONFIG_MAP]: status.configMaps,
    [McpPrerequisiteResourceType.SECRET]: status.secrets,
  }[row.resourceType];
  const state = states.find((item) => item.name === row.name)?.state;
  return state === McpPrerequisiteState.FOUND || state === McpPrerequisiteState.MISSING
    ? state
    : undefined;
};

/** Whether the YAML sets the row's variable; undefined when the YAML cannot be read. */
export const getEnvironmentVariableState = (
  row: McpPrerequisiteRow,
  setEnvVars?: string[],
): McpPrerequisiteState.FOUND | McpPrerequisiteState.MISSING | undefined => {
  if (!setEnvVars || !row.name) {
    return undefined;
  }
  return setEnvVars.includes(row.name) ? McpPrerequisiteState.FOUND : McpPrerequisiteState.MISSING;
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
