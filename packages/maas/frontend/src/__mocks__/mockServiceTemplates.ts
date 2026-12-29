import type { ServiceTemplate } from '~/app/types/service-templates';

export const mockServiceTemplate = (overrides: Partial<ServiceTemplate> = {}): ServiceTemplate => ({
  id: 'premium-granite-3-8b',
  displayName: 'Granite Premium',
  description: 'High token limit and high priority for production workloads.',
  models: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      displayName: 'Granite 3 8B Instruct',
      kind: 'LLMInferenceService',
      unlimited: false,
      tokenRateLimits: [{ limit: 1000000, window: '1h' }],
    },
  ],
  inferencePriority: 10,
  resourceVersion: '1',
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  enabledOrganizationCount: 3,
  ...overrides,
});
