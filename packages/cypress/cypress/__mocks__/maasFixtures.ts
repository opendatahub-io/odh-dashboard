import type {
  APIKey,
  CreateAPIKeyResponse,
  CreateAPIKeyRequest,
} from '@odh-dashboard/maas/types/api-key';
import type { PolicyInfoResponse } from '@odh-dashboard/maas/types/auth-policies';
import type {
  ExternalModel,
  ExternalProvider,
  SecretSummary,
} from '@odh-dashboard/maas/types/external-models';
import type { ServiceTemplate } from '@odh-dashboard/maas/types/service-templates';
import type {
  MaaSSubscription,
  ModelOverviewItem,
  SubscriptionInfoResponse,
  UserSubscription,
  MaaSModelRefSummary,
  CreateSubscriptionResponse,
  MaaSAuthPolicy,
} from '@odh-dashboard/maas/types/subscriptions';

/** Shared shape for governance fixture data (formerly SubscriptionPolicyFormDataResponse). */
export type MaasGovernanceFormData = {
  groups: string[];
  modelRefs: MaaSModelRefSummary[];
  subscriptions: MaaSSubscription[];
  policies: MaaSAuthPolicy[];
};

export const mockAPIKeys = (): APIKey[] => [
  {
    id: 'key-prod-backend-001',
    name: 'production-backend',
    description: 'Production API key for backend service',
    creationDate: '2026-01-07T11:54:34.521671447-05:00',
    expirationDate: '2026-02-06T11:54:34.521671447-05:00',
    status: 'active',
    username: 'alice',
    lastUsedAt: '2026-03-10T14:30:00Z',
    subscription: 'premium-team-sub',
  },
  {
    id: 'key-dev-testing-002',
    name: 'development-testing',
    description: 'Development API key for testing purposes',
    creationDate: '2026-01-14T09:54:34.521671447-05:00',
    expirationDate: '2026-01-15T09:54:34.521671447-05:00',
    status: 'active',
    username: 'bob',
    lastUsedAt: '2026-03-09T10:15:00Z',
    subscription: 'basic-team-sub',
  },
  {
    id: 'key-ci-pipeline-003',
    name: 'ci-pipeline',
    description: 'API key for CI/CD pipeline automation',
    creationDate: '2026-01-11T11:54:34.521671447-05:00',
    expirationDate: '2026-01-18T11:54:34.521671447-05:00',
    status: 'revoked',
    username: 'carol',
    subscription: 'premium-team-sub',
  },
  {
    id: 'key-expired-old-004',
    name: 'old-service-key',
    description: 'Expired API key from previous deployment',
    creationDate: '2025-12-15T11:54:34.521671447-05:00',
    expirationDate: '2026-01-13T11:54:34.521671447-05:00',
    status: 'expired',
    username: 'dave',
    subscription: 'premium-team-sub',
  },
];

export const mockCreateAPIKeyResponse = (): CreateAPIKeyResponse => {
  return {
    key: 'sk-oai-1JO088RHrhLvlwNqT_LDEQgy7IbnbyoSYQCjuMqLpzRI8xns9gBFo0bZsaSat',
    keyPrefix: 'sk-oai-abc',
    id: 'key-prod-backend-001',
    expiresAt: '2026-01-20T11:54:34.521671447-05:00',
    name: 'production-backend',
    createdAt: '2026-01-14T11:54:34.521671447-05:00',
  };
};

export const mockCreateAPIKeyRequest = (): CreateAPIKeyRequest => {
  return {
    name: 'production-backend',
    description: 'Production API key for backend service',
    expiresIn: '168h', // 7 days in hours
    subscription: 'premium-team-sub',
  };
};

export const mockFailedSubscription = (): MaaSSubscription => ({
  name: 'failed-sub',
  namespace: 'maas-system',
  phase: 'Failed',
  reason: 'ReconcileFailed',
  statusMessage:
    'failed to reconcile TokenRateLimitPolicies: token rate limit exceeds maximum allowed value',
  inferencePriority: 99,
  owner: {
    groups: [{ name: 'system:authenticated' }],
  },
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      tokenRateLimits: [{ limit: 9999999, window: '24h' }],
    },
  ],
  creationTimestamp: '2025-04-01T12:00:00Z',
});

export const mockDegradedSubscription = (): MaaSSubscription => ({
  name: 'degraded-sub',
  namespace: 'maas-system',
  phase: 'Degraded',
  reason: 'ModelRefsNotReady',
  status: 'False',
  conditionType: 'Ready',
  statusMessage: 'some model references are invalid or missing',
  lastTransitionTime: '2025-04-01T12:30:00Z',
  inferencePriority: 99,
  owner: {
    groups: [{ name: 'system:authenticated' }],
  },
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models123',
      tokenRateLimits: [{ limit: 9999999, window: '24h' }],
    },
  ],
  creationTimestamp: '2025-04-01T12:00:00Z',
});

