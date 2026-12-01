import { AxiosError } from 'axios';
import { K8sStatusError as SdkK8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { K8sStatusError } from '../errorUtils';

export const getGenericErrorCode = (error: unknown): number | undefined => {
  if (error instanceof K8sStatusError) {
    return error.statusObject.code;
  }
  if (error instanceof AxiosError) {
    return error.response?.status;
  }
  return undefined;
};

const uncodedNotFoundMessages = new Set([
  'kubernetes request failed (http 404)',
  'request failed with status code 404',
  'the server could not find the requested resource (404)',
  'http 404',
  '404 not found',
  'not found',
]);

export const isK8sNotFoundError = (error: unknown): boolean => {
  const code = error instanceof SdkK8sStatusError ? error.status.code : getGenericErrorCode(error);
  if (code !== undefined) {
    return code === 404;
  }
  return error instanceof Error && uncodedNotFoundMessages.has(error.message.toLowerCase());
};
