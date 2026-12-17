import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
} from '~/__mocks__/mockMcpDeployReadiness';
import { McpDeployForbidden, McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';
import {
  canDeployWithGateway,
  chooseGateway,
  findGateway,
  getBlockedGatewayText,
  getGatewayAnnouncement,
  getGatewayKey,
  getGatewayOptionDescription,
  getGatewayRef,
  getGatewayState,
  isGatewayRequired,
  isGatewaySetupMissing,
  McpGatewayState,
  reconcileGatewayChoice,
} from '~/odh/components/mcpDeployGateway/utils';
import {
  McpGatewayBlockedReasonType,
  McpGatewayStateType,
} from '~/odh/components/mcpDeployGateway/const';

const teamA = mockMcpGatewayListener({ name: 'team-a', hostname: '*.a.mcp.local' });
const teamB = mockMcpGatewayListener({ name: 'team-b', hostname: '*.b.mcp.local' });

const first = mockMcpAvailableGateway({ extensionName: 'first', gatewayName: 'first-gateway' });
const second = mockMcpAvailableGateway({ extensionName: 'second', gatewayName: 'second-gateway' });
const shared = mockMcpAvailableGateway({
  extensionName: 'shared',
  gatewayName: 'shared-gateway',
  listeners: [teamA, teamB],
});

const firstSelection = {
  extensionName: 'first',
  extensionNamespace: 'mcp-system',
  listener: 'mcps',
};
const sharedSelection = { extensionName: 'shared', extensionNamespace: 'mcp-system' };

const loaded = (readiness = mockMcpGatedDeployReadiness()) => ({ readiness, loaded: true });

const noConfigMaps = "You don't have permission to create ConfigMaps in this project.";
const forbidden: McpDeployForbidden = {
  forbidden: true,
  message: noConfigMaps,
  missingPermission: { verb: 'create', resource: 'configmaps' },
};

describe('getGatewayState', () => {
  it('should not apply when there is nothing to check', () => {
    expect(getGatewayState(undefined, {})).toEqual({ type: McpGatewayStateType.NOT_APPLICABLE });
  });

  it('should not apply to an image that needs no gateway', () => {
    expect(getGatewayState(loaded(mockMcpDeployReadiness()), {})).toEqual({
      type: McpGatewayStateType.NOT_APPLICABLE,
    });
  });

  it('should be checking until an answer is loaded', () => {
    expect(getGatewayState({ readiness: null, loaded: false }, {})).toEqual({
      type: McpGatewayStateType.CHECKING,
      isGatewayExpected: false,
    });
    expect(getGatewayState({ readiness: null, loaded: true }, {}, true)).toEqual({
      type: McpGatewayStateType.CHECKING,
      isGatewayExpected: true,
    });
  });

  it('should be blocked as forbidden with the message of the BFF when it names the permission', () => {
    expect(getGatewayState({ readiness: forbidden, loaded: true }, {})).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.FORBIDDEN, message: noConfigMaps },
    });
  });

  it('should be blocked as forbidden without a message when the BFF names no permission', () => {
    expect(
      getGatewayState(
        { readiness: { forbidden: true, message: 'Access forbidden' }, loaded: true },
        {},
      ),
    ).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.FORBIDDEN, message: undefined },
    });
  });

  it('should stay forbidden when a later check fails', () => {
    expect(
      getGatewayState({ readiness: forbidden, loaded: true, error: new Error('x') }, {}),
    ).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.FORBIDDEN, message: noConfigMaps },
    });
  });

  it('should be blocked when the first check fails', () => {
    expect(getGatewayState({ readiness: null, loaded: false, error: new Error('x') }, {})).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
    });
  });

  it('should be blocked when the first check fails, whatever was selected before', () => {
    expect(
      getGatewayState(
        { readiness: null, loaded: false, error: new Error('x') },
        { selection: firstSelection },
      ),
    ).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
    });
  });

  it('should keep offering the gateways with the selection, marked as failed, when a later check fails', () => {
    expect(
      getGatewayState(
        { ...loaded(mockMcpGatedDeployReadiness([first, shared])), error: new Error('x') },
        { selection: firstSelection },
      ),
    ).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first, shared],
      selection: firstSelection,
      isCheckFailed: true,
    });
  });

  it('should still report a selection as lost when a later check fails', () => {
    expect(
      getGatewayState(
        { ...loaded(mockMcpGatedDeployReadiness([second, shared])), error: new Error('x') },
        { lost: 'gateway' },
      ),
    ).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [second, shared],
      lost: 'gateway',
      isCheckFailed: true,
    });
  });

  it('should still not apply to an image that needs no gateway when a later check fails', () => {
    expect(
      getGatewayState({ ...loaded(mockMcpDeployReadiness()), error: new Error('x') }, {}),
    ).toEqual({ type: McpGatewayStateType.NOT_APPLICABLE });
  });

  it.each(Object.values(McpDeployReadinessReason))(
    'should stay blocked as unavailable for %s when a later check fails',
    (reason) => {
      const readiness = mockMcpDeployReadiness({
        gatewayRequired: true,
        deployable: false,
        reason,
      });
      expect(getGatewayState({ ...loaded(readiness), error: new Error('x') }, {})).toEqual({
        type: McpGatewayStateType.BLOCKED,
        reason: { type: McpGatewayBlockedReasonType.UNAVAILABLE, reason },
      });
    },
  );

  it.each(Object.values(McpDeployReadinessReason))(
    'should be blocked as unavailable for %s',
    (reason) => {
      expect(
        getGatewayState(
          loaded(mockMcpDeployReadiness({ gatewayRequired: true, deployable: false, reason })),
          {},
        ),
      ).toEqual({
        type: McpGatewayStateType.BLOCKED,
        reason: { type: McpGatewayBlockedReasonType.UNAVAILABLE, reason },
      });
    },
  );

  it.each([
    [
      'a reason this UI does not know',
      '{"gatewayRequired":true,"deployable":false,"reason":"NEW"}',
    ],
    ['no reason', '{"gatewayRequired":true,"deployable":false}'],
  ])('should be blocked as unavailable with a general reason for %s', (_name, body) => {
    expect(getGatewayState(loaded(JSON.parse(body)), {})).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: {
        type: McpGatewayBlockedReasonType.UNAVAILABLE,
        reason: McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE,
      },
    });
  });

  it('should be blocked as unavailable when a deployable answer lists no gateway', () => {
    expect(getGatewayState(loaded(mockMcpGatedDeployReadiness([])), {})).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: {
        type: McpGatewayBlockedReasonType.UNAVAILABLE,
        reason: McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE,
      },
    });
  });

  it('should offer the gateways with the choice brought in line with them', () => {
    expect(getGatewayState(loaded(mockMcpGatedDeployReadiness([first])), {})).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first],
      selection: firstSelection,
    });
    expect(
      getGatewayState(loaded(mockMcpGatedDeployReadiness([second, shared])), {
        selection: firstSelection,
      }),
    ).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [second, shared],
      lost: 'gateway',
    });
  });
});

