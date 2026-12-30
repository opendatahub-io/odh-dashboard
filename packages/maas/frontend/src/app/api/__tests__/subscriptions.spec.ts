/* eslint-disable camelcase */
import * as modArchCore from 'mod-arch-core';
import {
  CreateSubscriptionResponse,
  ModelSubscriptionRefRequest,
  SubscriptionInfoResponse,
  UserSubscription,
} from '~/app/types/subscriptions';
import {
  createSubscription,
  getSubscriptionInfo,
  listSubscriptions,
  listSubscriptionsFrom,
  listUserSubscriptions,
  updateSubscription,
} from '~/app/api/subscriptions';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  handleRestFailures: jest.fn((p: Promise<unknown>) => p),
  restGET: jest.fn(),
  restCREATE: jest.fn(),
  restUPDATE: jest.fn(),
}));

const mockRestGET = jest.mocked(modArchCore.restGET);
const mockRestCREATE = jest.mocked(modArchCore.restCREATE);
const mockRestUPDATE = jest.mocked(modArchCore.restUPDATE);
const mockHandleRestFailures = jest.mocked(modArchCore.handleRestFailures);

const mixedModelRefs = [
  { name: 'unlimited-model', namespace: 'maas-models', unlimited: true },
  {
    name: 'limited-model',
    namespace: 'maas-models',
    tokenRateLimits: [{ limit: 200000, window: '24h' }],
  },
] satisfies ModelSubscriptionRefRequest[];

const validSubscriptionInfoResponse: SubscriptionInfoResponse = {
  subscription: {
    name: 'test-sub',
    namespace: 'maas-system',
    phase: 'Active',
    owner: { groups: [{ name: 'test-group' }] },
    modelRefs: [
      {
        name: 'test-model',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 50000, window: '24h' }],
      },
    ],
    creationTimestamp: '2025-01-01T00:00:00Z',
  },
  modelRefs: [
    {
      name: 'test-model',
      namespace: 'maas-models',
      modelRef: { kind: 'LLMInferenceService', name: 'test-model' },
      phase: 'Ready',
    },
  ],
  authPolicies: [
    {
      name: 'test-policy',
      namespace: 'maas-system',
      modelRefs: [{ name: 'test-model', namespace: 'maas-models' }],
      subjects: { groups: [{ name: 'test-group' }] },
    },
  ],
};

