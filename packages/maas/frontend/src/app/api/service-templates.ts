import { APIOptions, handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import { API_URL_PREFIX, BFF_API_VERSION } from '~/app/utilities/const';
import type { ServiceTemplate, ServiceTemplateModel } from '~/app/types/service-templates';
import { isTokenRateLimit } from './subscriptions';

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object';

const isOptionalString = (v: unknown): v is string | undefined =>
  v === undefined || typeof v === 'string';

const isServiceTemplateModel = (v: unknown): v is ServiceTemplateModel =>
  isRecord(v) &&
  typeof v.name === 'string' &&
  typeof v.namespace === 'string' &&
  isOptionalString(v.displayName) &&
  isOptionalString(v.kind) &&
  (v.unlimited === undefined || typeof v.unlimited === 'boolean') &&
  (v.tokenRateLimits === undefined ||
    (Array.isArray(v.tokenRateLimits) && v.tokenRateLimits.every(isTokenRateLimit)));

const isServiceTemplate = (v: unknown): v is ServiceTemplate =>
  isRecord(v) &&
  typeof v.id === 'string' &&
  typeof v.displayName === 'string' &&
  isOptionalString(v.description) &&
  Array.isArray(v.models) &&
  v.models.length === 1 &&
  v.models.every(isServiceTemplateModel) &&
  (v.inferencePriority === undefined || typeof v.inferencePriority === 'number') &&
  typeof v.resourceVersion === 'string' &&
  typeof v.createdAt === 'string' &&
  typeof v.updatedAt === 'string' &&
  typeof v.enabledOrganizationCount === 'number';

/** GET /api/v1/service-templates - List the service templates of the tenant */
export const listServiceTemplates =
  (hostPath = '') =>
  (opts: APIOptions): Promise<ServiceTemplate[]> =>
    handleRestFailures(
      restGET(hostPath, `${API_URL_PREFIX}/api/${BFF_API_VERSION}/service-templates`, {}, opts),
    ).then((response) => {
      if (
        isModArchResponse<unknown>(response) &&
        Array.isArray(response.data) &&
        response.data.every(isServiceTemplate)
      ) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });
