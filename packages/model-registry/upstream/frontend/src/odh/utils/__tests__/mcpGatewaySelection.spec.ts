import {
  McpAvailableGateway,
  McpDeployReadinessReason,
  McpGatewayListener,
} from '~/odh/types/mcpDeploymentTypes';
import {
  getDefaultListener,
  getSelectableListeners,
  isGatewaySelectionLost,
  isListenerSelectionLost,
  getUsableGateways,
  getGatewayFieldState,
  getGatewayOptionDescription,
  getUnavailableGatewayText,
  McpGatewayFieldState,
  reconcileGatewaySelection,
  toGatewayRef,
} from '~/odh/utils/mcpGatewaySelection';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';

const listener = (name: string, hostname: string): McpGatewayListener => ({ name, hostname });
const publicListener = listener('mcp', 'mcp.apps.example.com');
const wildcardListener = listener('mcps', '*.mcp.local');

/** An extension named `<gateway>-extension` that targets the Gateway `<gateway>`. */
const gateway = (gatewayName: string, listeners: McpGatewayListener[]): McpAvailableGateway => ({
  name: `${gatewayName}-extension`,
  namespace: 'gateway-system',
  gateway: { name: gatewayName, namespace: 'gateway-system', listeners },
});

describe('getGatewayFieldState', () => {
  it('should report a refused check as forbidden, not as a failed check', () => {
    expect(
      getGatewayFieldState(
        { gatewayRequired: true, deployable: true },
        true,
        new McpDeployForbiddenError(),
      ),
    ).toBe(McpGatewayFieldState.FORBIDDEN);
  });

  it('should report an error when the first check fails', () => {
    expect(getGatewayFieldState(null, false, new Error('x'))).toBe(McpGatewayFieldState.ERROR);
  });

  it('should keep the last answer when a later check fails', () => {
    const lastAnswer = {
      gatewayRequired: true,
      deployable: true,
      gateways: [gateway('a', [wildcardListener])],
    };
    expect(getGatewayFieldState(lastAnswer, true, new Error('x'))).toBe(
      McpGatewayFieldState.SINGLE,
    );
  });

  it('should report loading until readiness is loaded', () => {
    expect(getGatewayFieldState(null, false, undefined)).toBe(McpGatewayFieldState.LOADING);
    expect(getGatewayFieldState(null, true, undefined)).toBe(McpGatewayFieldState.LOADING);
  });

  it('should report that no gateway is required', () => {
    expect(
      getGatewayFieldState({ gatewayRequired: false, deployable: true }, true, undefined),
    ).toBe(McpGatewayFieldState.NOT_REQUIRED);
  });

  it('should report unavailable when not deployable or when no gateway is listed', () => {
    expect(
      getGatewayFieldState(
        {
          gatewayRequired: true,
          deployable: false,
          reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
        },
        true,
        undefined,
      ),
    ).toBe(McpGatewayFieldState.UNAVAILABLE);
    expect(getGatewayFieldState({ gatewayRequired: true, deployable: true }, true, undefined)).toBe(
      McpGatewayFieldState.UNAVAILABLE,
    );
  });

  it('should report single or multiple by the number of gateways', () => {
    const one = gateway('a', [wildcardListener]);
    const two = gateway('b', [wildcardListener]);
    expect(
      getGatewayFieldState(
        { gatewayRequired: true, deployable: true, gateways: [one] },
        true,
        undefined,
      ),
    ).toBe(McpGatewayFieldState.SINGLE);
    expect(
      getGatewayFieldState(
        { gatewayRequired: true, deployable: true, gateways: [one, two] },
        true,
        undefined,
      ),
    ).toBe(McpGatewayFieldState.MULTIPLE);
  });
});

describe('getSelectableListeners', () => {
  it('should offer only wildcard listeners when the Gateway has any', () => {
    expect(getSelectableListeners(gateway('a', [publicListener, wildcardListener]))).toEqual([
      wildcardListener,
    ]);
  });

  it('should offer no listener when the Gateway has no wildcard listener', () => {
    expect(getSelectableListeners(gateway('a', [publicListener]))).toEqual([]);
  });
});