describe('reconcileGatewayChoice', () => {
  describe('when nothing was chosen and nothing was lost', () => {
    it('should select the only gateway and its only listener', () => {
      expect(reconcileGatewayChoice({}, [first])).toEqual({ selection: firstSelection });
    });

    it('should select the only gateway and leave the choice among its listeners open', () => {
      expect(reconcileGatewayChoice({}, [shared])).toEqual({ selection: sharedSelection });
    });

    it('should select nothing among several gateways', () => {
      const choice = {};
      expect(reconcileGatewayChoice(choice, [first, second])).toBe(choice);
    });

    it('should select nothing without gateways', () => {
      const choice = {};
      expect(reconcileGatewayChoice(choice, [])).toBe(choice);
    });
  });

  describe('when a gateway was chosen', () => {
    it('should keep the same choice while the gateway and listener are still offered', () => {
      const choice = { selection: firstSelection };
      expect(reconcileGatewayChoice(choice, [first, second])).toBe(choice);
    });

    it('should clear a gateway that is gone and report it as lost', () => {
      expect(reconcileGatewayChoice({ selection: firstSelection }, [second, shared])).toEqual({
        lost: 'gateway',
      });
    });

    it('should not select the only gateway left in place of the one that is gone', () => {
      expect(reconcileGatewayChoice({ selection: firstSelection }, [second])).toEqual({
        lost: 'gateway',
      });
    });

    it('should tell gateways with the same name apart by namespace', () => {
      const elsewhere = mockMcpAvailableGateway({
        extensionName: 'first',
        extensionNamespace: 'other-system',
      });
      expect(reconcileGatewayChoice({ selection: firstSelection }, [elsewhere])).toEqual({
        lost: 'gateway',
      });
    });

    it('should clear a listener that is gone, keep the gateway and report the listener as lost', () => {
      const withoutTeamB = mockMcpAvailableGateway({
        extensionName: 'shared',
        listeners: [teamA, mockMcpGatewayListener({ name: 'team-c' })],
      });
      expect(
        reconcileGatewayChoice({ selection: { ...sharedSelection, listener: 'team-b' } }, [
          withoutTeamB,
        ]),
      ).toEqual({ selection: sharedSelection, lost: 'listener' });
    });

    it('should not select the only listener left in place of the one that is gone', () => {
      const onlyTeamA = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA] });
      expect(
        reconcileGatewayChoice({ selection: { ...sharedSelection, listener: 'team-b' } }, [
          onlyTeamA,
        ]),
      ).toEqual({ selection: sharedSelection, lost: 'listener' });
    });
  });

  describe('when a selection was lost', () => {
    it('should stay lost while the user has not chosen again, whatever is offered', () => {
      const lostGateway = { lost: 'gateway' as const };
      expect(reconcileGatewayChoice(lostGateway, [second])).toBe(lostGateway);
      expect(reconcileGatewayChoice(lostGateway, [first])).toBe(lostGateway);

      const lostListener = { selection: sharedSelection, lost: 'listener' as const };
      expect(reconcileGatewayChoice(lostListener, [shared])).toBe(lostListener);
    });

    it('should report the gateway as lost when it goes after its listener', () => {
      expect(
        reconcileGatewayChoice({ selection: sharedSelection, lost: 'listener' }, [first]),
      ).toEqual({ lost: 'gateway' });
    });
  });
});

