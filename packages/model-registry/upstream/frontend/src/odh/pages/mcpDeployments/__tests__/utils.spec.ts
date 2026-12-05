import {
  McpConditionType,
  McpConditionStatus,
  McpAcceptedReason,
  McpReadyReason,
  McpDeploymentCondition,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getCondition,
  isConditionTrue,
  getConnectionUrl,
  getDeploymentDisplayName,
  getReadyCondition,
  isMcpServerRunning,
  getMcpServerSortKey,
  getRegisteredVersionSortKey,
  getStatusInfo,
  getStatusSortWeight,
  getUnavailableGraceEnd,
  MCP_UNAVAILABLE_GRACE,
} from '~/odh/pages/mcpDeployments/utils';
import {
  createMockDeployment,
  createReadyConditions,
  createInitializingConditions,
  createFailedConditions,
} from './mcpDeploymentTestUtils';

describe('getCondition', () => {
  it('should return matching condition or undefined', () => {
    const conditions = createReadyConditions();
    expect(getCondition(conditions, McpConditionType.READY)).toBeDefined();
    expect(getCondition([], McpConditionType.READY)).toBeUndefined();
  });
});

describe('isConditionTrue', () => {
  it('should return true when condition status is True', () => {
    const condition: McpDeploymentCondition = {
      type: McpConditionType.READY,
      status: McpConditionStatus.TRUE,
    };
    expect(isConditionTrue(condition)).toBe(true);
  });

  it('should return false when condition status is False', () => {
    const condition: McpDeploymentCondition = {
      type: McpConditionType.READY,
      status: McpConditionStatus.FALSE,
    };
    expect(isConditionTrue(condition)).toBe(false);
  });

  it('should return false when condition is undefined', () => {
    expect(isConditionTrue(undefined)).toBe(false);
  });
});

describe('getDeploymentDisplayName', () => {
  it('should return displayName when set', () => {
    const deployment = createMockDeployment({
      displayName: 'My Kubernetes Server',
    });
    expect(getDeploymentDisplayName(deployment)).toBe('My Kubernetes Server');
  });

  it('should fall back to name when displayName is not set', () => {
    const deployment = createMockDeployment({ name: 'kubernetes-mcp' });
    expect(getDeploymentDisplayName(deployment)).toBe('kubernetes-mcp');
  });

  it('should fall back to name when displayName is empty string', () => {
    const deployment = createMockDeployment({
      displayName: '',
      name: 'kubernetes-mcp',
    });
    expect(getDeploymentDisplayName(deployment)).toBe('kubernetes-mcp');
  });
});

describe('getConnectionUrl', () => {
  it('should return address URL when Ready condition is True', () => {
    const deployment = createMockDeployment({
      conditions: createReadyConditions(),
      address: { url: 'https://kubernetes-mcp.example.com:8080' },
    });
    expect(getConnectionUrl(deployment)).toBe('https://kubernetes-mcp.example.com:8080');
  });

  it('should return undefined when no address URL is set', () => {
    const deployment = createMockDeployment({
      conditions: createReadyConditions(),
    });
    expect(getConnectionUrl(deployment)).toBeUndefined();
  });

  it('should return undefined when Ready condition is not True', () => {
    expect(
      getConnectionUrl(
        createMockDeployment({
          conditions: createFailedConditions(),
          address: { url: 'https://stale-url.example.com:8080' },
        }),
      ),
    ).toBeUndefined();
    expect(getConnectionUrl(createMockDeployment({ conditions: [] }))).toBeUndefined();
  });
});

