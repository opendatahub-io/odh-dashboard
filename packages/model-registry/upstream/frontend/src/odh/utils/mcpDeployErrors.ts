/** The BFF refused a deploy check because the user may not create MCP servers in the project. */
export class McpDeployForbiddenError extends Error {
  constructor(message = 'Access forbidden') {
    super(message);
    this.name = 'McpDeployForbiddenError';
  }
}

type ErrorBody = { error: { code?: string; message?: string } };

const isErrorBody = (value: unknown): value is ErrorBody =>
  typeof value === 'object' &&
  value !== null &&
  'error' in value &&
  typeof value.error === 'object' &&
  value.error !== null;

/**
 * Turns the BFF's 403 into a McpDeployForbiddenError, whether the request helper resolves
 * with the error body or rejects with it. Everything else passes through unchanged.
 */
export const rejectForbidden = <T>(promise: Promise<T>): Promise<T> => {
  const toForbidden = (value: unknown): McpDeployForbiddenError | undefined =>
    isErrorBody(value) && value.error.code === '403'
      ? new McpDeployForbiddenError(value.error.message)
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