describe('chooseGateway', () => {
  it('should take the only listener of the picked gateway', () => {
    expect(
      chooseGateway({ extensionName: 'first', extensionNamespace: 'mcp-system' }, [first, shared]),
    ).toEqual({ selection: firstSelection });
  });

  it('should leave the listener open when the picked gateway has several', () => {
    expect(chooseGateway(sharedSelection, [first, shared])).toEqual({ selection: sharedSelection });
  });

  it('should keep a picked listener', () => {
    const selection = { ...sharedSelection, listener: 'team-b' };
    expect(chooseGateway(selection, [first, shared])).toEqual({ selection });
  });

  it('should settle what was lost', () => {
    expect(chooseGateway(firstSelection, [first]).lost).toBeUndefined();
  });
});

describe('getGatewayRef and canDeployWithGateway', () => {
  it.each<[string, McpGatewayState, boolean]>([
    ['the image needs no gateway', { type: McpGatewayStateType.NOT_APPLICABLE }, true],
    [
      'the check is running',
      { type: McpGatewayStateType.CHECKING, isGatewayExpected: true },
      false,
    ],
    [
      'deploying is blocked',
      {
        type: McpGatewayStateType.BLOCKED,
        reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
      },
      false,
    ],
    [
      'no gateway is selected',
      { type: McpGatewayStateType.SELECTABLE, gateways: [first, shared] },
      false,
    ],
    [
      'no listener is selected',
      { type: McpGatewayStateType.SELECTABLE, gateways: [shared], selection: sharedSelection },
      false,
    ],
    [
      'a selection was lost',
      {
        type: McpGatewayStateType.SELECTABLE,
        gateways: [shared],
        selection: sharedSelection,
        lost: 'listener',
      },
      false,
    ],
  ])('should send no gateway when %s', (_name, state, canDeploy) => {
    expect(getGatewayRef(state)).toBeUndefined();
    expect(canDeployWithGateway(state)).toBe(canDeploy);
  });

  it('should send the selected gateway and listener, and let Deploy go ahead', () => {
    const state: McpGatewayState = {
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first],
      selection: firstSelection,
    };
    expect(getGatewayRef(state)).toEqual({
      extensionName: 'first',
      extensionNamespace: 'mcp-system',
      listener: 'mcps',
    });
    expect(canDeployWithGateway(state)).toBe(true);
  });

  it('should keep the selected gateway and listener, and hold Deploy back, while a later check fails', () => {
    const state: McpGatewayState = {
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first],
      selection: firstSelection,
      isCheckFailed: true,
    };
    expect(getGatewayRef(state)).toEqual({
      extensionName: 'first',
      extensionNamespace: 'mcp-system',
      listener: 'mcps',
    });
    expect(canDeployWithGateway(state)).toBe(false);
  });
});

