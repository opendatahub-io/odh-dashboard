import {
  commonFetch,
  getK8sResourceURL,
  K8sStatusError as SdkK8sStatusError,
} from '@openshift/dynamic-plugin-sdk-utils';
import { PodModel } from './models';

type PodLogSnapshotRequest = {
  namespace: string;
  podName: string;
  containerName: string;
  previous: boolean;
  signal?: AbortSignal;
};

export class PodLogHttpError extends Error {
  constructor(public readonly status: number, public readonly kubernetesMessage?: string) {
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
    // Use the log API's own error type: a relative import of the Dashboard status
    // constructor can produce a different instance identity in a federated remote.
    if (error instanceof SdkK8sStatusError) {
      throw new PodLogHttpError(error.status.code, error.status.message);
    }
    throw error;
  });
  if (!response.ok) {
    throw new PodLogHttpError(response.status);
  }
  return response.text();
};
