import { buildOverviewGroups, buildOverviewRows } from '~/app/utilities/buildOverviewRows';
import type {
  MaaSAuthPolicy,
  MaaSModelRefSummary,
  MaaSSubscription,
} from '~/app/types/subscriptions';

const modelRefs: MaaSModelRefSummary[] = [
  {
    name: 'granite-3-8b-instruct',
    namespace: 'maas-models',
    displayName: 'Granite 3 8B Instruct',
    description: 'IBM Granite model',
    phase: 'Ready',
    modelRef: { kind: 'InferenceService', name: 'granite-3-8b-instruct' },
  },
  {
    name: 'flan-t5-small',
    namespace: 'maas-models',
    displayName: 'Flan T5 Small',
    phase: 'Ready',
    modelRef: { kind: 'InferenceService', name: 'flan-t5-small' },
  },
  {
    name: 'orphan-model',
    namespace: 'maas-models',
    displayName: 'Orphan',
    modelRef: { kind: 'InferenceService', name: 'orphan-model' },
  },
];

const subscriptions: MaaSSubscription[] = [
  {
    name: 'premium-team-sub',
    namespace: 'maas-system',
    displayName: 'Premium Team',
    phase: 'Active',
    statusMessage: 'Active subscription',
    owner: { groups: [{ name: 'premium-users' }] },
    modelRefs: [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 100000, window: '24h' }],
      },
      {
        name: 'flan-t5-small',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 200000, window: '24h' }],
      },
    ],
  },
];

const policies: MaaSAuthPolicy[] = [
  {
    name: 'premium-team-sub-policy',
    namespace: 'maas-system',
    displayName: 'Premium Team Policy',
    phase: 'Active',
    statusMessage: 'Active policy',
    modelRefs: [
      { name: 'granite-3-8b-instruct', namespace: 'maas-models' },
      { name: 'flan-t5-small', namespace: 'maas-models' },
    ],
    subjects: { groups: [{ name: 'premium-users' }] },
  },
];

describe('buildOverviewRows', () => {
  it('should produce one row per model ref', () => {
    const rows = buildOverviewRows(modelRefs, subscriptions, policies);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.id)).toEqual([
      'granite-3-8b-instruct',
      'flan-t5-small',
      'orphan-model',
    ]);
  });

  it('should attach matching subscriptions and policies with groups and rate limits', () => {
    const rows = buildOverviewRows(modelRefs, subscriptions, policies);
    const granite = rows.find((r) => r.id === 'granite-3-8b-instruct');
    expect(granite).toBeDefined();
    expect(granite?.modelDetails).toEqual({
      displayName: 'Granite 3 8B Instruct',
      description: 'IBM Granite model',
      phase: 'Ready',
      statusMessage: undefined,
      reason: undefined,
      status: undefined,
      conditionType: undefined,
      lastTransitionTime: undefined,
    });
    expect(granite?.subscriptions).toEqual([
      {
        name: 'premium-team-sub',
        namespace: 'maas-system',
        displayName: 'Premium Team',
        phase: 'Active',
        statusMessage: 'Active subscription',
        reason: undefined,
        status: undefined,
        conditionType: undefined,
        lastTransitionTime: undefined,
        groups: ['premium-users'],
        tokenRateLimits: [{ limit: 100000, window: '24h' }],
      },
    ]);
    expect(granite?.authPolicies).toEqual([
      {
        name: 'premium-team-sub-policy',
        namespace: 'maas-system',
        displayName: 'Premium Team Policy',
        phase: 'Active',
        statusMessage: 'Active policy',
        reason: undefined,
        status: undefined,
        conditionType: undefined,
        lastTransitionTime: undefined,
        groups: ['premium-users'],
      },
    ]);
  });

  it('should return empty arrays for models with no subscriptions or policies', () => {
    const rows = buildOverviewRows(modelRefs, subscriptions, policies);
    const orphan = rows.find((r) => r.id === 'orphan-model');
    expect(orphan?.subscriptions).toEqual([]);
    expect(orphan?.authPolicies).toEqual([]);
  });

  it('should project deletion timestamps from subscriptions and policies', () => {
    const deletingSubs: MaaSSubscription[] = [
      { ...subscriptions[0], deletionTimestamp: '2026-11-23T00:00:00Z' },
    ];
    const deletingPolicies: MaaSAuthPolicy[] = [
      { ...policies[0], deletionTimestamp: '2026-11-24T00:00:00Z' },
    ];

    const rows = buildOverviewRows(modelRefs, deletingSubs, deletingPolicies);
    const granite = rows.find((r) => r.id === 'granite-3-8b-instruct');
    expect(granite?.subscriptions[0].deletionTimestamp).toBe('2026-11-23T00:00:00Z');
    expect(granite?.authPolicies[0].deletionTimestamp).toBe('2026-11-24T00:00:00Z');
  });

  it('should match models by namespace and name', () => {
    const otherNsSubs: MaaSSubscription[] = [
      {
        name: 'other-sub',
        namespace: 'maas-system',
        owner: { groups: [] },
        modelRefs: [
          {
            name: 'granite-3-8b-instruct',
            namespace: 'other-ns',
            tokenRateLimits: [],
          },
        ],
      },
    ];
    const rows = buildOverviewRows(modelRefs, otherNsSubs, []);
    const granite = rows.find((r) => r.id === 'granite-3-8b-instruct');
    expect(granite?.subscriptions).toEqual([]);
  });
});

