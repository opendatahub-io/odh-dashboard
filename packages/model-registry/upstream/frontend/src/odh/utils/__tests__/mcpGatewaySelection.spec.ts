import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
} from '~/__mocks__/mockMcpDeployment';
import { McpDeployReadinessReason } from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';
import {
  canDeployWithGateway,
  chooseGateway,
  findGateway,
  getBlockedGatewayText,
  getGatewayKey,
  getGatewayOptionDescription,
  getGatewayRef,
  getGatewayState,
  isGatewayRequired,
  McpGatewayState,
  reconcileGatewayChoice,
} from '~/odh/utils/mcpGatewaySelection';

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
  extensionNamespace: 'gateway-system',
  listener: 'mcps',
};
const sharedSelection = { extensionName: 'shared', extensionNamespace: 'gateway-system' };

const loaded = (readiness = mockMcpGatedDeployReadiness()) => ({ readiness, loaded: true });

describe('getGatewayState', () => {
  it('should not apply when there is nothing to check', () => {
    expect(getGatewayState(undefined, {})).toEqual({ type: 'not-applicable' });
  });

  it('should not apply to an image that needs no gateway', () => {
    expect(getGatewayState(loaded(mockMcpDeployReadiness()), {})).toEqual({
      type: 'not-applicable',
    });
  });

  it('should be checking until an answer is loaded', () => {
    expect(getGatewayState({ readiness: null, loaded: false }, {})).toEqual({
      type: 'checking',
      isGatewayExpected: false,
    });
    expect(getGatewayState({ readiness: null, loaded: true }, {}, true)).toEqual({
      type: 'checking',
      isGatewayExpected: true,
    });
  });

  it('should be blocked as forbidden when the check is refused, with the missing permission', () => {
    const missingPermission = { verb: 'create', resource: 'configmaps' };
    expect(
      getGatewayState(
        {
          readiness: mockMcpGatedDeployReadiness(),
          loaded: true,
          error: new McpDeployForbiddenError('no', missingPermission),
        },
        {},
      ),
    ).toEqual({ type: 'blocked', reason: { type: 'forbidden', missingPermission } });
  });

  it('should be blocked when the first check fails', () => {
    expect(getGatewayState({ readiness: null, loaded: false, error: new Error('x') }, {})).toEqual({
      type: 'blocked',
      reason: { type: 'check-failed' },
    });
  });

  it('should keep the last answer when a later check fails', () => {
    expect(
      getGatewayState(
        { ...loaded(mockMcpGatedDeployReadiness([first])), error: new Error('x') },
        {},
      ).type,
    ).toBe('selectable');
  });

  it.each(Object.values(McpDeployReadinessReason))(
    'should be blocked as unavailable for %s',
    (reason) => {
      expect(
        getGatewayState(
          loaded(mockMcpDeployReadiness({ gatewayRequired: true, deployable: false, reason })),
          {},
        ),
      ).toEqual({ type: 'blocked', reason: { type: 'unavailable', reason } });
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
      type: 'blocked',
      reason: { type: 'unavailable', reason: McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE },
    });
  });

  it('should be blocked as unavailable when a deployable answer lists no gateway', () => {
    expect(getGatewayState(loaded(mockMcpGatedDeployReadiness([])), {})).toEqual({
      type: 'blocked',
      reason: { type: 'unavailable', reason: McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE },
    });
  });

  it('should offer the gateways with the choice brought in line with them', () => {
    expect(getGatewayState(loaded(mockMcpGatedDeployReadiness([first])), {})).toEqual({
      type: 'selectable',
      gateways: [first],
      selection: firstSelection,
    });
    expect(
      getGatewayState(loaded(mockMcpGatedDeployReadiness([second, shared])), {
        selection: firstSelection,
      }),
    ).toEqual({ type: 'selectable', gateways: [second, shared], lost: 'gateway' });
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
      chooseGateway({ extensionName: 'first', extensionNamespace: 'gateway-system' }, [
        first,
        shared,
      ]),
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
    ['the image needs no gateway', { type: 'not-applicable' }, true],
    ['the check is running', { type: 'checking', isGatewayExpected: true }, false],
    ['deploying is blocked', { type: 'blocked', reason: { type: 'check-failed' } }, false],
    ['no gateway is selected', { type: 'selectable', gateways: [first, shared] }, false],
    [
      'no listener is selected',
      { type: 'selectable', gateways: [shared], selection: sharedSelection },
      false,
    ],
    [
      'a selection was lost',
      { type: 'selectable', gateways: [shared], selection: sharedSelection, lost: 'listener' },
      false,
    ],
  ])('should send no gateway when %s', (_name, state, canDeploy) => {
    expect(getGatewayRef(state)).toBeUndefined();
    expect(canDeployWithGateway(state)).toBe(canDeploy);
  });

  it('should send the selected gateway and listener, and let Deploy go ahead', () => {
    const state: McpGatewayState = {
      type: 'selectable',
      gateways: [first],
      selection: firstSelection,
    };
    expect(getGatewayRef(state)).toEqual({
      extensionName: 'first',
      extensionNamespace: 'gateway-system',
      listener: 'mcps',
    });
    expect(canDeployWithGateway(state)).toBe(true);
  });
});