export const mockPendingSubscription = (): MaaSSubscription => ({
  name: 'pending-sub',
  namespace: 'maas-system',
  phase: 'Pending',
  statusMessage: '',
  inferencePriority: 99,
  owner: {
    groups: [{ name: 'beta-testers' }],
  },
  modelRefs: [
    {
      name: 'flan-t5-small',
      namespace: 'maas-models',
      tokenRateLimits: [{ limit: 5000, window: '1h' }],
    },
  ],
  creationTimestamp: '2025-04-05T09:00:00Z',
});

export const mockDeletingSubscription = (): MaaSSubscription => ({
  name: 'deleting-sub',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  inferencePriority: 55,
  owner: {
    groups: [{ name: 'premium-users' }],
  },
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      tokenRateLimits: [{ limit: 50000, window: '24h' }],
    },
  ],
  creationTimestamp: '2025-04-06T12:00:00Z',
  deletionTimestamp: '2025-04-07T12:00:00Z',
});

export const mockSubscriptions = (): MaaSSubscription[] => [
  {
    name: 'premium-team-sub',
    displayName: 'Premium Team Subscription',
    description: 'Access to premium AI models for enterprise teams',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    reason: 'model running',
    inferencePriority: 10,
    owner: {
      groups: [{ name: 'premium-users' }],
    },
    modelRefs: [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        displayName: 'Granite 3 8B Instruct',
        description:
          'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
        tokenRateLimits: [{ limit: 100000, window: '24h' }],
        ready: false,
        reason: 'BackendNotReady',
        message: 'Waiting for HTTPRoute to be created',
      },
      {
        name: 'flan-t5-small',
        namespace: 'maas-models',
        displayName: 'Flan T5 Small',
        description: 'Flan T5 Small is a small language model that is used for basic tasks.',
        tokenRateLimits: [{ limit: 200000, window: '24h' }],
        ready: true,
        reason: 'model running',
        message: 'successfully reconciled',
      },
    ],
    tokenMetadata: {
      organizationId: 'org-123',
      costCenter: 'engineering',
    },
    creationTimestamp: '2025-03-01T10:00:00Z',
  },
  {
    name: 'basic-team-sub',
    displayName: 'Basic Team Subscription',
    description: 'Standard access for general users',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    reason: 'model running',
    owner: {
      groups: [{ name: 'system:authenticated' }],
    },
    modelRefs: [
      {
        name: 'flan-t5-small',
        namespace: 'maas-models',
        displayName: 'Flan T5 Small',
        description: 'Flan T5 Small is a small language model that is used for basic tasks.',
        tokenRateLimits: [{ limit: 10000, window: '24h' }],
      },
    ],
    inferencePriority: 0,
    creationTimestamp: '2025-02-15T08:00:00Z',
  },
  {
    name: 'negative-priority-sub',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    reason: 'model running',
    inferencePriority: -10000,
    owner: {
      groups: [{ name: 'system:authenticated' }],
    },
    modelRefs: [
      {
        name: 'flan-t5-small',
        namespace: 'maas-models',
        displayName: 'Flan T5 Small',
        description: 'Flan T5 Small is a small language model that is used for basic tasks.',
        tokenRateLimits: [{ limit: 10000, window: '24h' }],
      },
    ],
    creationTimestamp: '2025-03-18T03:00:00Z',
  },
  {
    name: 'multi-group-llama-sub',
    displayName: 'Enterprise Multi-Group Llama Access',
    description: 'Broad access to Llama 3 70B for multiple teams across the organization',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    reason: 'model running',
    inferencePriority: 5,
    owner: {
      groups: [
        { name: 'platform-admins' },
        { name: 'data-science-team' },
        { name: 'ml-engineers' },
        { name: 'analytics-team' },
        { name: 'qa-engineers' },
        { name: 'devops-team' },
        { name: 'security-reviewers' },
        { name: 'product-managers' },
        { name: 'research-team' },
        { name: 'frontend-devs' },
        { name: 'backend-devs' },
        { name: 'interns' },
      ],
    },
    modelRefs: [
      {
        name: 'llama-3-70b-instruct',
        namespace: 'maas-models',
        tokenRateLimits: [
          { limit: 2000, window: '1m' },
          { limit: 80000, window: '1h' },
          { limit: 600000, window: '24h' },
        ],
      },
    ],
    creationTimestamp: '2025-04-01T09:00:00Z',
  },
  mockFailedSubscription(),
  mockPendingSubscription(),
  mockDeletingSubscription(),
  mockDegradedSubscription(),
];

