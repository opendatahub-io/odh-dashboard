import { isRecord } from '../utils/typeGuards';

export type BootstrapStatus = {
  namespace: string;
  userName: string | undefined;
};

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const API_STATUS_PATH = '/api/status';

/** Only the namespace is required: a missing user name is not a bootstrap failure. */
export const fetchBootstrapStatus = async (signal?: AbortSignal): Promise<BootstrapStatus> => {
  const response = await fetch(API_STATUS_PATH, { signal });
  if (!response.ok) {
    throw new Error(`Unable to load the server status (HTTP ${response.status}).`);
  }
  // Rethrow aborts: a timeout during the body read must surface as the timeout
  // error, not a misleading missing-namespace error.
  const body: unknown = await response.json().catch((e: unknown) => {
    if (signal?.aborted) {
      throw e;
    }
    return undefined;
  });
  const kube = isRecord(body) && isRecord(body.kube) ? body.kube : undefined;
  const namespace = readString(kube?.namespace);
  if (namespace === undefined) {
    throw new Error('The server status did not include the application namespace.');
  }
  const userName =
    readString(kube?.userName) ??
    (isRecord(kube?.currentUser) ? readString(kube.currentUser.name) : undefined);
  return { namespace, userName };
};
