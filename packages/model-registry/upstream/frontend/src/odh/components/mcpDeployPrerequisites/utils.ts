import yaml from 'js-yaml';
import type {
  McpConfigMapKey,
  McpConfigMapRequirement,
  McpPrerequisites,
  McpSecretKey,
} from '~/app/mcpServerCatalogTypes';
import {
  McpAccessState,
  McpPrerequisiteState,
  type McpDeployPrerequisitesStatus,
  type McpDeploymentConfigMap,
  type McpPrerequisiteNames,
} from '~/odh/types/mcpDeploymentTypes';
import type { McpYamlEnvVars } from '~/odh/utils/mcpServerYaml';
import {
  ALREADY_IN_PROJECT_NOTE,
  CANNOT_CREATE_CONFIG_MAPS_NOTE,
  CREATED_IF_MISSING_NOTE,
  MCP_PREREQUISITE_ENVIRONMENT_VISIBLE,
  MCP_PREREQUISITES_CREATED_INTRO,
  MCP_PREREQUISITES_NEEDED_IN_PROJECT_INTRO,
  MCP_PREREQUISITES_NEEDED_INTRO,
  MCP_PREREQUISITES_OPTIONAL_INTRO,
  McpConfigMapCreation,
  McpPrerequisiteGroup,
  McpPrerequisiteResourceType,
  RUNS_AS_SERVICE_ACCOUNT,
  WILL_BE_CREATED_NOTE,
} from '~/odh/components/mcpDeployPrerequisites/const';

export type McpPrerequisiteRow = {
  key: string;
  group: McpPrerequisiteGroup;
  kind: string;
  name?: string;
  /** The catalog's own text, shown as it is. */
  description?: string;
  /** The dashboard's own sentence about the row. */
  note?: string;
  createCommand?: string;
  /** The content deploying gives the object when the project doesn't have it, as YAML. */
  defaultContent?: string;
  required: boolean;
  createdIfMissing?: boolean;
  /** Only for an object whose presence can be checked. */
  resourceType?: McpPrerequisiteResourceType;
};

const hasRequiredKey = (keys?: (McpSecretKey | McpConfigMapKey)[]): boolean =>
  !keys?.length || keys.some((key) => key.required);

const getDefaultConfigMapData = (
  configMap: McpConfigMapRequirement,
): Record<string, string> | undefined => {
  const keys = configMap.keys ?? [];
  if (keys.length === 0 || !keys.every((key) => key.defaultContent)) {
    return undefined;
  }
  return Object.fromEntries(keys.map((key) => [key.key, key.defaultContent ?? '']));
};

export const getDefaultConfigMaps = (prerequisites?: McpPrerequisites): McpDeploymentConfigMap[] =>
  (prerequisites?.configMaps ?? []).flatMap((configMap) => {
    const data = getDefaultConfigMapData(configMap);
    return data ? [{ name: configMap.name, data }] : [];
  });

/** The default ConfigMaps the project was not found to have. */
export const getConfigMapsToCreate = (
  defaultConfigMaps: McpDeploymentConfigMap[],
  status?: McpDeployPrerequisitesStatus,
): McpDeploymentConfigMap[] =>
  defaultConfigMaps.filter(
    (configMap) =>
      !status?.configMaps.some(
        (item) => item.name === configMap.name && item.state === McpPrerequisiteState.FOUND,
      ),
  );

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
      description: serviceAccount.hint || undefined,
      note: serviceAccount.required ? RUNS_AS_SERVICE_ACCOUNT : undefined,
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
      createCommand: secret.description || undefined,
      required: hasRequiredKey(secret.keys),
      resourceType: McpPrerequisiteResourceType.SECRET,
    }),
  );
  prerequisites.configMaps?.forEach((configMap) => {
    const defaultData = getDefaultConfigMapData(configMap);
    const row = {
      key: `configmap-${configMap.name}`,
      group: McpPrerequisiteGroup.PROJECT,
      kind: 'ConfigMap',
      name: configMap.name,
      description: configMap.description,
      resourceType: McpPrerequisiteResourceType.CONFIG_MAP,
    };
    rows.push(
      defaultData
        ? {
            ...row,
            defaultContent: yaml.dump(defaultData, { lineWidth: -1 }),
            required: true,
            createdIfMissing: true,
          }
        : { ...row, required: hasRequiredKey(configMap.keys) },
    );
  });
  prerequisites.customResources?.forEach((resource, index) =>
    rows.push({
      key: `resource-${index}`,
      group: McpPrerequisiteGroup.PROJECT,
      kind: 'Resource',
      description: resource,
      required: true,
    }),
  );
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

/** A row deploying creates is nothing for the user to set up, whatever it is marked. */
export const getPrerequisitesIntro = (rows: McpPrerequisiteRow[]): string => {
  const toSetUp = rows.filter((row) => row.required && !row.createdIfMissing);
  if (toSetUp.some((row) => row.group === McpPrerequisiteGroup.PROJECT)) {
    return MCP_PREREQUISITES_NEEDED_IN_PROJECT_INTRO;
  }
  if (toSetUp.length > 0) {
    return MCP_PREREQUISITES_NEEDED_INTRO;
  }
  return rows.some((row) => row.createdIfMissing)
    ? MCP_PREREQUISITES_CREATED_INTRO
    : MCP_PREREQUISITES_OPTIONAL_INTRO;
};