export const mockSubscriptionListItems = (): UserSubscription[] => [
  {
    // eslint-disable-next-line camelcase
    subscription_id_header: 'premium-team-sub',
    // eslint-disable-next-line camelcase
    subscription_description: 'Premium Team Subscription',
    // eslint-disable-next-line camelcase
    display_name: 'Premium Team',
    // eslint-disable-next-line camelcase
    inference_priority: 10,
    // eslint-disable-next-line camelcase
    key_count: 10,
    // eslint-disable-next-line camelcase
    cost_center: 'engineering',
    // eslint-disable-next-line camelcase
    organization_id: 'org-123',
    // eslint-disable-next-line camelcase
    model_refs: [
      {
        name: 'granite-3-8b-instruct',
        // eslint-disable-next-line camelcase
        display_name: 'Granite 3 8B Instruct',
        source: 'Internal',
        namespace: 'maas-models',
        description:
          'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
        // eslint-disable-next-line camelcase
        token_rate_limits: [{ limit: 100000, window: '24h' }],
      },
      {
        name: 'flan-t5-small',
        // eslint-disable-next-line camelcase
        display_name: 'Flan T5 Small',
        source: 'External',
        namespace: 'maas-models',
        description: 'Flan T5 Small is a small language model that is used for basic tasks.',
        // eslint-disable-next-line camelcase
        token_rate_limits: [{ limit: 200000, window: '24h' }],
      },
    ],
  },
  {
    // eslint-disable-next-line camelcase
    subscription_id_header: 'basic-team-sub',
    // eslint-disable-next-line camelcase
    subscription_description: 'Basic Team Subscription',
    // eslint-disable-next-line camelcase
    display_name: 'Basic Team',
    // eslint-disable-next-line camelcase
    inference_priority: 1,
    // eslint-disable-next-line camelcase
    key_count: 5,
    // eslint-disable-next-line camelcase
    model_refs: [
      {
        name: 'flan-t5-small',
        // eslint-disable-next-line camelcase
        display_name: 'Flan T5 Small',
        source: 'External',
        namespace: 'maas-models',
        description: 'Flan T5 Small is a small language model that is used for basic tasks.',
        // eslint-disable-next-line camelcase
        token_rate_limits: [{ limit: 10000, window: '24h' }],
      },
    ],
  },
];

export const mockSubscriptionInfoMissingModelSummaries = (): SubscriptionInfoResponse => {
  const subscription: MaaSSubscription = {
    name: 'missing-model-summary-sub',
    displayName: "Subscription with model refs that don't exist",
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    inferencePriority: 7,
    owner: {
      groups: [{ name: 'premium-users' }],
    },
    modelRefs: [
      {
        name: 'deleted-model-ref',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 50000, window: '24h' }],
      },
    ],
    creationTimestamp: '2025-03-01T10:00:00Z',
  };

  return {
    subscription,
    modelRefs: [],
    authPolicies: [],
  };
};

export const mockSubscriptionInfo = (name = 'premium-team-sub'): SubscriptionInfoResponse => {
  const subscription = mockSubscriptions().find((s) => s.name === name) ?? mockSubscriptions()[0];
  const catalog = mockModelRefSummaries();
  // Only include MaaSModelRefs that actually exist — missing refs (e.g. wrong namespace on
  // degraded subscriptions) stay out of the catalog so the UI can show "Model not found".
  const modelRefs = subscription.modelRefs.flatMap((ref) => {
    const match = catalog.find((c) => c.name === ref.name && c.namespace === ref.namespace);
    if (!match) {
      return [];
    }
    return [
      {
        ...match,
        displayName: `${ref.name} Display`,
        description: ref.description ?? match.description,
      },
    ];
  });

  return {
    subscription,
    modelRefs,
    authPolicies: [
      {
        name: `${name}-policy`,
        namespace: subscription.namespace,
        phase: 'Active',
        statusMessage: 'successfully reconciled',
        modelRefs: subscription.modelRefs.map((ref) => ({
          name: ref.name,
          namespace: ref.namespace,
        })),
        subjects: {
          groups: subscription.owner.groups,
        },
      },
    ],
  };
};
export const mockModelRefSummaries = (): MaaSModelRefSummary[] => [
  {
    name: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    displayName: 'Granite 3 8B Instruct',
    description: 'Granite 3 8B Instruct is a large language model for instruction following.',
    modelRef: { kind: 'LLMInferenceService', name: 'granite-3-8b-instruct' },
    phase: 'Failed',
    reason: 'BackendNotReady',
    statusMessage: 'Failed to create HTTPRoute',
    endpoint: 'https://granite-3-8b-instruct.maas-models.svc.cluster.local',
  },
  {
    name: 'flan-t5-small',
    namespace: 'maas-models',
    displayName: 'Flan T5 Small',
    description: 'A compact text-to-text model',
    modelRef: { kind: 'LLMInferenceService', name: 'flan-t5-small' },
    phase: 'Ready',
    endpoint: 'https://flan-t5-small.maas-models.svc.cluster.local',
  },
  {
    name: 'llama-3-70b-instruct',
    namespace: 'maas-models',
    displayName: 'Llama 3 70B Instruct',
    description: 'A large open-weight model for complex reasoning and multi-turn dialogue',
    modelRef: { kind: 'LLMInferenceService', name: 'llama-3-70b-instruct' },
    phase: 'Ready',
    endpoint: 'https://llama-3-70b-instruct.maas-models.svc.cluster.local',
  },
  {
    name: 'gemma-7b-it',
    namespace: 'maas-models',
    displayName: 'Gemma 7B IT',
    description: 'Google Gemma 7B instruction-tuned model for general-purpose tasks',
    modelRef: { kind: 'LLMInferenceService', name: 'gemma-7b-it' },
    phase: 'Ready',
    endpoint: 'https://gemma-7b-it.maas-models.svc.cluster.local',
  },
  {
    name: 'granite-3-8b-instruct',
    namespace: 'team-sandbox',
    displayName: 'Granite 3 8B Instruct (sandbox)',
    description: 'Same model ID in a different namespace for cross-namespace regression coverage',
    modelRef: { kind: 'LLMInferenceService', name: 'granite-3-8b-instruct' },
    phase: 'Ready',
    endpoint: 'https://granite-3-8b-instruct.team-sandbox.svc.cluster.local',
  },
  {
    name: 'failed-model',
    namespace: 'maas-models',
    displayName: 'Failed Model',
    description: 'A failed model',
    modelRef: { kind: 'LLMInferenceService', name: 'failed-model' },
    phase: 'Failed',
    reason: 'ReconcileFailed',
    statusMessage:
      'failed to reconcile TokenRateLimitPolicies: token rate limit exceeds maximum allowed value',
  },
];

