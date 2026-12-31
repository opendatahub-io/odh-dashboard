import type { TokenRateLimit } from '~/app/types/subscriptions';

export type OrganizationServiceTemplateStatus = 'Enabled' | 'Pending' | 'Disabled' | 'Failed';

export type OrganizationServiceTemplateModel = {
  name: string;
  namespace: string;
  displayName?: string;
  kind?: 'LLMInferenceService' | 'ExternalModel';
  unlimited?: boolean;
  tokenRateLimits?: TokenRateLimit[];
};

/** The caller's organization-specific view of a tenant service template. */
export type OrganizationServiceTemplate = {
  id: string;
  displayName: string;
  description?: string;
  models: [OrganizationServiceTemplateModel];
  inferencePriority?: number;
  createdAt: string;
  updatedAt: string;
  status: OrganizationServiceTemplateStatus;
  statusReason?: string;
  groups: string[];
  subscriptionName?: string;
  hasOtherSubscription: boolean;
};