/** Every required variable is listed; `rows` has them first. */
export const getVisibleEnvironmentRowCount = (rows: McpPrerequisiteRow[]): number =>
  Math.min(
    rows.length,
    Math.max(rows.filter((row) => row.required).length, MCP_PREREQUISITE_ENVIRONMENT_VISIBLE),
  );

const namedOnce = (objects: { name: string }[] = []): string[] =>
  Array.from(new Set(objects.map((object) => object.name)));

/** A name the catalog lists twice is asked about once: the BFF limits the names of one kind. */
export const getPrerequisiteNames = (prerequisites?: McpPrerequisites): McpPrerequisiteNames => ({
  serviceAccounts: prerequisites?.serviceAccount?.suggestedName
    ? [prerequisites.serviceAccount.suggestedName]
    : [],
  configMaps: namedOnce(prerequisites?.configMaps),
  secrets: namedOnce(prerequisites?.secrets),
});

/** Undefined when it isn't known whether the row's object exists in the project. */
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

/** Undefined for a row deploying does not create; `isProjectSelected` tells no answer from no project. */
export const getConfigMapCreation = (
  row: McpPrerequisiteRow,
  status?: McpDeployPrerequisitesStatus,
  isProjectSelected?: boolean,
): McpConfigMapCreation | undefined => {
  if (!row.createdIfMissing) {
    return undefined;
  }
  if (!status && !isProjectSelected) {
    return McpConfigMapCreation.CREATED_IF_MISSING;
  }
  const state = getPrerequisiteState(row, status);
  if (state === McpPrerequisiteState.FOUND) {
    return McpConfigMapCreation.FOUND;
  }
  const isMissing = state === McpPrerequisiteState.MISSING;
  switch (status?.configMapCreateAccess) {
    case McpAccessState.ALLOWED:
      return isMissing
        ? McpConfigMapCreation.WILL_BE_CREATED
        : McpConfigMapCreation.CREATED_IF_MISSING;
    case McpAccessState.DENIED:
      return isMissing ? McpConfigMapCreation.CANNOT_BE_CREATED : McpConfigMapCreation.NOT_ALLOWED;
    default:
      return McpConfigMapCreation.UNDETERMINED;
  }
};

export const getPrerequisiteStatusSummary = (
  rows: McpPrerequisiteRow[],
  status?: McpDeployPrerequisitesStatus,
): string => {
  const answers = rows
    .filter((row) => row.resourceType && row.name)
    .map((row) => ({
      row,
      state: getPrerequisiteState(row, status),
      creation: getConfigMapCreation(row, status),
    }));
  const count = (matches: (answer: (typeof answers)[number]) => boolean) =>
    answers.filter(matches).length;
  // A ConfigMap that deploying creates is not missing: its row says what deploying does.
  const created = count(({ creation }) => creation === McpConfigMapCreation.WILL_BE_CREATED);
  const notCreated = count(({ creation }) => creation === McpConfigMapCreation.CANNOT_BE_CREATED);
  const found = count(({ state }) => state === McpPrerequisiteState.FOUND);
  const missing = count(
    ({ row, state }) => !row.createdIfMissing && state === McpPrerequisiteState.MISSING,
  );
  const others = answers.length - created - notCreated;
  const unknown = others - found - missing;
  if (found + missing + created + notCreated === 0) {
    return '';
  }
  const sentences = [
    ...(others > 0
      ? [
          `${found} of ${others} found, ${missing} missing${unknown > 0 ? `, ${unknown} unknown` : ''}.`,
        ]
      : []),
    ...(created > 0 ? [`${created} will be created when you deploy.`] : []),
    ...(notCreated > 0 ? [`${notCreated} cannot be created.`] : []),
  ];
  return `Prerequisites in the selected project: ${sentences.join(' ')}`;
};

/** Undefined when the YAML can't be read, or when `config.envFrom` may supply an unlisted variable. */
export const getEnvironmentVariableState = (
  row: McpPrerequisiteRow,
  yamlEnvVars?: McpYamlEnvVars,
): McpPrerequisiteState.FOUND | McpPrerequisiteState.MISSING | undefined => {
  if (!yamlEnvVars || !row.name) {
    return undefined;
  }
  if (yamlEnvVars.set.includes(row.name)) {
    return McpPrerequisiteState.FOUND;
  }
  const isListed =
    yamlEnvVars.placeholders.includes(row.name) || yamlEnvVars.empty.includes(row.name);
  return yamlEnvVars.hasEnvFrom && !isListed ? undefined : McpPrerequisiteState.MISSING;
};

export const getPrerequisiteNote = (
  row: McpPrerequisiteRow,
  creation?: McpConfigMapCreation,
): string | undefined => {
  switch (creation) {
    case undefined:
      return row.note;
    case McpConfigMapCreation.FOUND:
      return ALREADY_IN_PROJECT_NOTE;
    case McpConfigMapCreation.WILL_BE_CREATED:
      return WILL_BE_CREATED_NOTE;
    case McpConfigMapCreation.CANNOT_BE_CREATED:
    case McpConfigMapCreation.NOT_ALLOWED:
      return CANNOT_CREATE_CONFIG_MAPS_NOTE;
    default:
      return CREATED_IF_MISSING_NOTE;
  }
};