describe('getStatusInfo', () => {
  it('should return Available for Ready=True', () => {
    const result = getStatusInfo(createReadyConditions());
    expect(result.label).toBe('Available');
    expect(result.status).toBe('success');
  });

  it('should say the handshake was not verified when the operator skipped it for authentication', () => {
    const conditions: McpDeploymentCondition[] = [
      { type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE },
      {
        type: McpConditionType.AVAILABLE,
        status: McpConditionStatus.TRUE,
        reason: 'Available',
        message: 'MCP server is ready (1 of 1 instances healthy)',
      },
      {
        type: McpConditionType.VERIFIED,
        status: McpConditionStatus.TRUE,
        reason: 'AuthSkipped',
        message: 'Endpoint reachable but MCP protocol not verified: requires authentication',
      },
    ];

    expect(getStatusInfo(conditions)).toEqual({
      label: 'Available, not verified',
      status: 'neutral',
      popoverBody: 'Endpoint reachable but MCP protocol not verified: requires authentication',
    });
    // The server is up, so it still counts as running and its address is still offered.
    expect(isMcpServerRunning(conditions)).toBe(true);
    expect(
      getConnectionUrl(createMockDeployment({ conditions, address: { url: 'http://mcp:8080' } })),
    ).toBe('http://mcp:8080');
  });

  it('should return Initializing for Ready=False with Initializing reason', () => {
    const result = getStatusInfo(createInitializingConditions());
    expect(result.label).toBe('Initializing');
    expect(result.status).toBe('info');
  });

  it('should return Unavailable for Ready=False with DeploymentUnavailable reason', () => {
    const result = getStatusInfo(createFailedConditions());
    expect(result.label).toBe('Unavailable');
    expect(result.status).toBe('danger');
  });

  it('should return Configuration invalid for Accepted=False with Invalid reason', () => {
    const conditions: McpDeploymentCondition[] = [
      {
        type: McpConditionType.ACCEPTED,
        status: McpConditionStatus.FALSE,
        reason: McpAcceptedReason.INVALID,
        message: 'Invalid port configuration.',
      },
    ];
    const result = getStatusInfo(conditions);
    expect(result.label).toBe('Configuration invalid');
    expect(result.status).toBe('danger');
    expect(result.popoverBody).toBe('Invalid port configuration.');
  });

  it('should return Configuration invalid for Ready=False with ConfigurationInvalid reason', () => {
    const conditions: McpDeploymentCondition[] = [
      {
        type: McpConditionType.ACCEPTED,
        status: McpConditionStatus.TRUE,
        reason: McpAcceptedReason.VALID,
      },
      {
        type: McpConditionType.READY,
        status: McpConditionStatus.FALSE,
        reason: McpReadyReason.CONFIGURATION_INVALID,
        message: 'Container image pull failed.',
      },
    ];
    const result = getStatusInfo(conditions);
    expect(result.label).toBe('Configuration invalid');
    expect(result.status).toBe('danger');
    expect(result.popoverBody).toBe('Container image pull failed.');
  });

  it('should return Scaled to zero for Ready=True with ScaledToZero reason', () => {
    const conditions: McpDeploymentCondition[] = [
      {
        type: McpConditionType.ACCEPTED,
        status: McpConditionStatus.TRUE,
        reason: McpAcceptedReason.VALID,
      },
      {
        type: McpConditionType.READY,
        status: McpConditionStatus.TRUE,
        reason: McpReadyReason.SCALED_TO_ZERO,
        message: 'Server is ready (scaled to 0 replicas)',
      },
    ];
    const result = getStatusInfo(conditions);
    expect(result.label).toBe('Scaled to zero');
    expect(result.status).toBe('info');
  });

  it('should return Pending when there are no conditions', () => {
    const result = getStatusInfo([]);
    expect(result.label).toBe('Pending');
    expect(result.status).toBe('info');
  });

  it('should return Not ready for unknown Ready=False reason', () => {
    const conditions: McpDeploymentCondition[] = [
      {
        type: McpConditionType.READY,
        status: McpConditionStatus.FALSE,
        reason: 'SomeOtherReason',
        message: 'Something happened.',
      },
    ];
    const result = getStatusInfo(conditions);
    expect(result.label).toBe('Not ready');
    expect(result.status).toBe('warning');
    expect(result.popoverBody).toBe('Something happened.');
  });

  it('should prioritize Accepted=False over Ready condition', () => {
    const conditions: McpDeploymentCondition[] = [
      {
        type: McpConditionType.ACCEPTED,
        status: McpConditionStatus.FALSE,
        reason: McpAcceptedReason.INVALID,
        message: 'Bad config.',
      },
      {
        type: McpConditionType.READY,
        status: McpConditionStatus.FALSE,
        reason: McpReadyReason.DEPLOYMENT_UNAVAILABLE,
        message: 'Deploy failed.',
      },
    ];
    const result = getStatusInfo(conditions);
    expect(result.label).toBe('Configuration invalid');
    expect(result.popoverBody).toBe('Bad config.');
  });
});