describe('getSubscriptionInfo', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should resolve with subscription info for a valid response', async () => {
    mockRestGET.mockResolvedValue({ data: validSubscriptionInfoResponse });

    const result = await getSubscriptionInfo('test-sub')({} as never);
    expect(result).toStrictEqual(validSubscriptionInfoResponse);
    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/subscription-info/test-sub'),
      {},
      {},
    );
  });

  it('should accept models of which only the name and namespace are known', async () => {
    const namesOnly = {
      ...validSubscriptionInfoResponse,
      modelRefs: [
        { name: 'test-model', namespace: 'maas-models', modelRef: { kind: '', name: '' } },
      ],
    };
    mockRestGET.mockResolvedValue({ data: namesOnly });

    await expect(getSubscriptionInfo('test-sub')({} as never)).resolves.toStrictEqual(namesOnly);
  });

  it('should throw for a response missing required subscription fields', async () => {
    const invalid = { ...validSubscriptionInfoResponse, subscription: null };
    mockRestGET.mockResolvedValue(invalid);

    await expect(getSubscriptionInfo('test-sub')({} as never)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw for a response with missing modelRefs array', async () => {
    const invalid = { ...validSubscriptionInfoResponse, modelRefs: 'not-an-array' };
    mockRestGET.mockResolvedValue(invalid);

    await expect(getSubscriptionInfo('test-sub')({} as never)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should throw for a response with missing authPolicies array', async () => {
    const invalid = { ...validSubscriptionInfoResponse, authPolicies: undefined };
    mockRestGET.mockResolvedValue(invalid);

    await expect(getSubscriptionInfo('test-sub')({} as never)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should accept an empty authPolicies array', async () => {
    const emptyPolicies = { ...validSubscriptionInfoResponse, authPolicies: [] };
    mockRestGET.mockResolvedValue({ data: emptyPolicies });

    const result = await getSubscriptionInfo('test-sub')({} as never);
    expect(result.authPolicies).toHaveLength(0);
  });

  it('should preserve unlimited mode and normalize omitted rate limits on read', async () => {
    const legacyModelRef = { name: 'legacy-model', namespace: 'maas-models' };
    mockRestGET.mockResolvedValue({
      data: {
        ...validSubscriptionInfoResponse,
        subscription: {
          ...validSubscriptionInfoResponse.subscription,
          modelRefs: [...mixedModelRefs, legacyModelRef],
        },
      },
    });

    const result = await getSubscriptionInfo('test-sub')({} as never);
    expect(result.subscription.modelRefs).toStrictEqual([
      { ...mixedModelRefs[0], tokenRateLimits: [] },
      mixedModelRefs[1],
      { ...legacyModelRef, tokenRateLimits: [] },
    ]);
  });

  it('should reject a non-boolean unlimited field in a wrapped response', async () => {
    mockRestGET.mockResolvedValue({
      data: {
        ...validSubscriptionInfoResponse,
        subscription: {
          ...validSubscriptionInfoResponse.subscription,
          modelRefs: [{ ...mixedModelRefs[0], unlimited: 'true' }],
        },
      },
    });

    await expect(getSubscriptionInfo('test-sub')({} as never)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should accept displayName and description on subscription when present', async () => {
    const withAnnotations: SubscriptionInfoResponse = {
      ...validSubscriptionInfoResponse,
      subscription: {
        ...validSubscriptionInfoResponse.subscription,
        displayName: 'Premium Team Subscription',
        description: 'High-priority subscription for the premium team.',
      },
    };
    mockRestGET.mockResolvedValue({ data: withAnnotations });

    const result = await getSubscriptionInfo('test-sub')({} as never);
    expect(result.subscription.displayName).toBe('Premium Team Subscription');
    expect(result.subscription.description).toBe(
      'High-priority subscription for the premium team.',
    );
  });

  it('should accept optional fields (phase, endpoint) being absent on modelRefs', async () => {
    const noOptionals: SubscriptionInfoResponse = {
      ...validSubscriptionInfoResponse,
      modelRefs: [
        {
          name: 'test-model',
          namespace: 'maas-models',
          modelRef: { kind: 'LLMInferenceService', name: 'test-model' },
        },
      ],
    };
    mockRestGET.mockResolvedValue({ data: noOptionals });

    const result = await getSubscriptionInfo('test-sub')({} as never);
    expect(result.modelRefs[0].phase).toBeUndefined();
    expect(result.modelRefs[0].endpoint).toBeUndefined();
  });
});

describe('listSubscriptions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should resolve with subscription array for a valid wrapped response', async () => {
    const subscriptions = [validSubscriptionInfoResponse.subscription];
    mockRestGET.mockResolvedValue({ data: subscriptions });

    const result = await listSubscriptions()({} as never);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('test-sub');
  });

  it('should throw for an unwrapped (non-data) response', async () => {
    mockRestGET.mockResolvedValue([validSubscriptionInfoResponse.subscription]);

    await expect(listSubscriptions()({} as never)).rejects.toThrow('Invalid response format');
  });

  it('should filter out invalid items and return only valid ones', async () => {
    const validSub = validSubscriptionInfoResponse.subscription;
    const invalid = { name: 'bad-sub', namespace: 'ns' }; // missing owner, modelRefs
    mockRestGET.mockResolvedValue({ data: [validSub, invalid] });

    const result = await listSubscriptions()({} as never);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('test-sub');
  });
});