describe('isGatewayRequired', () => {
  it.each<[McpGatewayState, boolean]>([
    [{ type: McpGatewayStateType.NOT_APPLICABLE }, false],
    [{ type: McpGatewayStateType.CHECKING, isGatewayExpected: true }, false],
    [
      {
        type: McpGatewayStateType.BLOCKED,
        reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
      },
      false,
    ],
    [
      {
        type: McpGatewayStateType.BLOCKED,
        reason: { type: McpGatewayBlockedReasonType.FORBIDDEN },
      },
      true,
    ],
    [
      {
        type: McpGatewayStateType.BLOCKED,
        reason: {
          type: McpGatewayBlockedReasonType.UNAVAILABLE,
          reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
        },
      },
      true,
    ],
    [{ type: McpGatewayStateType.SELECTABLE, gateways: [first] }, true],
  ])('should say for %j whether the image needs a gateway: %s', (state, expected) => {
    expect(isGatewayRequired(state)).toBe(expected);
  });
});

describe('getBlockedGatewayText', () => {
  it.each([
    [
      McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      'No MCP gateway available on this cluster',
      'Contact your administrator to make an MCP gateway available.',
    ],
    [
      McpDeployReadinessReason.NO_WILDCARD_LISTENER,
      'No MCP gateway with a wildcard listener on this cluster',
      'No MCP gateway on this cluster has a listener with a wildcard hostname. Contact your administrator.',
    ],
    [
      McpDeployReadinessReason.OPERATOR_NOT_READY,
      'MCP lifecycle operator is not ready',
      'This is checked again automatically. If it does not change, contact your administrator.',
    ],
    [
      McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE,
      'MCP gateway availability could not be determined',
      'This is checked again automatically. If it does not change, contact your administrator.',
    ],
  ])('should explain %s', (reason, value, helper) => {
    expect(
      getBlockedGatewayText({ type: McpGatewayBlockedReasonType.UNAVAILABLE, reason }, false),
    ).toEqual({
      value,
      helper,
    });
    expect(
      getBlockedGatewayText({ type: McpGatewayBlockedReasonType.UNAVAILABLE, reason }, true),
    ).toEqual({ value, helper });
  });

  it('should explain a failed check', () => {
    expect(
      getBlockedGatewayText({ type: McpGatewayBlockedReasonType.CHECK_FAILED }, false),
    ).toEqual({
      value: 'Unable to check whether this MCP server can be deployed',
      helper:
        'The check is repeated automatically. If it keeps failing, contact your administrator.',
    });
  });

  describe('when the user may not deploy to the project', () => {
    it('should say what is missing in the words of the BFF', () => {
      const message = 'A sentence only the BFF could have written.';
      expect(
        getBlockedGatewayText({ type: McpGatewayBlockedReasonType.FORBIDDEN, message }, false),
      ).toEqual({
        value: 'No permission to deploy in this project',
        helper: `${message} Select another project or contact your administrator.`,
      });
    });

    it.each<[string, string | undefined]>([
      ['names nothing', undefined],
      ['sends an empty message', ''],
    ])('should use a general sentence when the BFF %s', (_name, message) => {
      expect(
        getBlockedGatewayText({ type: McpGatewayBlockedReasonType.FORBIDDEN, message }, false)
          .helper,
      ).toBe(
        "You don't have permission to deploy this MCP server in this project. Select another project or contact your administrator.",
      );
    });

    it('should not suggest another project when the project is fixed', () => {
      expect(
        getBlockedGatewayText(
          { type: McpGatewayBlockedReasonType.FORBIDDEN, message: noConfigMaps },
          true,
        ).helper,
      ).toBe(`${noConfigMaps} Contact your administrator.`);
    });
  });
});

describe('isGatewaySetupMissing', () => {
  it.each([
    [McpDeployReadinessReason.NO_GATEWAY_AVAILABLE, true],
    [McpDeployReadinessReason.NO_WILDCARD_LISTENER, true],
    [McpDeployReadinessReason.OPERATOR_NOT_READY, false],
    [McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE, false],
  ])('should say for %s whether setting up a gateway would help: %s', (reason, expected) => {
    expect(isGatewaySetupMissing({ type: McpGatewayBlockedReasonType.UNAVAILABLE, reason })).toBe(
      expected,
    );
  });

  it.each<[McpGatewayBlockedReasonType.FORBIDDEN | McpGatewayBlockedReasonType.CHECK_FAILED]>([
    [McpGatewayBlockedReasonType.FORBIDDEN],
    [McpGatewayBlockedReasonType.CHECK_FAILED],
  ])('should not apply to %s', (type) => {
    expect(isGatewaySetupMissing({ type })).toBe(false);
  });
});

