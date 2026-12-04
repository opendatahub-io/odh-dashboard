import { AxiosError } from 'axios';
import { isK8sStatusError } from '../errorUtils';

export const getGenericErrorCode = (error: unknown): number | undefined => {
  if (isK8sStatusError(error)) {
    return error.statusObject.code;
  }
  if (error instanceof AxiosError) {
    return error.response?.status;
  }
  return undefined;
};