describe('listSubscriptionsFrom', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should default to the all-subscriptions endpoint', async () => {
    mockRestGET.mockResolvedValue({ data: [] });

    await listSubscriptionsFrom()({} as never);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/all-subscriptions'),
      {},
      expect.anything(),
    );
  });

  it('should use the requested endpoint', async () => {
    mockRestGET.mockResolvedValue({ data: [] });

    await listSubscriptionsFrom('admin-subscriptions')({} as never);

    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/admin-subscriptions'),
      {},
      expect.anything(),
    );
  });
});

describe('listUserSubscriptions', () => {
  const validItem: UserSubscription = {
    subscription_id_header: 'premium-team-sub',
    subscription_description: 'Premium Team Subscription',
    inference_priority: 10,
    model_refs: [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        token_rate_limits: [{ limit: 100000, window: '24h' }],
      },
      { name: 'unlimited-model', unlimited: true },
    ],
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should preserve limited and Unlimited models in a wrapped subscription list', async () => {
    mockRestGET.mockResolvedValue({ data: [validItem] });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(1);
    expect(result[0].subscription_id_header).toBe('premium-team-sub');
    const [limited, unlimited] = result[0].model_refs;
    expect(limited.token_rate_limits).toEqual([{ limit: 100000, window: '24h' }]);
    expect(limited).not.toHaveProperty('unlimited');
    expect(unlimited.unlimited).toBe(true);
    expect(unlimited).not.toHaveProperty('token_rate_limits');
  });

  it('should resolve with an empty array when the list is empty', async () => {
    mockRestGET.mockResolvedValue({ data: [] });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(0);
  });

  it('should preserve legacy models without a budget flag or numeric limits', async () => {
    const minimal: UserSubscription = {
      subscription_id_header: 'basic-sub',
      subscription_description: 'Basic',
      inference_priority: 1,
      model_refs: [
        { name: 'flan-t5-small' },
        { name: 'legacy-empty-limits', token_rate_limits: [] },
      ],
    };
    mockRestGET.mockResolvedValue({ data: [minimal] });

    const result = await listUserSubscriptions()({} as never);
    expect(result[0].model_refs).toStrictEqual([
      { name: 'flan-t5-small' },
      { name: 'legacy-empty-limits', token_rate_limits: [] },
    ]);
  });

  it.each(['true', null])('should reject a non-boolean unlimited flag (%s)', async (unlimited) => {
    const invalid = { ...validItem, model_refs: [{ name: 'model', unlimited }] };
    mockRestGET.mockResolvedValue({ data: [validItem, invalid] });

    expect(await listUserSubscriptions()({} as never)).toStrictEqual([validItem]);
  });

  it('should throw for an unwrapped (non-data) response', async () => {
    mockRestGET.mockResolvedValue([validItem]);

    await expect(listUserSubscriptions()({} as never)).rejects.toThrow('Invalid response format');
  });

  it('should filter out items where subscription_id_header is missing', async () => {
    const invalid = [{ subscription_description: 'desc', inference_priority: 1, model_refs: [] }];
    mockRestGET.mockResolvedValue({ data: invalid });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(0);
  });

  it('should not filter out items where priority is unspecified', async () => {
    const invalid = [{ ...validItem, inference_priority: undefined }];
    mockRestGET.mockResolvedValue({ data: invalid });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(1);
    expect(result[0].inference_priority).toBeUndefined();
  });

  it('should return valid items while filtering out those that fail the guard', async () => {
    const invalid = { subscription_description: 'desc', inference_priority: 1, model_refs: [] }; // missing subscription_id_header
    mockRestGET.mockResolvedValue({ data: [validItem, invalid] });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(1);
    expect(result[0].subscription_id_header).toBe('premium-team-sub');
  });

  it('should filter out items where model_refs contains an invalid token_rate_limit entry', async () => {
    const invalid = [
      {
        ...validItem,
        model_refs: [
          { name: 'model', token_rate_limits: [{ limit: 'not-a-number', window: '24h' }] },
        ],
      },
    ];
    mockRestGET.mockResolvedValue({ data: invalid });

    const result = await listUserSubscriptions()({} as never);
    expect(result).toHaveLength(0);
  });
});

