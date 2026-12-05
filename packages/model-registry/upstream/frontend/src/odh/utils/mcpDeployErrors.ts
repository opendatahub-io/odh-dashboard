import { handleRestFailures } from 'mod-arch-core';
import type { McpMissingPermission } from '~/odh/types/mcpDeploymentTypes';

export class McpDeployForbiddenError extends Error {
  missingPermission?: McpMissingPermission;

  constructor(message = 'Access forbidden', missingPermission?: McpMissingPermission) {
    super(message);
    this.name = 'McpDeployForbiddenError';
    this.missingPermission = missingPermission;
  }
}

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

// The request helper may resolve with the error body or reject with it.
export const rejectForbidden = <T>(promise: Promise<T>): Promise<T> => {
  const toForbidden = (value: unknown): McpDeployForbiddenError | undefined =>
    isErrorBody(value) && value.error.code === '403'
      ? new McpDeployForbiddenError(
          value.error.message,
          toMissingPermission(value.error.missingPermission),
        )
      : undefined;
  return promise.then(
    (result) => {
      const forbidden = toForbidden(result);
      if (forbidden) {
        throw forbidden;
      }
      return result;
    },
    (error: unknown) => {
      throw toForbidden(error) ?? error;
    },
  );
};

// handleRestFailures keeps only the message of a failure, so the 403 is taken out first.
export const handleRestFailuresKeepingForbidden = <T>(promise: Promise<T>): Promise<T> =>
  rejectForbidden(promise).then(
    (response) => handleRestFailures(Promise.resolve(response)),
    (error: unknown) =>
      error instanceof McpDeployForbiddenError
        ? Promise.reject(error)
        : handleRestFailures(Promise.reject(error)),
  );
