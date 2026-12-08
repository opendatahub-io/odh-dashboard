import { parseErrorStatus } from '~/app/utilities/utils';

const getStatus = (error?: Error | null): number | undefined => {
  if (!error) {
    return undefined;
  }
  const status = parseErrorStatus(error);
  if (status !== undefined) {
    return status;
  }

  // Some BFF error paths preserve the safe message but not the HTTP status in Error.message.
  const message = error.message.toLowerCase();
  if (message.includes('forbidden') || message.includes('access was denied')) {
    return 403;
  }
  if (message.includes('unauthorized') || message.includes('authorization failed')) {
    return 401;
  }
  if (
    message.includes('temporarily unavailable') ||
    message.includes('timed out') ||
    message.includes('failed to connect')
  ) {
    return 503;
  }
  if (message.includes('not found')) {
    return 404;
  }
  if (message.includes('rejected the request') || message.includes('invalid request')) {
    return 400;
  }
  return undefined;
};

const isInvalidResponse = (error?: Error | null): boolean =>
  error?.message === 'Invalid response format';

/**
 * Maps MaaS failures to actionable UI copy while keeping the BFF contract unchanged.
 * Status codes are extracted from the flattened Error messages produced by handleRestFailures.
 */
export type MaaSModelsErrorDetails = {
  title: string;
  message: string;
};

export const getMaaSModelsErrorDetails = (error?: Error | null): MaaSModelsErrorDetails => {
  switch (getStatus(error)) {
    case 401:
      return {
        title: 'MaaS authorization failed',
        message:
          'MaaS authorization failed. If you’re using a subscription, make sure it’s active and available to you. If you’re using a connection, verify that its API key is valid and not expired, then try again.',
      };
    case 403:
      return {
        title: 'MaaS access denied',
        message:
          'MaaS access was denied. If you’re using a subscription, make sure it’s active and available to you. If you’re using a connection, verify that its API key is valid and not expired, then try again.',
      };
    case 404:
      return {
        title: 'MaaS access unavailable',
        message:
          'The selected MaaS subscription or connection is no longer available. Choose another access option and try again.',
      };
    case 400:
      return {
        title: 'MaaS access configuration rejected',
        message:
          'The selected MaaS access configuration was rejected. Choose another subscription or connection and try again.',
      };
    case 502:
    case 503:
      return {
        title: 'MaaS service unavailable',
        message:
          'The MaaS service is temporarily unavailable. Try again later or choose another access option.',
      };
    default:
      return isInvalidResponse(error)
        ? {
            title: 'Unexpected MaaS response',
            message: 'MaaS returned an unexpected response. Try again later.',
          }
        : {
            title: 'Unable to load MaaS models',
            message: 'MaaS models could not be loaded. Choose another access option or try again.',
          };
  }
};

export const getMaaSModelsErrorMessage = (error?: Error | null): string =>
  getMaaSModelsErrorDetails(error).message;

export const getMaaSSubscriptionsErrorMessage = (error?: Error | null): string => {
  switch (getStatus(error)) {
    case 401:
      return 'Your session may have expired. Refresh the page and try again.';
    case 403:
      return 'You’re not authorized to view MaaS subscriptions. Choose a MaaS connection or contact an administrator.';
    case 502:
    case 503:
      return 'The MaaS service is temporarily unavailable. Try again later or choose a MaaS connection.';
    case 400:
      return 'The MaaS subscription request was rejected. Try again or choose a MaaS connection.';
    case 404:
      return 'MaaS subscriptions are unavailable. Choose a MaaS connection or contact an administrator.';
    default:
      return isInvalidResponse(error)
        ? 'MaaS returned an unexpected subscriptions response. Try again later.'
        : 'MaaS subscriptions could not be loaded. Try again or choose a MaaS connection.';
  }
};

export const getMaaSConnectionsErrorMessage = (error?: Error | null): string => {
  switch (getStatus(error)) {
    case 401:
      return 'Your session may have expired. Refresh the page and try again.';
    case 403:
      return 'You’re not authorized to list MaaS connections in this project. Contact an administrator.';
    case 502:
    case 503:
      return 'MaaS connections are temporarily unavailable. Try again later.';
    case 400:
      return 'The MaaS connection request was rejected. Try again.';
    case 404:
      return 'MaaS connections could not be found for this project. Try again.';
    default:
      return isInvalidResponse(error)
        ? 'MaaS returned an unexpected connections response. Try again later.'
        : 'MaaS connections could not be loaded. Try again.';
  }
};
