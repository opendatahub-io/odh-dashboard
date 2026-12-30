import { APIOptions, handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import { API_URL_PREFIX, BFF_API_VERSION } from '~/app/utilities/const';

export type MaaSTenant = {
  name: string;
  default?: boolean;
  gateway: {
    name: string;
    namespace?: string;
    protocol?: string;
    externalUrl?: string;
    port?: number;
  };
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isMaaSTenant = (value: unknown): value is MaaSTenant =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  value.name.trim() !== '' &&
  (value.default === undefined || typeof value.default === 'boolean') &&
  isRecord(value.gateway) &&
  typeof value.gateway.name === 'string';

export const listTenants =
  (hostPath = '') =>
  (opts: APIOptions): Promise<MaaSTenant[]> =>
    handleRestFailures(
      restGET(hostPath, `${API_URL_PREFIX}/api/${BFF_API_VERSION}/tenants`, {}, opts),
    ).then((response) => {
      if (
        isModArchResponse<unknown>(response) &&
        isRecord(response.data) &&
        Array.isArray(response.data.tenants) &&
        response.data.tenants.every(isMaaSTenant)
      ) {
        return response.data.tenants;
      }
      throw new Error('Invalid tenant response format');
    });
