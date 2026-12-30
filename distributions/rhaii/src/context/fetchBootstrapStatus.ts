import { isRecord } from '../utils/typeGuards';

type TelemetryFields = {
  userID: string | undefined;
  clusterID: string | undefined;
  isAdmin: boolean;
};

export type BootstrapStatus = TelemetryFields & {
  namespace: string;
  userName: string | undefined;
};

const readString = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

const API_STATUS_PATH = '/api/status';
const TELEMETRY_USER_ID_PATTERN = /^[a-f0-9]{64}$/;

const readTelemetryField = <T>(
  kube: Record<string, unknown> | undefined,
  field: keyof TelemetryFields,
  parse: (value: unknown) => T | undefined,
): T | undefined => {
  const value = parse(kube?.[field]);
  if (value === undefined) {
    console.debug(`Missing or invalid kube.${field} in ${API_STATUS_PATH}`);
  }
  return value;
};

const readTelemetryFields = (kube: Record<string, unknown> | undefined): TelemetryFields => {
  const userID = readTelemetryField(kube, 'userID', (value) =>
    typeof value === 'string' && TELEMETRY_USER_ID_PATTERN.test(value) ? value : undefined,
  );
  const clusterID = readTelemetryField(
    kube,
    'clusterID',
    (value) => readString(value)?.trim() || undefined,
  );
  const isAdmin =
    readTelemetryField(kube, 'isAdmin', (value) =>
      typeof value === 'boolean' ? value : undefined,
    ) ?? false;
  return { userID, clusterID, isAdmin };
};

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
  return { namespace, userName, ...readTelemetryFields(kube) };
};
