import { AxiosError } from 'axios';
import { isK8sStatus } from '../errorUtils';

export const getGenericErrorCode = (error: unknown): number | undefined => {
  if (error instanceof AxiosError) {
    return error.response?.status;
  }
  if (!(error instanceof Error)) {
    return undefined;
  }

  // The host and SDK wrap Kubernetes Status differently. Match the payload across remotes.
  let status: unknown;
  if ('statusObject' in error) {
    status = error.statusObject;
  } else if ('status' in error) {
    status = error.status;
  }
  return isK8sStatus(status) && typeof status.code === 'number' ? status.code : undefined;
};