describe('isGatewayRequired', () => {
  it.each<[McpGatewayState, boolean]>([
    [{ type: 'not-applicable' }, false],
    [{ type: 'checking', isGatewayExpected: true }, false],
    [{ type: 'blocked', reason: { type: 'check-failed' } }, false],
    [{ type: 'blocked', reason: { type: 'forbidden' } }, true],
    [
      {
        type: 'blocked',
        reason: { type: 'unavailable', reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE },
      },
      true,
    ],
    [{ type: 'selectable', gateways: [first] }, true],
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
      'An MCP gateway is available, but none of its listeners has a wildcard hostname. Contact your administrator.',
    ],
    [
      McpDeployReadinessReason.OPERATOR_NOT_READY,
      'MCP lifecycle operator is not ready',
      'Try again later or contact your administrator.',
    ],
    [
      McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE,
      'MCP gateway availability could not be determined',
      'Try again later or contact your administrator.',
    ],
  ])('should explain %s', (reason, value, helper) => {
    expect(getBlockedGatewayText({ type: 'unavailable', reason }, false)).toEqual({
      value,
      helper,
    });
    expect(getBlockedGatewayText({ type: 'unavailable', reason }, true)).toEqual({ value, helper });
  });

  it('should explain a failed check', () => {
    expect(getBlockedGatewayText({ type: 'check-failed' }, false)).toEqual({
      value: 'Unable to check MCP gateway availability',
      helper: 'Try again later.',
    });
  });

  describe('when the user may not deploy to the project', () => {
    it.each([
      [
        'MCP servers',
        { verb: 'create', resource: 'mcpservers' },
        "You don't have permission to create MCP servers in this project.",
      ],
      [
        'ConfigMaps',
        { verb: 'create', resource: 'configmaps' },
        "You don't have permission to create ConfigMaps in this project. Deploying this MCP server creates a ConfigMap for its MCP gateway.",
      ],
      [
        'something this UI does not know',
        { verb: 'patch', resource: 'configmaps' },
        "You don't have permission to deploy this MCP server in this project.",
      ],
      [
        'nothing the BFF names',
        undefined,
        "You don't have permission to deploy this MCP server in this project.",
      ],
    ])('should name %s as what is missing', (_name, missingPermission, sentence) => {
      expect(getBlockedGatewayText({ type: 'forbidden', missingPermission }, false)).toEqual({
        value: 'No permission to deploy in this project',
        helper: `${sentence} Select another project or contact your administrator.`,
      });
    });

    it('should not suggest another project when the project is fixed', () => {
      expect(
        getBlockedGatewayText(
          { type: 'forbidden', missingPermission: { verb: 'create', resource: 'mcpservers' } },
          true,
        ).helper,
      ).toBe(
        "You don't have permission to create MCP servers in this project. Contact your administrator.",
      );
    });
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
    expect(getGatewayKey(first)).toBe('gateway-system/first');
  });

  it('should describe a gateway by its namespace and its listener or listener count', () => {
    expect(getGatewayOptionDescription(first)).toBe(
      'Namespace: gateway-system · Listener: mcps (*.mcp.example.com)',
    );
    expect(getGatewayOptionDescription(shared)).toBe('Namespace: gateway-system · 2 listeners');
  });
});