describe('getGatewayAnnouncement', () => {
  it('should be the reason deploying is blocked and what to do about it', () => {
    const reason = { type: McpGatewayBlockedReasonType.FORBIDDEN, message: noConfigMaps } as const;
    expect(getGatewayAnnouncement({ type: McpGatewayStateType.BLOCKED, reason }, true)).toBe(
      `No permission to deploy in this project. ${noConfigMaps} Contact your administrator.`,
    );
    expect(getGatewayAnnouncement({ type: McpGatewayStateType.BLOCKED, reason }, false)).toBe(
      `No permission to deploy in this project. ${noConfigMaps} Select another project or contact your administrator.`,
    );
  });

  it('should differ for two reasons that have the same advice', () => {
    const announce = (reason: McpDeployReadinessReason) =>
      getGatewayAnnouncement(
        {
          type: McpGatewayStateType.BLOCKED,
          reason: { type: McpGatewayBlockedReasonType.UNAVAILABLE, reason },
        },
        false,
      );

    expect(announce(McpDeployReadinessReason.OPERATOR_NOT_READY)).toBe(
      'MCP lifecycle operator is not ready. This is checked again automatically. If it does not change, contact your administrator.',
    );
    expect(announce(McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE)).toBe(
      'MCP gateway availability could not be determined. This is checked again automatically. If it does not change, contact your administrator.',
    );
  });

  it('should be the same failed check for a first check and for a later one', () => {
    const checkFailed =
      'Unable to check whether this MCP server can be deployed. The check is repeated automatically. If it keeps failing, contact your administrator.';
    expect(
      getGatewayAnnouncement(
        {
          type: McpGatewayStateType.BLOCKED,
          reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
        },
        false,
      ),
    ).toBe(checkFailed);
    expect(
      getGatewayAnnouncement(
        {
          type: McpGatewayStateType.SELECTABLE,
          gateways: [first],
          selection: firstSelection,
          isCheckFailed: true,
        },
        false,
      ),
    ).toBe(checkFailed);
  });

  it('should be the failed check before what was lost', () => {
    expect(
      getGatewayAnnouncement(
        {
          type: McpGatewayStateType.SELECTABLE,
          gateways: [first],
          lost: 'gateway',
          isCheckFailed: true,
        },
        false,
      ),
    ).toBe(
      'Unable to check whether this MCP server can be deployed. The check is repeated automatically. If it keeps failing, contact your administrator.',
    );
  });

  it('should be what was lost', () => {
    expect(
      getGatewayAnnouncement(
        { type: McpGatewayStateType.SELECTABLE, gateways: [first], lost: 'gateway' },
        false,
      ),
    ).toBe(
      'The selected gateway became unavailable, so the selection was cleared. Select a gateway to continue.',
    );
    expect(
      getGatewayAnnouncement(
        {
          type: McpGatewayStateType.SELECTABLE,
          gateways: [shared],
          selection: sharedSelection,
          lost: 'listener',
        },
        false,
      ),
    ).toBe(
      'The selected listener became unavailable, so the selection was cleared. Select a listener to continue.',
    );
  });

  it.each<[McpGatewayState]>([
    [{ type: McpGatewayStateType.NOT_APPLICABLE }],
    [{ type: McpGatewayStateType.CHECKING, isGatewayExpected: true }],
    [{ type: McpGatewayStateType.SELECTABLE, gateways: [first], selection: firstSelection }],
  ])('should be empty for %j', (state) => {
    expect(getGatewayAnnouncement(state, false)).toBe('');
  });
});

describe('gateway options', () => {
  it('should find a gateway by the name and namespace of its extension', () => {
    expect(findGateway([first, second], firstSelection)).toBe(first);
    expect(
      findGateway([first], { extensionName: 'first', extensionNamespace: 'other-system' }),
    ).toBeUndefined();
    expect(findGateway([first], undefined)).toBeUndefined();
  });

  it('should key a gateway by the namespace and name of its extension', () => {
    expect(getGatewayKey(first)).toBe('mcp-system/first');
  });

  it('should describe a gateway by its namespace and its listener or listener count', () => {
    expect(getGatewayOptionDescription(first)).toBe(
      'Namespace: gateway-system. Listener: mcps (*.mcp.example.com).',
    );
    expect(getGatewayOptionDescription(shared)).toBe('Namespace: gateway-system. Listeners: 2.');
  });
});
