import type { TokenRateLimit } from './subscriptions';

export type ServiceTemplateModel = {
  name: string;
  namespace: string;
  displayName?: string;
  kind?: string;
  unlimited?: boolean;
  /** Left out when the model is unlimited. */
  tokenRateLimits?: TokenRateLimit[];
};

export type ServiceTemplate = {
  id: string;
  displayName: string;
  description?: string;
  /** Always exactly one model. */
  models: [ServiceTemplateModel];
  inferencePriority?: number;
  resourceVersion: string;
  createdAt: string;
  updatedAt: string;
  enabledOrganizationCount: number;
};
