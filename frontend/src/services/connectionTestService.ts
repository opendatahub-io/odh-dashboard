import axios from '@odh-dashboard/ui-core/utilities/axios';
import { ConnectionTestRequest, ConnectionTestResult } from '#~/concepts/connectionTypes/types';

type ConnectionTestEnvelope = {
  data: ConnectionTestResult;
};

// Stays above the BFF worst case (5s queue + 10s probe) so the response can
// arrive, and below the 30s OpenShift route timeout.
const CONNECTION_TEST_TIMEOUT_MS = 20_000;

const connectionTestErrorMessage = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return 'Connection test failed';
  }
  const candidate = error as {
    message?: unknown;
    response?: { data?: { message?: unknown; error?: { message?: unknown } | string } };
  };
  const data = candidate.response?.data;
  if (
    data &&
    typeof data.error === 'object' &&
    data.error !== null &&
    typeof data.error.message === 'string' &&
    data.error.message
  ) {
    return data.error.message;
  }
  if (data && typeof data.message === 'string' && data.message) {
    return data.message;
  }
  if (data && typeof data.error === 'string' && data.error) {
    return data.error;
  }
  if (typeof candidate.message === 'string' && candidate.message) {
    return candidate.message;
  }
  return 'Connection test failed';
};

export const testConnection = (
  request: ConnectionTestRequest,
  signal?: AbortSignal,
): Promise<ConnectionTestResult> => {
  const url = '/core-bff/api/v1/connections/test';
  return axios
    .post<ConnectionTestEnvelope>(url, request, { signal, timeout: CONNECTION_TEST_TIMEOUT_MS })
    .then((response) => response.data.data)
    .catch((e: unknown) => {
      throw new Error(connectionTestErrorMessage(e));
    });
};