describe('buildOverviewGroups', () => {
  it('should produce one row per group sorted by name', () => {
    const multiGroupSubs: MaaSSubscription[] = [
      {
        ...subscriptions[0],
        owner: { groups: [{ name: 'zeta-users' }, { name: 'alpha-users' }] },
      },
    ];
    const groups = buildOverviewGroups(multiGroupSubs, []);
    expect(groups.map((g) => g.name)).toEqual(['alpha-users', 'zeta-users']);
  });

  it('should attach subscriptions and policies to their groups', () => {
    const groups = buildOverviewGroups(subscriptions, policies);
    expect(groups).toHaveLength(1);
    expect(groups[0].name).toBe('premium-users');
    expect(groups[0].subscriptions.map((s) => s.name)).toEqual(['premium-team-sub']);
    expect(groups[0].subscriptions[0].modelRefs).toHaveLength(2);
    expect(groups[0].authPolicies.map((p) => p.name)).toEqual(['premium-team-sub-policy']);
    expect(groups[0].authPolicies[0].modelRefs).toEqual(policies[0].modelRefs);
  });

  it('should give group model refs the registered model name and description', () => {
    const groups = buildOverviewGroups(subscriptions, policies, modelRefs);
    const expectedRefs = [
      expect.objectContaining({
        name: 'granite-3-8b-instruct',
        displayName: 'Granite 3 8B Instruct',
        description: 'IBM Granite model',
      }),
      expect.objectContaining({ name: 'flan-t5-small', displayName: 'Flan T5 Small' }),
    ];
    expect(groups[0].subscriptions[0].modelRefs).toEqual(expectedRefs);
    expect(groups[0].authPolicies[0].modelRefs).toEqual(expectedRefs);
  });

  it('should keep a model ref label that the reference already carries', () => {
    const labelledSubs: MaaSSubscription[] = [
      {
        ...subscriptions[0],
        modelRefs: [
          {
            ...subscriptions[0].modelRefs[0],
            displayName: 'Custom Granite',
            description: 'Custom description',
          },
        ],
      },
    ];
    const groups = buildOverviewGroups(labelledSubs, [], modelRefs);
    expect(groups[0].subscriptions[0].modelRefs[0]).toEqual(
      expect.objectContaining({
        displayName: 'Custom Granite',
        description: 'Custom description',
      }),
    );
  });

  it('should keep the registered metadata searchable when the reference supplies its own', () => {
    const labelledSubs: MaaSSubscription[] = [
      {
        ...subscriptions[0],
        modelRefs: [
          {
            ...subscriptions[0].modelRefs[0],
            displayName: 'Custom Granite',
            description: 'Custom description',
          },
        ],
      },
    ];
    const groups = buildOverviewGroups(labelledSubs, [], modelRefs);
    expect(groups[0].subscriptions[0].modelRefs[0]).toEqual(
      expect.objectContaining({
        displayName: 'Custom Granite',
        description: 'Custom description',
        searchAliases: ['Granite 3 8B Instruct', 'IBM Granite model'],
      }),
    );
  });

  it('should not add search aliases when the reference omits its own metadata', () => {
    const groups = buildOverviewGroups(subscriptions, [], modelRefs);
    expect(groups[0].subscriptions[0].modelRefs[0]).not.toHaveProperty('searchAliases');
  });

  it('should return an empty array when no groups exist', () => {
    const noGroupSubs: MaaSSubscription[] = [{ ...subscriptions[0], owner: { groups: [] } }];
    expect(buildOverviewGroups(noGroupSubs, [])).toEqual([]);
  });
});