export const mockSandboxGraniteSubscription = (): MaaSSubscription => ({
  name: 'sandbox-granite-sub',
  displayName: 'Sandbox Granite Subscription',
  description: 'Sandbox access for cross-namespace granite model',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  inferencePriority: 1,
  owner: {
    groups: [{ name: 'sandbox-users' }],
  },
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'team-sandbox',
      displayName: 'Granite 3 8B Instruct (sandbox)',
      description: 'Same model ID in a different namespace for cross-namespace regression coverage',
      tokenRateLimits: [{ limit: 1000, window: '1h' }],
    },
  ],
  creationTimestamp: '2025-04-02T10:00:00Z',
});

export const mockSandboxGranitePolicy = (): MaaSAuthPolicy => ({
  name: 'sandbox-granite-policy',
  displayName: 'Sandbox Granite Policy',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'team-sandbox' }],
  subjects: { groups: [{ name: 'sandbox-users' }] },
});

export const mockSubscriptionFormData = (
  overrides?: Partial<MaasGovernanceFormData>,
): MaasGovernanceFormData => ({
  groups: [
    'system:authenticated',
    'premium-users',
    'enterprise-users',
    'beta-testers',
    'platform-admins',
    'data-science-team',
    'ml-engineers',
    'analytics-team',
    'qa-engineers',
    'devops-team',
    'security-reviewers',
    'product-managers',
    'research-team',
    'frontend-devs',
    'backend-devs',
    'interns',
    'sandbox-users',
  ],
  modelRefs: mockModelRefSummaries(),
  // Include sandbox fixtures so client-side overview join matches former mockModelsOverview.
  subscriptions: [...mockSubscriptions(), mockSandboxGraniteSubscription()],
  policies: [...mockAuthPolicies(), mockSandboxGranitePolicy()],
  ...overrides,
});