describe('createSubscription', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should send exactly one budget field per model in the create request', async () => {
    const { subscription } = validSubscriptionInfoResponse;
    mockRestCREATE.mockResolvedValue({ data: { subscription } });
    const request = {
      name: subscription.name,
      owner: subscription.owner,
      modelRefs: mixedModelRefs,
      createAuthPolicy: true,
    };

    await createSubscription()({} as never, request);

    expect(mockRestCREATE).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/new-subscription'),
      { data: request },
      {},
      {},
    );
    const body = mockRestCREATE.mock.calls[0][2];
    expect(body).not.toHaveProperty('data.modelRefs.0.tokenRateLimits');
    expect(body).not.toHaveProperty('data.modelRefs.1.unlimited');
  });
});

describe('updateSubscription', () => {
  const validUpdateResponse: CreateSubscriptionResponse = {
    subscription: {
      name: 'test-sub',
      namespace: 'maas-system',
      owner: { groups: [{ name: 'updated-group' }] },
      modelRefs: [
        {
          name: 'test-model',
          namespace: 'maas-models',
          tokenRateLimits: [{ limit: 200000, window: '24h' }],
        },
      ],
      inferencePriority: 5,
    },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((p: Promise<unknown>) => p);
  });

  it('should send exactly one budget field per model in the update request', async () => {
    mockRestUPDATE.mockResolvedValue({ data: validUpdateResponse });

    const request = {
      owner: { groups: [{ name: 'updated-group' }] },
      modelRefs: mixedModelRefs,
      inferencePriority: 5,
      resourceVersion: '12345',
    };
    const result = await updateSubscription()({} as never, 'test-sub', request);
    expect(result.subscription.name).toBe('test-sub');
    expect(result.subscription.owner.groups[0].name).toBe('updated-group');
    expect(mockRestUPDATE).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/update-subscription/test-sub'),
      { data: request },
      {},
      {},
    );
    const body = mockRestUPDATE.mock.calls[0][2];
    expect(body).not.toHaveProperty('data.modelRefs.0.tokenRateLimits');
    expect(body).not.toHaveProperty('data.modelRefs.1.unlimited');
  });

  it('should encode the subscription name in the URL', async () => {
    mockRestUPDATE.mockResolvedValue({ data: validUpdateResponse });

    await updateSubscription()({} as never, 'sub with spaces', {
      owner: { groups: [] },
      modelRefs: [],
      inferencePriority: 0,
    });

    expect(mockRestUPDATE).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/update-subscription/sub%20with%20spaces'),
      expect.any(Object),
      {},
      {},
    );
  });

  it('should throw for an invalid response format', async () => {
    mockRestUPDATE.mockResolvedValue({ data: { invalid: true } });

    await expect(
      updateSubscription()({} as never, 'test-sub', {
        owner: { groups: [] },
        modelRefs: [],
        inferencePriority: 0,
      }),
    ).rejects.toThrow('Invalid response format');
  });

  it('should normalize null tokenRateLimits to empty arrays', async () => {
    const responseWithNull: CreateSubscriptionResponse = {
      subscription: {
        ...validUpdateResponse.subscription,
        modelRefs: [
          {
            name: 'model',
            namespace: 'ns',
            tokenRateLimits: null as unknown as [],
          },
        ],
      },
    };
    mockRestUPDATE.mockResolvedValue({ data: responseWithNull });

    const result = await updateSubscription()({} as never, 'test-sub', {
      owner: { groups: [] },
      modelRefs: [],
      inferencePriority: 0,
    });

    expect(result.subscription.modelRefs[0].tokenRateLimits).toEqual([]);
  });
});
