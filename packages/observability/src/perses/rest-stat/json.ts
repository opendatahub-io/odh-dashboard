import type { VariableStateMap } from '@perses-dev/plugin-system';
import { replaceVariables } from '@perses-dev/plugin-system';

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

const interpolateJson = (value: JsonValue, variableState: VariableStateMap): JsonValue => {
  if (typeof value === 'string') {
    return replaceVariables(value, variableState);
  }
  if (Array.isArray(value)) {
    return value.map((entry) => interpolateJson(entry, variableState));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [
        replaceVariables(key, variableState),
        interpolateJson(entry, variableState),
      ]),
    );
  }
  return value;
};

/**
 * Interpolates dashboard variables into a JSON template without allowing values
 * to change the JSON structure. The template must be valid JSON; placeholders
 * are replaced inside string values and object keys, then the result is
 * serialized with JSON.stringify.
 */
export const interpolateJsonBody = (body: string, variableState: VariableStateMap): string => {
  let parsed: JsonValue;
  try {
    parsed = JSON.parse(body);
  } catch {
    throw new Error('RestStatQuery body must be valid JSON with variables inside string values.');
  }
  return JSON.stringify(interpolateJson(parsed, variableState));
};