describe('getUsableGateways', () => {
  it('should leave out gateways without a wildcard listener', () => {
    const usable = gateway('usable', [publicListener, wildcardListener]);
    expect(
      getUsableGateways({
        gatewayRequired: true,
        deployable: true,
        gateways: [gateway('direct-only', [publicListener]), usable],
      }),
    ).toEqual([usable]);
    expect(getUsableGateways(null)).toEqual([]);
  });

  it('should report no gateway available when none has a wildcard listener', () => {
    expect(
      getGatewayFieldState(
        { gatewayRequired: true, deployable: true, gateways: [gateway('a', [publicListener])] },
        true,
        undefined,
      ),
    ).toBe(McpGatewayFieldState.UNAVAILABLE);
  });
});

describe('getDefaultListener', () => {
  it('should never pick a direct listener', () => {
    expect(getDefaultListener(gateway('a', [publicListener]))).toBeUndefined();
  });

  it('should pick the only wildcard listener among several', () => {
    expect(getDefaultListener(gateway('a', [publicListener, wildcardListener]))).toBe(
      wildcardListener,
    );
  });

  it('should pick nothing when several wildcard listeners or none can be chosen', () => {
    expect(
      getDefaultListener(gateway('a', [wildcardListener, listener('team', '*.team.mcp.local')])),
    ).toBeUndefined();
    expect(
      getDefaultListener(gateway('a', [publicListener, listener('other', 'other.example.com')])),
    ).toBeUndefined();
  });
});

describe('isListenerSelectionLost', () => {
  const team = listener('team', '*.team.mcp.local');
  const chosen = { extensionName: 'a-extension', extensionNamespace: 'gateway-system' };

  it('should be false when no listener was chosen', () => {
    expect(isListenerSelectionLost(undefined, [gateway('a', [wildcardListener])])).toBe(false);
    expect(isListenerSelectionLost(chosen, [gateway('a', [wildcardListener])])).toBe(false);
  });

  it('should be false while the chosen listener is still offered', () => {
    expect(
      isListenerSelectionLost({ ...chosen, listener: 'team' }, [
        gateway('a', [wildcardListener, team]),
      ]),
    ).toBe(false);
  });

  it('should be true once the chosen listener is gone from its gateway', () => {
    expect(
      isListenerSelectionLost({ ...chosen, listener: 'team' }, [gateway('a', [wildcardListener])]),
    ).toBe(true);
  });

  it('should leave a gateway that is gone to the gateway warning', () => {
    expect(
      isListenerSelectionLost({ ...chosen, listener: 'team' }, [gateway('b', [wildcardListener])]),
    ).toBe(false);
  });
});

describe('isGatewaySelectionLost', () => {
  const gateways = [gateway('a', [wildcardListener]), gateway('b', [wildcardListener])];

  it('should be false when nothing was chosen', () => {
    expect(isGatewaySelectionLost(undefined, gateways)).toBe(false);
  });

  it('should be false while the chosen gateway is still available', () => {
    expect(
      isGatewaySelectionLost(
        { extensionName: 'a-extension', extensionNamespace: 'gateway-system' },
        gateways,
      ),
    ).toBe(false);
  });

  it('should be true once the chosen gateway is gone', () => {
    expect(
      isGatewaySelectionLost(
        { extensionName: 'gone', extensionNamespace: 'gateway-system' },
        gateways,
      ),
    ).toBe(true);
  });
});