export const mockModelsOverview = (): ModelOverviewItem[] => [
  {
    id: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    modelDetails: {
      displayName: 'Granite 3 8B Instruct',
      description: 'A large language model for instruction following',
      phase: 'Ready',
    },
    subscriptions: [
      {
        name: 'premium-team-sub',
        displayName: 'Premium Team Subscription',
        phase: 'Active',
        groups: ['premium-users'],
        tokenRateLimits: [{ limit: 100000, window: '24h' }],
      },
      {
        name: 'failed-sub',
        phase: 'Failed',
        groups: ['system:authenticated'],
        tokenRateLimits: [{ limit: 9999999, window: '24h' }],
      },
      {
        name: 'deleting-sub',
        phase: 'Active',
        groups: ['premium-users'],
        tokenRateLimits: [{ limit: 50000, window: '24h' }],
      },
    ],
    authPolicies: [
      {
        name: 'test-subscription-policy',
        phase: 'Active',
        groups: ['premium-users', 'my-custom-group'],
      },
      {
        name: 'premium-team-policy',
        displayName: 'Premium Team Policy',
        phase: 'Active',
        groups: ['premium-users'],
      },
      { name: 'failed-policy', phase: 'Failed', groups: ['system:authenticated'] },
      { name: 'deleting-policy', phase: 'Active', groups: ['premium-users'] },
    ],
  },
  {
    id: 'flan-t5-small',
    namespace: 'maas-models',
    modelDetails: {
      displayName: 'Flan T5 Small',
      description: 'A compact text-to-text model',
      phase: 'Ready',
    },
    subscriptions: [
      {
        name: 'premium-team-sub',
        displayName: 'Premium Team Subscription',
        phase: 'Active',
        groups: ['premium-users'],
        tokenRateLimits: [{ limit: 200000, window: '24h' }],
      },
      {
        name: 'basic-team-sub',
        displayName: 'Basic Team Subscription',
        phase: 'Active',
        groups: ['system:authenticated'],
        tokenRateLimits: [{ limit: 10000, window: '24h' }],
      },
      {
        name: 'negative-priority-sub',
        phase: 'Active',
        groups: ['system:authenticated'],
        tokenRateLimits: [{ limit: 10000, window: '24h' }],
      },
      {
        name: 'pending-sub',
        phase: 'Pending',
        groups: ['beta-testers'],
        tokenRateLimits: [{ limit: 5000, window: '1h' }],
      },
    ],
    authPolicies: [
      { name: 'basic-team-policy', phase: 'Active', groups: ['system:authenticated'] },
      { name: 'pending-policy', phase: 'Pending', groups: ['beta-testers'] },
    ],
  },
  {
    id: 'llama-3-70b-instruct',
    namespace: 'maas-models',
    modelDetails: {
      displayName: 'Llama 3 70B Instruct',
      description: 'A large open-weight model for complex reasoning and multi-turn dialogue',
      phase: 'Ready',
    },
    subscriptions: [
      {
        name: 'multi-group-llama-sub',
        displayName: 'Enterprise Multi-Group Llama Access',
        phase: 'Active',
        groups: [
          'platform-admins',
          'data-science-team',
          'ml-engineers',
          'analytics-team',
          'qa-engineers',
          'devops-team',
          'security-reviewers',
          'product-managers',
          'research-team',
          'frontend-devs',
          'backend-devs',
          'interns',
        ],
        tokenRateLimits: [
          { limit: 2000, window: '1m' },
          { limit: 80000, window: '1h' },
          { limit: 600000, window: '24h' },
        ],
      },
    ],
    authPolicies: [],
  },
  {
    id: 'gemma-7b-it',
    namespace: 'maas-models',
    modelDetails: {
      displayName: 'Gemma 7B IT',
      description: 'Google Gemma 7B instruction-tuned model for general-purpose tasks',
      phase: 'Ready',
    },
    subscriptions: [],
    authPolicies: [
      {
        name: 'gemma-research-policy',
        displayName: 'Gemma Research Policy',
        phase: 'Active',
        groups: [
          'data-science-team',
          'ml-engineers',
          'research-team',
          'analytics-team',
          'qa-engineers',
          'platform-admins',
          'devops-team',
          'security-reviewers',
          'product-managers',
          'frontend-devs',
          'backend-devs',
          'interns',
        ],
      },
    ],
  },
  {
    id: 'granite-3-8b-instruct',
    namespace: 'team-sandbox',
    modelDetails: {
      displayName: 'Granite 3 8B Instruct (sandbox)',
      description: 'Same model ID in a different namespace for cross-namespace regression coverage',
      phase: 'Ready',
    },
    subscriptions: [
      {
        name: 'sandbox-granite-sub',
        displayName: 'Sandbox Granite Subscription',
        phase: 'Active',
        groups: ['sandbox-users'],
        tokenRateLimits: [{ limit: 1000, window: '1h' }],
      },
    ],
    authPolicies: [
      {
        name: 'sandbox-granite-policy',
        displayName: 'Sandbox Granite Policy',
        phase: 'Active',
        groups: ['sandbox-users'],
      },
    ],
  },
  {
    id: 'failed-model',
    namespace: 'maas-models',
    modelDetails: {
      displayName: 'Failed Model',
      description: 'A failed model',
      phase: 'Failed',
      reason: 'ReconcileFailed',
      statusMessage:
        'failed to reconcile TokenRateLimitPolicies: token rate limit exceeds maximum allowed value',
    },
    subscriptions: [],
    authPolicies: [],
  },
];

export const mockCreateSubscriptionResponse = (): CreateSubscriptionResponse => ({
  subscription: {
    name: 'test-subscription',
    displayName: 'Test Subscription',
    description: 'A test subscription',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    inferencePriority: 5,
    owner: {
      groups: [{ name: 'premium-users' }, { name: 'my-custom-group' }],
    },
    modelRefs: [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 5000, window: '1h' }],
      },
    ],
    creationTimestamp: '2025-03-20T10:00:00Z',
  },
  authPolicy: {
    name: 'test-subscription-policy',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'maas-models' }],
    subjects: { groups: [{ name: 'premium-users' }, { name: 'my-custom-group' }] },
  },
});

export const mockUpdateSubscriptionResponse = (
  name = 'basic-team-sub',
): CreateSubscriptionResponse => {
  const subscription = mockSubscriptions().find((s) => s.name === name) ?? mockSubscriptions()[1];
  return { subscription };
};

export const mockCreatePolicyResponse = (name = 'new-policy-from-test'): MaaSAuthPolicy => ({
  name,
  namespace: 'maas-system',
  phase: 'Pending',
  statusMessage: '',
  modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'maas-models' }],
  subjects: { groups: [{ name: 'premium-users' }] },
});

export const mockFailedAuthPolicy = (): MaaSAuthPolicy => ({
  name: 'failed-policy',
  namespace: 'maas-system',
  phase: 'Failed',
  reason: 'ReconcileFailed',
  statusMessage: 'all 2 model references are invalid or missing',
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      displayName: 'Granite 3 8B Instruct',
      description:
        'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
    },
  ],
  subjects: { groups: [{ name: 'system:authenticated' }] },
});