describe('unavailable grace period', () => {
  const TRANSITION = '2026-11-30T10:00:00Z';
  const transitionAt = Date.parse(TRANSITION);
  const CREATED = '2026-11-30T09:00:00Z';
  const accepted: McpDeploymentCondition = {
    type: McpConditionType.ACCEPTED,
    status: McpConditionStatus.TRUE,
    reason: McpAcceptedReason.VALID,
  };
  const unavailable = (
    overrides: Partial<McpDeploymentCondition> = {},
  ): McpDeploymentCondition[] => [
    accepted,
    {
      type: McpConditionType.AVAILABLE,
      status: McpConditionStatus.FALSE,
      reason: McpReadyReason.WORKLOAD_UNAVAILABLE,
      message: 'No healthy instances (0 of 1 ready)',
      lastTransitionTime: TRANSITION,
      ...overrides,
    },
    { type: McpConditionType.VERIFIED, status: McpConditionStatus.UNKNOWN, reason: 'NotVerified' },
  ];

  describe('getUnavailableGraceEnd', () => {
    it("should measure from the condition's own transition time", () => {
      expect(getUnavailableGraceEnd(unavailable(), CREATED)).toBe(
        transitionAt + MCP_UNAVAILABLE_GRACE,
      );
    });

    it('should fall back to the creation time when the condition has no transition time', () => {
      expect(getUnavailableGraceEnd(unavailable({ lastTransitionTime: undefined }), CREATED)).toBe(
        Date.parse(CREATED) + MCP_UNAVAILABLE_GRACE,
      );
      expect(
        getUnavailableGraceEnd(unavailable({ lastTransitionTime: 'not a date' }), CREATED),
      ).toBe(Date.parse(CREATED) + MCP_UNAVAILABLE_GRACE);
    });

    it('should return undefined when there is no time to measure from', () => {
      expect(
        getUnavailableGraceEnd(unavailable({ lastTransitionTime: undefined })),
      ).toBeUndefined();
      expect(
        getUnavailableGraceEnd(unavailable({ lastTransitionTime: undefined }), 'not a date'),
      ).toBeUndefined();
    });

    it.each([
      McpReadyReason.WORKLOAD_UNAVAILABLE,
      McpReadyReason.DEPLOYMENT_UNAVAILABLE,
      McpReadyReason.SERVICE_UNAVAILABLE,
    ])('should apply to a v1alpha1 Ready condition with reason %s', (reason) => {
      expect(
        getUnavailableGraceEnd([
          accepted,
          {
            type: McpConditionType.READY,
            status: McpConditionStatus.FALSE,
            reason,
            lastTransitionTime: TRANSITION,
          },
        ]),
      ).toBe(transitionAt + MCP_UNAVAILABLE_GRACE);
    });

    it('should return undefined for any state other than unavailable', () => {
      expect(getUnavailableGraceEnd([], CREATED)).toBeUndefined();
      expect(getUnavailableGraceEnd(createReadyConditions(), CREATED)).toBeUndefined();
      expect(getUnavailableGraceEnd(createInitializingConditions(), CREATED)).toBeUndefined();
      expect(
        getUnavailableGraceEnd(
          unavailable({ reason: McpReadyReason.CONFIGURATION_INVALID }),
          CREATED,
        ),
      ).toBeUndefined();
      expect(
        getUnavailableGraceEnd(unavailable({ reason: 'SomeOtherReason' }), CREATED),
      ).toBeUndefined();
      // A handshake that failed is not a pod that is still starting.
      expect(
        getUnavailableGraceEnd(
          [
            accepted,
            {
              type: McpConditionType.AVAILABLE,
              status: McpConditionStatus.TRUE,
              lastTransitionTime: TRANSITION,
            },
            {
              type: McpConditionType.VERIFIED,
              status: McpConditionStatus.FALSE,
              lastTransitionTime: TRANSITION,
            },
          ],
          CREATED,
        ),
      ).toBeUndefined();
    });

    it('should return undefined when the configuration was rejected', () => {
      const [, ...rest] = unavailable();
      expect(
        getUnavailableGraceEnd(
          [
            { ...accepted, status: McpConditionStatus.FALSE, reason: McpAcceptedReason.INVALID },
            ...rest,
          ],
          CREATED,
        ),
      ).toBeUndefined();
    });
  });

  describe('getStatusInfo', () => {
    it("should show Initializing with the operator's message within the grace period", () => {
      expect(getStatusInfo(unavailable(), { now: transitionAt })).toEqual({
        label: 'Initializing',
        status: 'info',
        popoverBody: 'No healthy instances (0 of 1 ready)',
      });
      expect(
        getStatusInfo(unavailable(), { now: transitionAt + MCP_UNAVAILABLE_GRACE - 1 }).label,
      ).toBe('Initializing');
    });

    it('should use the starting text when the operator gives no message', () => {
      expect(
        getStatusInfo(unavailable({ message: undefined }), { now: transitionAt }).popoverBody,
      ).toBe('This MCP server is starting up and will be available shortly.');
    });

    it('should show Unavailable once the grace period ends', () => {
      const expected = {
        label: 'Unavailable',
        status: 'danger',
        popoverBody: 'No healthy instances (0 of 1 ready)',
      };
      expect(getStatusInfo(unavailable(), { now: transitionAt + MCP_UNAVAILABLE_GRACE })).toEqual(
        expected,
      );
      expect(getStatusInfo(unavailable(), { now: transitionAt + 3600000 })).toEqual(expected);
    });

    it('should measure from the transition time, not the creation time, for a server restarted long after it was created', () => {
      expect(
        getStatusInfo(unavailable(), { creationTimestamp: CREATED, now: transitionAt + 1000 })
          .label,
      ).toBe('Initializing');
    });

    it('should measure from the creation time when the condition has no transition time', () => {
      const conditions = unavailable({ lastTransitionTime: undefined });
      const createdAt = Date.parse(CREATED);
      expect(
        getStatusInfo(conditions, { creationTimestamp: CREATED, now: createdAt + 1000 }).label,
      ).toBe('Initializing');
      expect(
        getStatusInfo(conditions, {
          creationTimestamp: CREATED,
          now: createdAt + MCP_UNAVAILABLE_GRACE,
        }).label,
      ).toBe('Unavailable');
    });

    it('should show Unavailable at once when there is no time to measure from', () => {
      expect(
        getStatusInfo(unavailable({ lastTransitionTime: undefined }), { now: transitionAt }).label,
      ).toBe('Unavailable');
    });

    it('should not delay any other status', () => {
      const timing = { creationTimestamp: TRANSITION, now: transitionAt };
      expect(
        getStatusInfo(unavailable({ reason: McpReadyReason.CONFIGURATION_INVALID }), timing).label,
      ).toBe('Configuration invalid');
      expect(getStatusInfo(unavailable({ reason: 'SomeOtherReason' }), timing).label).toBe(
        'Not ready',
      );
      expect(
        getStatusInfo(
          [
            { ...accepted, status: McpConditionStatus.FALSE, message: 'Bad config.' },
            ...unavailable().slice(1),
          ],
          timing,
        ).label,
      ).toBe('Configuration invalid');
    });
  });

  describe('getStatusSortWeight', () => {
    it('should sort a server by the status it shows', () => {
      expect(getStatusSortWeight(unavailable(), { now: transitionAt })).toBe(2);
      expect(
        getStatusSortWeight(unavailable(), { now: transitionAt + MCP_UNAVAILABLE_GRACE }),
      ).toBe(0);
    });
  });
});