describe('reconcileGatewaySelection', () => {
  const single = gateway('mcp-gateway', [publicListener, wildcardListener]);
  const other = gateway('team-gateway', [wildcardListener]);

  it('should select the only gateway and its default listener', () => {
    expect(reconcileGatewaySelection(undefined, [single])).toEqual({
      extensionName: 'mcp-gateway-extension',
      extensionNamespace: 'gateway-system',
      listener: 'mcps',
    });
  });

  it('should select nothing among several gateways until one is picked', () => {
    expect(reconcileGatewaySelection(undefined, [single, other])).toBeUndefined();
  });

  it('should keep a picked gateway and fill in its default listener', () => {
    expect(
      reconcileGatewaySelection(
        { extensionName: 'team-gateway-extension', extensionNamespace: 'gateway-system' },
        [single, other],
      ),
    ).toEqual({
      extensionName: 'team-gateway-extension',
      extensionNamespace: 'gateway-system',
      listener: 'mcps',
    });
  });

  it('should keep a picked listener that still exists', () => {
    const twoWildcards = gateway('mcp-gateway', [
      wildcardListener,
      listener('team', '*.team.mcp.local'),
    ]);
    expect(
      reconcileGatewaySelection(
        {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'team',
        },
        [twoWildcards],
      )?.listener,
    ).toBe('team');
  });

  it('should replace a direct listener with the wildcard one when the Gateway has it', () => {
    expect(
      reconcileGatewaySelection(
        {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcp',
        },
        [single],
      )?.listener,
    ).toBe('mcps');
  });

  it('should replace a listener that no longer exists with the default', () => {
    expect(
      reconcileGatewaySelection(
        {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'gone',
        },
        [single],
      )?.listener,
    ).toBe('mcps');
  });

  it('should drop a gateway that disappeared when several remain', () => {
    const third = gateway('third-gateway-extension', [wildcardListener]);
    expect(
      reconcileGatewaySelection(
        { extensionName: 'gone', extensionNamespace: 'gateway-system', listener: 'mcps' },
        [single, third],
      ),
    ).toBeUndefined();
  });

  it('should select nothing without gateways', () => {
    expect(reconcileGatewaySelection(undefined, [])).toBeUndefined();
  });
});

describe('toGatewayRef', () => {
  it('should build a gateway reference only once a listener is selected', () => {
    expect(toGatewayRef(undefined)).toBeUndefined();
    expect(toGatewayRef({ extensionName: 'a', extensionNamespace: 'ns' })).toBeUndefined();
    expect(
      toGatewayRef({ extensionName: 'a', extensionNamespace: 'ns', listener: 'mcps' }),
    ).toEqual({ extensionName: 'a', extensionNamespace: 'ns', listener: 'mcps' });
  });
});

describe('display text', () => {
  it('should describe gateways and listeners', () => {
    const g = gateway('mcp-gateway-prod', [wildcardListener]);
    expect(getGatewayOptionDescription(g)).toBe(
      'Namespace: gateway-system · Listener: mcps (*.mcp.local)',
    );
    expect(getGatewayOptionDescription(gateway('b', [publicListener, wildcardListener]))).toBe(
      'Namespace: gateway-system · Listener: mcps (*.mcp.local)',
    );
    expect(
      getGatewayOptionDescription(
        gateway('c', [wildcardListener, listener('team', '*.team.mcp.local')]),
      ),
    ).toBe('Namespace: gateway-system · 2 listeners');
  });

  it('should explain each unavailable reason and fall back for unknown ones', () => {
    expect(getUnavailableGatewayText(McpDeployReadinessReason.NO_GATEWAY_AVAILABLE).value).toBe(
      'No MCP gateway available on this cluster',
    );
    expect(getUnavailableGatewayText(McpDeployReadinessReason.NO_WILDCARD_LISTENER)).toEqual({
      value: 'No MCP gateway with a wildcard listener on this cluster',
      helper:
        'An MCP gateway is available, but none of its listeners has a wildcard hostname. Contact your administrator.',
    });
    expect(getUnavailableGatewayText('SOMETHING_NEW')).toEqual(
      getUnavailableGatewayText(McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE),
    );
    expect(getUnavailableGatewayText(undefined).value).toBe(
      'MCP gateway availability could not be determined',
    );
  });
});