export const mockDegradedAuthPolicy = (): MaaSAuthPolicy => ({
  name: 'degraded-policy',
  namespace: 'maas-system',
  phase: 'Degraded',
  reason: 'ModelRefsNotReady',
  status: 'False',
  conditionType: 'Ready',
  statusMessage: 'some model references are invalid or missing',
  lastTransitionTime: '2025-04-01T12:30:00Z',
  modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'maas-models123' }],
  subjects: { groups: [{ name: 'system:authenticated' }] },
});

export const mockPendingAuthPolicy = (): MaaSAuthPolicy => ({
  name: 'pending-policy',
  namespace: 'maas-system',
  phase: 'Pending',
  statusMessage: '',
  modelRefs: [
    {
      name: 'flan-t5-small',
      namespace: 'maas-models',
      displayName: 'Flan T5 Small',
      description: 'Flan T5 Small is a small language model that is used for basic tasks.',
    },
  ],
  subjects: { groups: [{ name: 'beta-testers' }] },
});

export const mockDeletingAuthPolicy = (): MaaSAuthPolicy => ({
  name: 'deleting-policy',
  namespace: 'maas-system',
  phase: 'Active',
  statusMessage: 'successfully reconciled',
  modelRefs: [
    {
      name: 'granite-3-8b-instruct',
      namespace: 'maas-models',
      displayName: 'Granite 3 8B Instruct',
      description:
        'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
    },
  ],
  subjects: { groups: [{ name: 'premium-users' }] },
  deletionTimestamp: '2025-04-07T12:00:00Z',
});

export const mockAuthPolicies = (): MaaSAuthPolicy[] => [
  {
    name: 'test-subscription-policy',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        displayName: 'Granite 3 8B Instruct',
        description:
          'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
      },
    ],
    subjects: { groups: [{ name: 'premium-users' }, { name: 'my-custom-group' }] },
  },
  {
    name: 'premium-team-policy',
    displayName: 'Premium Team Policy',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: mockSubscriptions()[0].modelRefs,
    subjects: {
      groups: mockSubscriptions()[0].owner.groups,
    },
  },
  {
    name: 'basic-team-policy',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: mockSubscriptions()[1].modelRefs,
    subjects: {
      groups: mockSubscriptions()[1].owner.groups,
    },
  },
  {
    name: 'gemma-research-policy',
    displayName: 'Gemma Research Policy',
    description: 'Grants access to research and analytics teams',
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: [{ name: 'gemma-7b-it', namespace: 'maas-models' }],
    subjects: {
      groups: [
        { name: 'data-science-team' },
        { name: 'ml-engineers' },
        { name: 'research-team' },
        { name: 'analytics-team' },
        { name: 'qa-engineers' },
        { name: 'platform-admins' },
        { name: 'devops-team' },
        { name: 'security-reviewers' },
        { name: 'product-managers' },
        { name: 'frontend-devs' },
        { name: 'backend-devs' },
        { name: 'interns' },
      ],
    },
  },
  mockFailedAuthPolicy(),
  mockDegradedAuthPolicy(),
  mockPendingAuthPolicy(),
  mockDeletingAuthPolicy(),
];

export const mockPolicyInfo = (name = 'premium-team-policy'): PolicyInfoResponse => {
  const policy = mockAuthPolicies().find((p) => p.name === name) ?? mockAuthPolicies()[0];
  const resolvedName = policy.name;
  const catalog = mockModelRefSummaries();
  // Only include MaaSModelRefs that actually exist — missing refs (e.g. wrong namespace on
  // degraded policies) stay out of the catalog so the UI can show "Model not found".
  const modelRefs = policy.modelRefs.flatMap((ref) => {
    const match = catalog.find((c) => c.name === ref.name && c.namespace === ref.namespace);
    if (!match) {
      return [];
    }
    return [
      {
        ...match,
        displayName: `${ref.name} Display`,
        description: ref.description ?? match.description ?? `Description for ${ref.name}`,
      },
    ];
  });

  return {
    policy: {
      ...policy,
      displayName: policy.displayName ?? `${resolvedName} Display`,
      description: `Description for ${resolvedName}`,
      creationTimestamp: policy.creationTimestamp ?? '2025-03-01T10:00:00Z',
    },
    modelRefs,
  };
};

export const mockPolicyInfoMissingModelSummaries = (): PolicyInfoResponse => {
  const policy: MaaSAuthPolicy = {
    name: 'missing-model-summary-policy',
    displayName: "Policy with model refs that don't exist",
    namespace: 'maas-system',
    phase: 'Active',
    statusMessage: 'successfully reconciled',
    modelRefs: [
      {
        name: 'deleted-model-ref',
        namespace: 'maas-models',
      },
    ],
    subjects: { groups: [{ name: 'premium-users' }] },
    creationTimestamp: '2025-03-01T10:00:00Z',
  };

  return {
    policy,
    modelRefs: [],
  };
};

export const mockMaasNamespaces = (
  names: string[] = ['test-project'],
): { name: string; displayName?: string }[] => names.map((name) => ({ name }));

