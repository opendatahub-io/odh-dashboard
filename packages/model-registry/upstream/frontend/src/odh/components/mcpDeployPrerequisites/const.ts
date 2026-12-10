export enum McpPrerequisiteResourceType {
  SERVICE_ACCOUNT = 'serviceAccount',
  CONFIG_MAP = 'configMap',
  SECRET = 'secret',
}

export enum McpPrerequisiteGroup {
  PROJECT = 'project',
  ENVIRONMENT = 'environment',
}

export enum McpConfigMapCreation {
  FOUND = 'found',
  WILL_BE_CREATED = 'willBeCreated',
  CANNOT_BE_CREATED = 'cannotBeCreated',
  CREATED_IF_MISSING = 'createdIfMissing',
  /** Not known to be missing, and the user may not create ConfigMaps. */
  NOT_ALLOWED = 'notAllowed',
  /** Too little is known about the project to say more than what deploying does. */
  UNDETERMINED = 'undetermined',
}

export const CREATED_IF_MISSING_NOTE =
  "Created with the catalog's default content if the project does not have it yet.";
export const WILL_BE_CREATED_NOTE = "Created with the catalog's default content when you deploy.";
export const ALREADY_IN_PROJECT_NOTE = 'The project already has it, so deploying uses it as is.';
// The BFF's own words for the 403 of a deploy.
export const CANNOT_CREATE_CONFIG_MAPS_NOTE =
  "You don't have permission to create ConfigMaps in this project.";
// The prefilled YAML names the service account only when the catalog requires one.
export const RUNS_AS_SERVICE_ACCOUNT = 'The MCP server runs as this service account.';

export const MCP_PREREQUISITES_NEEDED_IN_PROJECT_INTRO =
  'This MCP server needs the following in the selected project. Set them up before deploying.';
export const MCP_PREREQUISITES_NEEDED_INTRO =
  'This MCP server needs the following. Set them up before deploying.';
export const MCP_PREREQUISITES_CREATED_INTRO =
  'Deploying creates what this MCP server needs if the project does not have it yet. Nothing has to be set up before deploying.';
export const MCP_PREREQUISITES_OPTIONAL_INTRO =
  'This MCP server can use the following. None of them is required to deploy.';

export const MCP_PREREQUISITES_VARIABLES_INTRO =
  'Set the following in the YAML configuration below.';
export const MCP_PREREQUISITES_OPTIONAL_VARIABLES_INTRO =
  'You can set the following in the YAML configuration below.';

export const COMMAND_HELP =
  'Run this in the selected project, with your own values in place of the examples.';
export const CONTENT_HELP = 'Deploying creates the ConfigMap with this content.';

/** Optional variables fill the list up to this many; the rest go behind "Show more". */
export const MCP_PREREQUISITE_ENVIRONMENT_VISIBLE = 4;

export const MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL = 5000;