describe('getMcpServerSortKey', () => {
  it('should prefer the resolved registry display name', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
      registryServerDisplayName: 'Kubernetes MCP',
      serverName: 'should-be-ignored',
    });
    expect(getMcpServerSortKey(deployment)).toBe('Kubernetes MCP');
  });

  it('should fall back to the raw registry server name when no display name is resolved', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
    });
    expect(getMcpServerSortKey(deployment)).toBe('io.github.example/kubernetes-mcp');
  });

  it('should fall back to the catalog serverName when no registry server is set', () => {
    const deployment = createMockDeployment({ serverName: 'kubernetes-mcp-server' });
    expect(getMcpServerSortKey(deployment)).toBe('kubernetes-mcp-server');
  });

  it('should return an empty string when neither registry nor catalog server is set', () => {
    expect(getMcpServerSortKey(createMockDeployment())).toBe('');
  });
});

describe('getRegisteredVersionSortKey', () => {
  it('should return the registry version when a registry server is set', () => {
    const deployment = createMockDeployment({
      registryServer: 'io.github.example/kubernetes-mcp',
      registryVersion: '1.0.0',
    });
    expect(getRegisteredVersionSortKey(deployment)).toBe('1.0.0');
  });

  it('should return an empty string for a catalog-sourced deployment', () => {
    const deployment = createMockDeployment({ serverName: 'kubernetes-mcp-server' });
    expect(getRegisteredVersionSortKey(deployment)).toBe('');
  });

  it('should return an empty string when neither registry nor catalog server is set', () => {
    expect(getRegisteredVersionSortKey(createMockDeployment())).toBe('');
  });
});