export const mockExternalModel = (options: Partial<ExternalModel> = {}): ExternalModel => ({
  name: 'gpt-4o-external',
  namespace: 'test-project',
  displayName: 'GPT-4o External',
  description: 'External GPT-4o model routed through OpenAI provider.',
  modelName: 'gpt-4o-external',
  providerRefs: [
    {
      providerName: 'openai-prod',
      weight: 1,
      apiFormat: 'openai-chat',
      path: '/v1/chat/completions',
      targetModel: 'gpt-4o',
      provider: {
        displayName: 'OpenAI Production',
        endpointUrl: 'api.openai.com',
        authMechanism: 'apikey',
        credentialSecretRef: 'openai-api-key',
        provider: 'openai',
        phase: 'Ready',
        statusMessage: 'External provider is ready',
      },
    },
  ],
  phase: 'Ready',
  statusMessage: 'External model is ready',
  maaSModelRef: {
    phase: 'Ready',
    endpoint: 'https://gpt-4o-external.maas.example.com',
    statusMessage: 'Published external GPT-4o model',
  },
  ...options,
});

export const mockExternalModels = (): ExternalModel[] => [
  mockExternalModel(),
  mockExternalModel({
    name: 'claude-split',
    displayName: 'Claude A/B Split',
    description: 'Weighted routing across Anthropic and Bedrock providers.',
    modelName: 'claude-split',
    providerRefs: [
      {
        providerName: 'anthropic-dev',
        weight: 6,
        apiFormat: 'anthropic',
        path: '/v1/messages',
        targetModel: 'claude-sonnet-4-5-20241022',
        provider: {
          displayName: 'Anthropic Development',
          endpointUrl: 'api.anthropic.com',
          authMechanism: 'apikey',
          credentialSecretRef: 'anthropic-api-key',
          provider: 'anthropic',
          phase: 'Ready',
          statusMessage: 'External provider is ready',
        },
      },
      {
        providerName: 'bedrock-us-east',
        weight: 4,
        apiFormat: 'anthropic',
        path: '/v1/messages',
        targetModel: 'anthropic.claude-3-sonnet',
        provider: {
          displayName: 'AWS Bedrock US East',
          endpointUrl: 'bedrock.us-east-1.amazonaws.com',
          authMechanism: 'sigv4',
          credentialSecretRef: 'bedrock-credentials-us-east',
          provider: 'aws-bedrock',
          phase: 'Ready',
          statusMessage: 'External provider is ready',
        },
      },
    ],
    phase: 'Ready',
    statusMessage: 'External model is ready',
    maaSModelRef: {
      phase: 'Ready',
      endpoint: 'https://claude-split.maas.example.com',
      statusMessage: 'Published Claude split model',
    },
  }),
  mockExternalModel({
    name: 'awaiting-pairing-model',
    displayName: 'Awaiting Pairing Model',
    description: 'Model waiting for subscription and auth pairing.',
    modelName: 'awaiting-pairing-model',
    phase: 'Pending',
    statusMessage: 'External model is pending',
    maaSModelRef: {
      phase: 'Pending',
      statusMessage: 'Awaiting governance pairing',
    },
  }),
  mockExternalModel({
    name: 'missing-ref-model',
    displayName: 'Missing Ref Model',
    description: 'External model without a MaaS model reference.',
    modelName: 'missing-ref-model',
    phase: 'Ready',
    statusMessage: 'External model is ready',
    maaSModelRef: undefined,
  }),
];

export const mockExternalProvidersForCreateFlow = (): ExternalProvider[] => [
  mockExternalProvider({
    name: 'anthropic-dev',
    displayName: 'Anthropic Provider',
    description: 'Anthropic provider for create flow tests.',
    provider: 'anthropic',
    phase: 'Ready',
    statusMessage: 'External provider is ready',
    endpointUrl: 'api.anthropic.com',
    authMechanism: 'apikey',
    credentialSecretRef: 'anthropic-api-key',
    lastTransitionTime: '2025-03-01T10:00:00Z',
    conditionType: 'Ready',
    reason: 'ready',
    config: {
      project: 'my-project',
      location: 'us-east1',
      region: 'us-east-1',
    },
  }),
  mockExternalProvider({
    name: 'openai-prod',
    displayName: 'OpenAI Production',
    description: 'OpenAI production provider for create flow tests.',
    provider: 'openai',
    phase: 'Ready',
    statusMessage: 'External provider is ready',
    endpointUrl: 'api.openai.com',
    authMechanism: 'apikey',
    credentialSecretRef: 'openai-api-key',
    lastTransitionTime: '2025-03-01T10:00:00Z',
    conditionType: 'Ready',
    reason: 'ready',
    config: {
      project: 'my-project',
    },
  }),
];

export const mockMaasSecrets = (): SecretSummary[] => [
  { name: 'openai-api-key' },
  { name: 'anthropic-api-key', displayName: 'Anthropic API key' },
];

