import yaml from 'js-yaml';
import type { MCPServerCR } from '~/odh/types/mcpDeploymentTypes';

/**
 * Extracts the editable portion of the MCPServer CR spec (config + runtime)
 * and serializes it to a YAML string for display in the deploy modal editor.
 *
 * Uses js-yaml for robust serialization that handles edge cases
 * (multiline strings, special YAML scalars like yes/no/on/off, etc.).
 */
export const mcpServerCRToYaml = (cr: MCPServerCR): string => {
  const editableSpec: Record<string, unknown> = {};

  if (cr.spec.runtime) {
    editableSpec.runtime = cr.spec.runtime;
  }
  editableSpec.config = cr.spec.config;

  return yaml.dump(editableSpec, { lineWidth: -1, noRefs: true });
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export type McpYamlEnvVars = {
  /** Variables with a value or a reference of their own. */
  set: string[];
  /** Variables still holding the `<NAME>` the catalog prefill writes when it has no value. */
  placeholders: string[];
};

/** What `config.env` says about each variable; undefined when the YAML cannot be read. */
export const getYamlEnvVars = (yamlContent: string): McpYamlEnvVars | undefined => {
  let parsed: unknown;
  try {
    parsed = yaml.load(yamlContent);
  } catch {
    return undefined;
  }
  const env = isRecord(parsed) && isRecord(parsed.config) ? parsed.config.env : undefined;
  const set: string[] = [];
  const placeholders: string[] = [];
  (Array.isArray(env) ? env : []).forEach((entry: unknown) => {
    if (!isRecord(entry) || typeof entry.name !== 'string') {
      return;
    }
    const { name, value } = entry;
    if (value === `<${name}>`) {
      placeholders.push(name);
    } else if (
      isRecord(entry.valueFrom) ||
      (value !== undefined && value !== null && value !== '')
    ) {
      set.push(name);
    }
  });
  return { set, placeholders };
};
