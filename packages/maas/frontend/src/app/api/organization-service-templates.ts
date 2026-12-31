import { handleRestFailures, isModArchResponse, restGET, type APIOptions } from 'mod-arch-core';
import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';
import { API_URL_PREFIX, BFF_API_VERSION } from '~/app/utilities/const';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

const isRateLimit = (value: unknown): boolean =>
  isRecord(value) && typeof value.limit === 'number' && typeof value.window === 'string';

const isTemplate = (value: unknown): value is OrganizationServiceTemplate => {
  if (!isRecord(value)) {
    return false;
  }
  const model = Array.isArray(value.models) && value.models.length === 1 && value.models[0];
  return (
    typeof value.id === 'string' &&
    typeof value.displayName === 'string' &&
    (value.description === undefined || typeof value.description === 'string') &&
    isRecord(model) &&
    typeof model.name === 'string' &&
    typeof model.namespace === 'string' &&
    (model.displayName === undefined || typeof model.displayName === 'string') &&
    (model.kind === undefined ||
      (typeof model.kind === 'string' &&
        ['LLMInferenceService', 'ExternalModel'].includes(model.kind))) &&
    (model.unlimited === undefined || typeof model.unlimited === 'boolean') &&
    (model.tokenRateLimits === undefined ||
      (Array.isArray(model.tokenRateLimits) && model.tokenRateLimits.every(isRateLimit))) &&
    (value.inferencePriority === undefined || typeof value.inferencePriority === 'number') &&
    typeof value.createdAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    typeof value.status === 'string' &&
    ['Enabled', 'Pending', 'Disabled', 'Failed'].includes(value.status) &&
    (value.statusReason === undefined || typeof value.statusReason === 'string') &&
    Array.isArray(value.groups) &&
    value.groups.every((group: unknown) => typeof group === 'string') &&
    (value.subscriptionName === undefined || typeof value.subscriptionName === 'string') &&
    typeof value.hasOtherSubscription === 'boolean'
  );
};

/** GET /api/v1/organization-service-templates, scoped to the caller by the BFF. */
export const listOrganizationServiceTemplates =
  (hostPath = '') =>
  (opts: APIOptions): Promise<OrganizationServiceTemplate[]> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${API_URL_PREFIX}/api/${BFF_API_VERSION}/organization-service-templates`,
        {},
        opts,
      ),
    ).then((response) => {
      if (
        isModArchResponse<unknown>(response) &&
        Array.isArray(response.data) &&
        response.data.every(isTemplate)
      ) {
        return response.data;
      }
      throw new Error('Invalid organization service templates response');
    });
