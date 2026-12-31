type OrganizationServiceTemplateFixture = {
  id: string;
  displayName: string;
  description?: string;
  models: Array<{
    name: string;
    namespace: string;
    displayName?: string;
    tokenRateLimits?: Array<{ limit: number; window: string }>;
  }>;
  createdAt: string;
  updatedAt: string;
  status: 'Enabled' | 'Pending' | 'Disabled' | 'Failed';
  statusReason?: string;
  groups: string[];
  subscriptionName?: string;
  hasOtherSubscription: boolean;
};

export const mockOrganizationServiceTemplate = (
  overrides: Partial<OrganizationServiceTemplateFixture> = {},
): OrganizationServiceTemplateFixture => ({
  id: 'premium-team',
  displayName: 'Premium Team Subscription',
  description: 'Premium access for the organization',
  models: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      displayName: 'Granite 3 8B Instruct',
      tokenRateLimits: [{ limit: 100000, window: '24h' }],
    },
  ],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  status: 'Enabled',
  groups: ['premium-users'],
  subscriptionName: 'premium-team-sub',
  hasOtherSubscription: false,
  ...overrides,
});
