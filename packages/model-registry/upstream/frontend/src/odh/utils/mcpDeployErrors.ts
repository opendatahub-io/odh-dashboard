import { handleRestFailures } from 'mod-arch-core';
import type { McpDeployForbidden, McpMissingPermission } from '~/odh/types/mcpDeploymentTypes';

export const isMcpDeployForbidden = (value: unknown): value is McpDeployForbidden =>
  typeof value === 'object' && value !== null && 'forbidden' in value && value.forbidden === true;

type ErrorBody = { error: { code?: string; message?: string; missingPermission?: unknown } };

const isErrorBody = (value: unknown): value is ErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof value.error === 'object' &&
  value.error !== null;

const toMissingPermission = (value: unknown): McpMissingPermission | undefined =>
  typeof value === 'object' &&
  value !== null &&
  'verb' in value &&
  typeof value.verb === 'string' &&
  'resource' in value &&
  typeof value.resource === 'string'
    ? { verb: value.verb, resource: value.resource }
    : undefined;

// handleRestFailures keeps only the message of a failure, so the 403 is taken out first.
export const handleRestFailuresKeepingForbidden = <T>(
  promise: Promise<T>,
): Promise<T | McpDeployForbidden> =>
  promise.then<T | McpDeployForbidden>(
    (response) =>
      isErrorBody(response) && response.error.code === '403'
        ? {
            forbidden: true,
            message: response.error.message,
            missingPermission: toMissingPermission(response.error.missingPermission),
          }
        : handleRestFailures(Promise.resolve(response)),
    (error: unknown) => handleRestFailures(Promise.reject(error)),
  );
