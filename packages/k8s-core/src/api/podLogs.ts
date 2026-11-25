import {
  commonFetch,
  getK8sResourceURL,
  K8sStatusError as SdkK8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { PodModel } from './models';
import { K8sStatusError } from '../errorUtils';

type PodLogSnapshotRequest = {
  namespace: string;
  podName: string;
  containerName: string;
  previous: boolean;
  signal?: AbortSignal;
};

export class PodLogHttpError extends Error {
  constructor(public readonly status: number) {
    super(`Pod log request failed (HTTP ${status})`);
    this.name = 'PodLogHttpError';
  }
}

export const fetchPodLogSnapshot = async ({
  namespace,
  podName,
  containerName,
  previous,
  signal,
}: PodLogSnapshotRequest): Promise<string> => {
  const params = new URLSearchParams({
    container: containerName,
    tailLines: '500',
    limitBytes: '262144',
  });
  if (previous) {
    params.set('previous', 'true');
  }
  const response = await commonFetch(
    getK8sResourceURL(PodModel, undefined, {
      name: podName,
      ns: namespace,
      path: `log?${params.toString()}`,
    }),
    { headers: { Accept: 'text/plain, application/json' }, signal },
    undefined,
    true,
  ).catch((error: unknown) => {
    // Host fetch implementations may throw either the SDK or Dashboard status error.
    if (error instanceof SdkK8sStatusError) {
      throw new K8sStatusError(error.status);
    }
    throw error;
  });
  if (!response.ok) {
    throw new PodLogHttpError(response.status);
  }
  return response.text();
};