export const mockExternalProviders = (): ExternalProvider[] => [
  mockFailedExternalProvider(),
  mockInvalidExternalProvider(),
  mockPendingExternalProvider(),
  mockExternalProvider({
    name: 'anthropic-dev',
    displayName: 'Anthropic Provider',
    description: 'Anthropic provider.',
    provider: 'anthropic',
    phase: 'Ready',
    statusMessage: 'External provider is ready',
    endpointUrl: 'api.anthropic.com',
    authMechanism: 'apikey',
    credentialSecretRef: 'anthropic-api-key',
    lastTransitionTime: '2025-03-01T10:00:00Z',
    conditionType: 'Ready',
    reason: 'ready',
  }),
  mockExternalProvider({
    name: 'bedrock-us-east',
    displayName: 'AWS Bedrock US East',
    description: 'AWS Bedrock US East provider.',
    provider: 'aws-bedrock',
    phase: 'Ready',
    statusMessage: 'External provider is ready',
    endpointUrl: 'bedrock.us-east-1.amazonaws.com',
    authMechanism: 'sigv4',
    credentialSecretRef: 'bedrock-credentials-us-east',
    lastTransitionTime: '2025-03-01T10:00:00Z',
    conditionType: 'Ready',
    reason: 'ready',
  }),
];

export const mockExternalProvider = (
  options: Partial<ExternalProvider> = {},
): ExternalProvider => ({
  name: 'generic-anthropic-dev',
  displayName: 'Generic Anthropic Development',
  description: 'Generic Anthropic development provider.',
  namespace: 'test-project',
  provider: 'anthropic',
  phase: 'Ready',
  statusMessage: 'External provider is ready',
  endpointUrl: 'api.anthropic.com',
  authMechanism: 'apikey',
  credentialSecretRef: 'generic-provider-secret',
  lastTransitionTime: '2025-03-01T10:00:00Z',
  conditionType: 'Ready',
  reason: 'ready',
  ...options,
});

export const mockFailedExternalProvider = (): ExternalProvider => ({
  name: 'failed-anthropic-dev',
  displayName: 'Failed Anthropic Development',
  description: 'Failed Anthropic development provider.',
  namespace: 'test-project',
  provider: 'anthropic',
  phase: 'Failed',
  statusMessage: 'External provider is failed',
  endpointUrl: 'api.anthropic.com',
  authMechanism: 'oauth2',
  credentialSecretRef: 'failed-provider-secret',
  lastTransitionTime: '2025-03-01T10:00:00Z',
  conditionType: 'Ready',
  reason: 'failed to connect',
});

export const mockInvalidExternalProvider = (): ExternalProvider => ({
  name: 'invalid-aws-bedrock-us-west',
  displayName: 'Invalid AWS Bedrock US West',
  description: 'Invalid AWS Bedrock US West provider.',
  namespace: 'test-project',
  provider: 'aws-bedrock',
  phase: 'Invalid',
  statusMessage: 'External provider is invalid',
  endpointUrl: 'bedrock.us-west-2.amazonaws.com',
  authMechanism: 'apikey',
  credentialSecretRef: 'invalid-provider-secret',
  lastTransitionTime: '2025-03-01T10:00:00Z',
  conditionType: 'Ready',
  reason: 'invalid configuration',
});

export const mockPendingExternalProvider = (): ExternalProvider => ({
  name: 'pending-anthropic-dev',
  displayName: 'Pending Anthropic Development',
  description: 'Pending Anthropic development provider.',
  namespace: 'test-project',
  provider: 'anthropic',
  phase: 'Pending',
  statusMessage: 'External provider is pending',
  endpointUrl: 'api.anthropic.com',
  authMechanism: 'sigv4',
  credentialSecretRef: 'pending-provider-secret',
  lastTransitionTime: '2025-03-01T10:00:00Z',
  conditionType: 'Ready',
  reason: 'pending',
});

export const mockServiceTemplates = (): ServiceTemplate[] => [
  {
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
  },
  {
    id: 'standard-flan-t5-small',
    displayName: 'Flan T5 Standard',
    description: 'Moderate token limits for everyday use.',
    models: [
      {
        name: 'flan-t5-small',
        namespace: 'maas-models',
        displayName: 'Flan T5 Small',
        kind: 'LLMInferenceService',
        unlimited: false,
        tokenRateLimits: [
          { limit: 10000, window: '1m' },
          { limit: 500000, window: '24h' },
        ],
      },
    ],
    inferencePriority: -5,
    resourceVersion: '4',
    createdAt: '2026-12-02T09:30:00Z',
    updatedAt: '2026-12-09T14:15:00Z',
    enabledOrganizationCount: 1,
  },
  {
    id: 'unlimited-llama-3-70b',
    displayName: 'Llama 3 Unlimited',
    description: 'No token limit.',
    models: [
      {
        name: 'llama-3-70b-instruct',
        namespace: 'maas-models',
        displayName: 'Llama 3 70B Instruct',
        kind: 'LLMInferenceService',
        unlimited: true,
      },
    ],
    resourceVersion: '1',
    createdAt: '2026-12-03T11:00:00Z',
    updatedAt: '2026-12-03T11:00:00Z',
    enabledOrganizationCount: 0,
  },
];