describe('getStatusSortWeight', () => {
  it('should give lowest weight (first) to danger statuses', () => {
    expect(getStatusSortWeight(createFailedConditions())).toBe(0);
  });

  it('should give highest weight (last) to success statuses', () => {
    expect(getStatusSortWeight(createReadyConditions())).toBe(3);
  });

  it('should place info statuses in the middle', () => {
    expect(getStatusSortWeight(createInitializingConditions())).toBe(2);
  });
});

describe('v1beta1 Available and Verified conditions', () => {
  const accepted: McpDeploymentCondition = {
    type: McpConditionType.ACCEPTED,
    status: McpConditionStatus.TRUE,
    reason: McpAcceptedReason.VALID,
  };
  const available = (
    status: McpConditionStatus,
    reason: string,
    message?: string,
  ): McpDeploymentCondition => ({ type: McpConditionType.AVAILABLE, status, reason, message });
  const verified = (status: string, reason: string, message?: string): McpDeploymentCondition => ({
    type: McpConditionType.VERIFIED,
    status,
    reason,
    message,
  });

  it('should report Available with a connection URL when the server is available and verified', () => {
    const conditions = [
      accepted,
      available(
        McpConditionStatus.TRUE,
        'Available',
        'MCP server is ready (1 of 1 instances healthy)',
      ),
      verified('True', 'Verified'),
    ];
    expect(getStatusInfo(conditions)).toEqual({
      label: 'Available',
      status: 'success',
      popoverBody: 'MCP server is ready (1 of 1 instances healthy)',
    });
    expect(
      getConnectionUrl(
        createMockDeployment({ conditions, address: { url: 'http://ocp.example.svc:8080/mcp' } }),
      ),
    ).toBe('http://ocp.example.svc:8080/mcp');
  });

  it('should report Unavailable without a connection URL when the workload is unavailable', () => {
    const conditions = [
      accepted,
      available(
        McpConditionStatus.FALSE,
        McpReadyReason.WORKLOAD_UNAVAILABLE,
        'No healthy instances',
      ),
      verified('Unknown', 'NotVerified'),
    ];
    expect(getStatusInfo(conditions)).toEqual({
      label: 'Unavailable',
      status: 'danger',
      popoverBody: 'No healthy instances',
    });
    expect(
      getConnectionUrl(
        createMockDeployment({ conditions, address: { url: 'http://ocp.example.svc:8080/mcp' } }),
      ),
    ).toBeUndefined();
  });

  it('should report Configuration invalid from the Available condition', () => {
    expect(
      getStatusInfo([
        accepted,
        available(McpConditionStatus.FALSE, McpReadyReason.CONFIGURATION_INVALID),
      ]).label,
    ).toBe('Configuration invalid');
  });

  it('should report Not ready when the MCP handshake fails', () => {
    const ready = getReadyCondition([
      accepted,
      available(McpConditionStatus.TRUE, 'Available'),
      verified('False', 'EndpointUnavailable', 'Handshake failed'),
    ]);
    expect(ready).toEqual(
      expect.objectContaining({
        type: McpConditionType.READY,
        status: McpConditionStatus.FALSE,
        reason: McpReadyReason.MCP_ENDPOINT_UNAVAILABLE,
        message: 'Handshake failed',
      }),
    );
    expect(getStatusInfo([accepted, ready as McpDeploymentCondition]).label).toBe('Not ready');
  });

  it('should keep the workload reason while the handshake has not been attempted', () => {
    const conditions = [
      accepted,
      available(McpConditionStatus.TRUE, McpReadyReason.SCALED_TO_ZERO, 'Scaled to zero'),
      verified('Unknown', 'NotVerified'),
    ];
    expect(getStatusInfo(conditions).label).toBe('Scaled to zero');
  });

  it('should report Scaled to zero, with no connection URL, when a handshake from before the scale-down is left over', () => {
    const conditions = [
      accepted,
      available(McpConditionStatus.TRUE, McpReadyReason.SCALED_TO_ZERO, 'Scaled to zero'),
      verified('True', 'Verified', 'MCP handshake succeeded'),
    ];
    expect(getReadyCondition(conditions)).toEqual(
      expect.objectContaining({
        type: McpConditionType.READY,
        status: McpConditionStatus.TRUE,
        reason: McpReadyReason.SCALED_TO_ZERO,
        message: 'Scaled to zero',
      }),
    );
    expect(getStatusInfo(conditions)).toEqual({
      label: 'Scaled to zero',
      status: 'info',
      popoverBody: 'Scaled to zero',
    });
    expect(isMcpServerRunning(conditions)).toBe(false);
    expect(
      getConnectionUrl(
        createMockDeployment({ conditions, address: { url: 'http://ocp.example.svc:8080/mcp' } }),
      ),
    ).toBeUndefined();
  });

  it.each([
    ['skipped for authentication', verified('True', 'AuthSkipped', 'Requires authentication')],
    ['failed', verified('False', 'EndpointUnavailable', 'Handshake failed')],
  ])('should report Scaled to zero when the left-over handshake %s', (_what, leftOver) => {
    const conditions = [
      accepted,
      available(McpConditionStatus.TRUE, McpReadyReason.SCALED_TO_ZERO, 'Scaled to zero'),
      leftOver,
    ];
    expect(getStatusInfo(conditions).label).toBe('Scaled to zero');
    expect(isMcpServerRunning(conditions)).toBe(false);
  });

  it('should offer no connection URL for a v1alpha1 server scaled to zero', () => {
    const conditions = [
      accepted,
      {
        type: McpConditionType.READY,
        status: McpConditionStatus.TRUE,
        reason: McpReadyReason.SCALED_TO_ZERO,
      },
    ];
    expect(
      getConnectionUrl(createMockDeployment({ conditions, address: { url: 'http://mcp:8080' } })),
    ).toBeUndefined();
  });

  it('should report Initializing while the workload is available and the handshake is not in yet', () => {
    const pending = [accepted, available(McpConditionStatus.TRUE, 'Available')];
    expect(getReadyCondition(pending)).toEqual(
      expect.objectContaining({
        type: McpConditionType.READY,
        status: McpConditionStatus.FALSE,
        reason: McpReadyReason.INITIALIZING,
      }),
    );
    expect(getStatusInfo(pending).label).toBe('Initializing');
    expect(getStatusInfo([...pending, verified('Unknown', 'NotVerified')]).label).toBe(
      'Initializing',
    );
    // No connection URL is offered for a server that hasn't answered the handshake.
    expect(
      getConnectionUrl(
        createMockDeployment({
          conditions: pending,
          address: { url: 'http://ocp.example.svc:8080/mcp' },
        }),
      ),
    ).toBeUndefined();
  });

  it('should report Available once the handshake is verified', () => {
    expect(
      getStatusInfo([
        accepted,
        available(McpConditionStatus.TRUE, 'Available'),
        verified('True', 'Verified'),
      ]).label,
    ).toBe('Available');
  });

  it('should prefer a v1alpha1 Ready condition when one is present', () => {
    const conditions = [
      ...createReadyConditions(),
      available(McpConditionStatus.FALSE, McpReadyReason.WORKLOAD_UNAVAILABLE),
    ];
    expect(getReadyCondition(conditions)).toBe(
      conditions.find((c) => c.type === McpConditionType.READY),
    );
  });

  it('should return no Ready condition when neither Available nor Verified is reported', () => {
    expect(getReadyCondition([accepted])).toBeUndefined();
  });
});

