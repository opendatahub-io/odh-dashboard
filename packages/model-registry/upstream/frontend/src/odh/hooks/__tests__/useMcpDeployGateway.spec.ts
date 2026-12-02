import { act } from '@testing-library/react';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
} from '~/__mocks__/mockMcpDeployment';
import { useUserInteraction } from '~/concepts/userInteraction';
import useMcpDeployGateway from '~/odh/hooks/useMcpDeployGateway';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import { McpDeployTrackingEvent } from '~/odh/tracking/mcpDeployTracking';
import {
  McpDeployReadinessReason,
  type McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';
import { McpDeployForbiddenError } from '~/odh/utils/mcpDeployErrors';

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

const IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0';

const teamA = mockMcpGatewayListener({ name: 'team-a' });
const teamB = mockMcpGatewayListener({ name: 'team-b' });
const first = mockMcpAvailableGateway({ extensionName: 'first' });
const second = mockMcpAvailableGateway({ extensionName: 'second' });
const shared = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA, teamB] });

const selectionOf = (extensionName: string, listener?: string) => ({
  extensionName,
  extensionNamespace: 'gateway-system',
  listener,
});

const unavailable = (reason: McpDeployReadinessReason): McpServerDeployReadiness =>
  mockMcpDeployReadiness({ gatewayRequired: true, deployable: false, reason });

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

  it('should check nothing until a project and an image are given', () => {
    const renderResult = testHook(useMcpDeployGateway)(undefined, IMAGE, 'catalog');

    expect(mockUseMcpImageDeployReadiness).toHaveBeenLastCalledWith(undefined, IMAGE);
    expect(renderResult.result.current.state).toEqual({ type: 'not-applicable' });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should be checking while the first answer for an image is loading', () => {
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toEqual({
      type: 'checking',
      isGatewayExpected: false,
    });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should not apply to an image that needs no gateway', () => {
    setReadiness(mockMcpDeployReadiness());
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toEqual({ type: 'not-applicable' });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it.each([
    [
      'no gateway can be used',
      unavailable(McpDeployReadinessReason.NO_WILDCARD_LISTENER),
      undefined,
      { type: 'unavailable', reason: McpDeployReadinessReason.NO_WILDCARD_LISTENER },
    ],
    ['the check failed', null, new Error('boom'), { type: 'check-failed' }],
    [
      'the user may not deploy to the project',
      null,
      new McpDeployForbiddenError('no', { verb: 'create', resource: 'configmaps' }),
      { type: 'forbidden', missingPermission: { verb: 'create', resource: 'configmaps' } },
    ],
  ])('should be blocked when %s', (_name, readiness, error, reason) => {
    setReadiness(readiness, !error, error);
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toEqual({ type: 'blocked', reason });
  });

  describe('initial selection', () => {
    it('should select the only gateway and its only listener', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first],
        selection: selectionOf('first', 'mcps'),
      });
      // The initial render, and one more to keep the selection that was filled in and to
      // note that the image needs a gateway.
      expect(renderResult).hookToHaveUpdateCount(2);
    });

    it('should select the only gateway and leave the choice among its listeners to the user', () => {
      setReadiness(mockMcpGatedDeployReadiness([shared]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [shared],
        selection: selectionOf('shared'),
      });
    });

    it('should select nothing among several gateways', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, second],
      });
    });

    it('should keep the selected gateway when another one becomes available', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, second],
        selection: selectionOf('first', 'mcps'),
      });
    });
  });

  describe('select', () => {
    it('should take the gateway the user picks, with its only listener', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      act(() => renderResult.result.current.select(selectionOf('second')));

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, second],
        selection: selectionOf('second', 'mcps'),
      });
      // The initial render, one to note that the image needs a gateway, and the selection.
      expect(renderResult).hookToHaveUpdateCount(3);
    });

    it('should take the listener the user picks', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, shared]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      act(() => renderResult.result.current.select(selectionOf('shared')));
      expect(renderResult.result.current.state).toEqual(
        expect.objectContaining({ selection: selectionOf('shared') }),
      );

      act(() => renderResult.result.current.select(selectionOf('shared', 'team-b')));
      expect(renderResult.result.current.state).toEqual(
        expect.objectContaining({ selection: selectionOf('shared', 'team-b') }),
      );
    });
  });

  describe('when the selected gateway is no longer available', () => {
    const renderWithSecondSelected = () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second, shared]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
      act(() => renderResult.result.current.select(selectionOf('second')));
      return renderResult;
    };

    it('should clear the selection and say the gateway was lost', () => {
      const renderResult = renderWithSecondSelected();

      setReadiness(mockMcpGatedDeployReadiness([first, shared]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, shared],
        lost: 'gateway',
      });
    });

    it('should not select the only gateway left in its place', () => {
      const renderResult = renderWithSecondSelected();

      setReadiness(mockMcpGatedDeployReadiness([first]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first],
        lost: 'gateway',
      });
    });

    it('should stay lost when the gateway comes back, until the user selects again', () => {
      const renderResult = renderWithSecondSelected();
      setReadiness(mockMcpGatedDeployReadiness([first]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, second],
        lost: 'gateway',
      });

      act(() => renderResult.result.current.select(selectionOf('first')));
      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [first, second],
        selection: selectionOf('first', 'mcps'),
      });
    });

    it('should also lose a gateway that was selected for the user', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(mockMcpGatedDeployReadiness([second]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [second],
        lost: 'gateway',
      });
    });
  });

  describe('when the selected listener is no longer available', () => {
    it('should clear the listener, keep the gateway and not select the only listener left', () => {
      setReadiness(mockMcpGatedDeployReadiness([shared]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
      act(() => renderResult.result.current.select(selectionOf('shared', 'team-b')));

      const onlyTeamA = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA] });
      setReadiness(mockMcpGatedDeployReadiness([onlyTeamA]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [onlyTeamA],
        selection: selectionOf('shared'),
        lost: 'listener',
      });

      act(() => renderResult.result.current.select(selectionOf('shared', 'team-a')));
      expect(renderResult.result.current.state).toEqual({
        type: 'selectable',
        gateways: [onlyTeamA],
        selection: selectionOf('shared', 'team-a'),
      });
    });
  });

  describe('while another check is running', () => {
    it('should expect a gateway for an image that needed one in another project', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('other-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'checking',
        isGatewayExpected: true,
      });
    });

    it('should expect a gateway after the user was refused in another project', () => {
      setReadiness(null, false, new McpDeployForbiddenError());
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('other-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'checking',
        isGatewayExpected: true,
      });
    });

    it('should not expect a gateway for another image', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('team-ns', 'quay.io/mcp/weather:1.2.0', 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: 'checking',
        isGatewayExpected: false,
      });
    });
  });

  describe('tracking', () => {
    it.each([
      ['single', mockMcpGatedDeployReadiness([first]), undefined, undefined, 1],
      ['multiple', mockMcpGatedDeployReadiness([first, second]), undefined, undefined, 2],
      [
        'unavailable',
        unavailable(McpDeployReadinessReason.NO_GATEWAY_AVAILABLE),
        undefined,
        McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
        0,
      ],
      ['error', null, new Error('boom'), undefined, 0],
      ['forbidden', null, new McpDeployForbiddenError(), undefined, 0],
    ])(
      'should report the state "%s" once, with where the deploy started',
      (state, readiness, error, reason, gatewayCount) => {
        setReadiness(readiness, !error, error);
        const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'registry');
        renderResult.rerender('team-ns', IMAGE, 'registry');

        expect(mockTrackSimpleEvent).toHaveBeenCalledTimes(1);
        expect(mockTrackSimpleEvent).toHaveBeenCalledWith(
          McpDeployTrackingEvent.GATEWAY_STATE_VIEWED,
          { state, reason, gatewayCount, source: 'registry' },
        );
      },
    );

    it.each([
      ['nothing is checked', undefined, mockMcpGatedDeployReadiness([first]), true],
      ['the check is running', 'team-ns', null, false],
      ['the image needs no gateway', 'team-ns', mockMcpDeployReadiness(), true],
    ])('should report nothing when %s', (_name, namespace, readiness, loaded) => {
      setReadiness(readiness, loaded);
      testHook(useMcpDeployGateway)(namespace, IMAGE, 'catalog');

      expect(mockTrackSimpleEvent).not.toHaveBeenCalled();
    });

    it('should report a state the field changes to', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(mockMcpGatedDeployReadiness([first]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(mockTrackSimpleEvent.mock.calls.map(([, properties]) => properties.state)).toEqual([
        'multiple',
        'single',
      ]);
    });
  });

  it('should keep the same result while nothing changes', () => {
    setReadiness(mockMcpGatedDeployReadiness([first]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
    renderResult.rerender('team-ns', IMAGE, 'catalog');

    expect(renderResult).hookToBeStable();
    expect(renderResult).hookToHaveUpdateCount(3);
  });
});
