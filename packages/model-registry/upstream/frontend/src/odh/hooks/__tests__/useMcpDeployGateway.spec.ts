import { act } from '@testing-library/react';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import { useUserInteraction } from '~/concepts/userInteraction';
import useMcpDeployGateway from '~/odh/hooks/useMcpDeployGateway';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import { McpDeployTrackingEvent } from '~/odh/tracking/mcpDeployTracking';
import {
  McpDeployReadinessReason,
  type McpAvailableGateway,
  type McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';
import { McpGatewayFieldState } from '~/odh/utils/mcpGatewaySelection';

jest.mock('~/odh/hooks/useMcpImageDeployReadiness', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('~/concepts/userInteraction', () => ({
  useUserInteraction: jest.fn(),
}));

const mockUseMcpImageDeployReadiness = jest.mocked(useMcpImageDeployReadiness);
const mockTrackSimpleEvent = jest.fn();

const setReadiness = (
  readiness: McpServerDeployReadiness | null,
  loaded = true,
  error?: Error,
): void => {
  mockUseMcpImageDeployReadiness.mockReturnValue([readiness, loaded, error, jest.fn()]);
};

const gateway = (name: string, listeners: string[]): McpAvailableGateway => ({
  name: `${name}-extension`,
  namespace: 'gateway-system',
  gateway: {
    name,
    namespace: 'gateway-system',
    listeners: listeners.map((listener) => ({ name: listener, hostname: `*.${listener}.local` })),
  },
});

const gated = (gateways: McpAvailableGateway[]): McpServerDeployReadiness => ({
  gatewayRequired: true,
  deployable: gateways.length > 0,
  gateways,
});

const IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0';

describe('useMcpDeployGateway', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useUserInteraction).mockReturnValue({
      trackFormEvent: jest.fn(),
      trackLinkEvent: jest.fn(),
      trackSimpleEvent: mockTrackSimpleEvent,
      trackPageEvent: jest.fn(),
    });
    setReadiness(null, false);
  });

  it('should check nothing and block nothing until a project and an image are given', () => {
    const renderResult = testHook(useMcpDeployGateway)(undefined, IMAGE, 'catalog');

    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, IMAGE);
    expect(renderResult.result.current).toEqual(
      expect.objectContaining({
        state: McpGatewayFieldState.LOADING,
        isBlocking: false,
        gatewayRef: undefined,
      }),
    );
    expect(mockTrackSimpleEvent).not.toHaveBeenCalled();
  });

  it('should block while the project is being checked', () => {
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toBe(McpGatewayFieldState.LOADING);
    expect(renderResult.result.current.isBlocking).toBe(true);
  });

  it('should not block an image that needs no gateway', () => {
    setReadiness({ gatewayRequired: false, deployable: true });
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current).toEqual(
      expect.objectContaining({
        state: McpGatewayFieldState.NOT_REQUIRED,
        isBlocking: false,
        gatewayRef: undefined,
      }),
    );
  });

  it('should select the only gateway and its only listener', () => {
    setReadiness(gated([gateway('mcp-gateway', ['mcps'])]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current).toEqual(
      expect.objectContaining({
        state: McpGatewayFieldState.SINGLE,
        isBlocking: false,
        gatewayRef: {
          extensionName: 'mcp-gateway-extension',
          extensionNamespace: 'gateway-system',
          listener: 'mcps',
        },
      }),
    );
  });

  it('should block until a gateway is chosen among several, then deploy with the choice', () => {
    setReadiness(gated([gateway('first', ['a']), gateway('second', ['b'])]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
    expect(renderResult.result.current.state).toBe(McpGatewayFieldState.MULTIPLE);
    expect(renderResult.result.current.isBlocking).toBe(true);

    act(() =>
      renderResult.result.current.select({
        extensionName: 'second-extension',
        extensionNamespace: 'gateway-system',
        listener: 'b',
      }),
    );

    expect(renderResult.result.current.isBlocking).toBe(false);
    expect(renderResult.result.current.gatewayRef).toEqual({
      extensionName: 'second-extension',
      extensionNamespace: 'gateway-system',
      listener: 'b',
    });
  });

  it('should say when the chosen gateway is gone, until the change is accepted', () => {
    setReadiness(gated([gateway('first', ['a']), gateway('second', ['b'])]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
    act(() =>
      renderResult.result.current.select({
        extensionName: 'second-extension',
        extensionNamespace: 'gateway-system',
        listener: 'b',
      }),
    );

    setReadiness(gated([gateway('first', ['a'])]));
    renderResult.rerender('team-ns', IMAGE, 'catalog');
    expect(renderResult.result.current.isSelectionLost).toBe(true);
    expect(renderResult.result.current.gatewayRef?.extensionName).toBe('first-extension');

    act(() => renderResult.result.current.acceptSelection());
    expect(renderResult.result.current.isSelectionLost).toBe(false);
  });

  it.each([
    ['no gateway can be used', gated([]), undefined, McpGatewayFieldState.UNAVAILABLE],
    ['the check failed', null, new Error('boom'), McpGatewayFieldState.ERROR],
    [
      'the user may not deploy to the project',
      null,
      new McpDeployForbiddenError('forbidden'),
      McpGatewayFieldState.FORBIDDEN,
    ],
  ])('should block when %s', (_name, readiness, error, state) => {
    setReadiness(readiness, !error, error);
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toBe(state);
    expect(renderResult.result.current.isBlocking).toBe(true);
  });

  it('should report each gateway state it shows once, with where the deploy started', () => {
    setReadiness({
      ...gated([]),
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
    });
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'registry');
    renderResult.rerender('team-ns', IMAGE, 'registry');

    expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackSimpleEvent).toHaveBeenCalledWith(McpDeployTrackingEvent.GATEWAY_STATE_VIEWED, {
      state: McpGatewayFieldState.UNAVAILABLE,
      reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      gatewayCount: 0,
      source: 'registry',
    });
  });

  it('should keep the same result while nothing changes', () => {
    setReadiness(gated([gateway('mcp-gateway', ['mcps'])]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
    renderResult.rerender('team-ns', IMAGE, 'catalog');

    expect(renderResult).hookToBeStable();
  });
});