describe('isMcpServerRunning', () => {
  const accepted = { type: McpConditionType.ACCEPTED, status: McpConditionStatus.TRUE };
  const condition = (type: McpConditionType, status: string, reason?: string) => ({
    type,
    status,
    reason,
  });
  const { AVAILABLE, VERIFIED, READY } = McpConditionType;

  it.each([
    ['nothing reported yet', [accepted], false],
    ['available, handshake not in yet', [accepted, condition(AVAILABLE, 'True')], false],
    [
      'available, handshake unknown',
      [accepted, condition(AVAILABLE, 'True'), condition(VERIFIED, 'Unknown')],
      false,
    ],
    [
      'available, handshake failed',
      [accepted, condition(AVAILABLE, 'True'), condition(VERIFIED, 'False')],
      false,
    ],
    [
      'available and verified',
      [accepted, condition(AVAILABLE, 'True'), condition(VERIFIED, 'True')],
      true,
    ],
    [
      'not available',
      [accepted, condition(AVAILABLE, 'False'), condition(VERIFIED, 'True')],
      false,
    ],
    [
      'scaled to zero, verified before the scale-down',
      [
        accepted,
        condition(AVAILABLE, 'True', McpReadyReason.SCALED_TO_ZERO),
        condition(VERIFIED, 'True'),
      ],
      false,
    ],
    [
      'scaled to zero',
      [accepted, condition(AVAILABLE, 'True', McpReadyReason.SCALED_TO_ZERO)],
      false,
    ],
    ['v1alpha1 Ready', [accepted, condition(READY, 'True')], true],
    ['v1alpha1 not Ready', [accepted, condition(READY, 'False')], false],
  ])('should say %s', (_label, conditions, expected) => {
    expect(isMcpServerRunning(conditions)).toBe(expected);
  });
});
