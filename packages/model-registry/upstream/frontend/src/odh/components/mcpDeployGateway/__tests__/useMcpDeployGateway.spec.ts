import { act } from '@testing-library/react';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
  mockMcpGatewayListener,
} from '~/__mocks__/mockMcpDeployReadiness';
import { useUserInteraction } from '~/concepts/userInteraction';
import useMcpDeployGateway from '~/odh/components/mcpDeployGateway/useMcpDeployGateway';
import {
  McpGatewayBlockedReasonType,
  McpGatewayStateType,
} from '~/odh/components/mcpDeployGateway/const';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import { McpDeployTrackingEvent } from '~/odh/tracking/mcpDeployTracking';
import {
  McpDeployReadinessReason,
  type McpDeployForbidden,
  type McpDeployReadinessAnswer,
  type McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/odh/hooks/useMcpImageDeployReadiness', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('~/concepts/userInteraction', () => ({
  useUserInteraction: jest.fn(),
}));

const mockUseMcpImageDeployReadiness = jest.mocked(useMcpImageDeployReadiness);
const mockTrackSimpleEvent = jest.fn();
const mockRefresh = jest.fn();

const setReadiness = (
  readiness: McpDeployReadinessAnswer | null,
  loaded = true,
  error?: Error,
): void => {
  mockUseMcpImageDeployReadiness.mockReturnValue([readiness, loaded, error, mockRefresh]);
};

const IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0';

const teamA = mockMcpGatewayListener({ name: 'team-a' });
const teamB = mockMcpGatewayListener({ name: 'team-b' });
const first = mockMcpAvailableGateway({ extensionName: 'first' });
const second = mockMcpAvailableGateway({ extensionName: 'second' });
const shared = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA, teamB] });

const selectionOf = (extensionName: string, listener?: string) => ({
  extensionName,
  extensionNamespace: 'mcp-system',
  listener,
});

const forbidden: McpDeployForbidden = { forbidden: true };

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
    expect(renderResult.result.current.state).toEqual({ type: McpGatewayStateType.NOT_APPLICABLE });
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should pass the answer, its loading and its error through to the state', () => {
    setReadiness(null, false, new Error('boom'));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toEqual({
      type: McpGatewayStateType.BLOCKED,
      reason: { type: McpGatewayBlockedReasonType.CHECK_FAILED },
    });
  });

  it('should keep the gateway selected for the user when another one becomes available', () => {
    setReadiness(mockMcpGatedDeployReadiness([first]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    setReadiness(mockMcpGatedDeployReadiness([first, second]));
    renderResult.rerender('team-ns', IMAGE, 'catalog');

    expect(renderResult.result.current.state).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first, second],
      selection: selectionOf('first', 'mcps'),
    });
  });

  it.each([
    ['project', 'other-ns', IMAGE],
    ['image', 'team-ns', 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.2'],
  ])('should keep the selection when the %s changes', (_name, namespace, image) => {
    setReadiness(mockMcpGatedDeployReadiness([first, second]));
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
    act(() => renderResult.result.current.select(selectionOf('second')));

    setReadiness(null, false);
    renderResult.rerender(namespace, image, 'catalog');
    setReadiness(mockMcpGatedDeployReadiness([first, second]));
    renderResult.rerender(namespace, image, 'catalog');

    expect(renderResult.result.current.state).toEqual({
      type: McpGatewayStateType.SELECTABLE,
      gateways: [first, second],
      selection: selectionOf('second', 'mcps'),
    });
  });

  it('should hand out the refresh of the readiness check', () => {
    const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

    renderResult.result.current.refresh();

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  describe('select', () => {
    it('should take the gateway the user picks, with its only listener', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      act(() => renderResult.result.current.select(selectionOf('second')));

      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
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
    it('should stay lost when the gateway comes back, until the user selects again', () => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
      act(() => renderResult.result.current.select(selectionOf('second')));
      setReadiness(mockMcpGatedDeployReadiness([first]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
        gateways: [first, second],
        lost: 'gateway',
      });

      act(() => renderResult.result.current.select(selectionOf('first')));
      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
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
        type: McpGatewayStateType.SELECTABLE,
        gateways: [second],
        lost: 'gateway',
      });
    });

    describe.each([
      McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
      McpDeployReadinessReason.NO_WILDCARD_LISTENER,
    ])('because the answer was %s', (reason) => {
      it('should stay lost when the gateways come back', () => {
        setReadiness(mockMcpGatedDeployReadiness([first, second]));
        const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
        act(() => renderResult.result.current.select(selectionOf('second')));
        setReadiness(unavailable(reason));
        renderResult.rerender('team-ns', IMAGE, 'catalog');

        setReadiness(mockMcpGatedDeployReadiness([first, second]));
        renderResult.rerender('team-ns', IMAGE, 'catalog');

        expect(renderResult.result.current.state).toEqual({
          type: McpGatewayStateType.SELECTABLE,
          gateways: [first, second],
          lost: 'gateway',
        });
      });

      it('should not select the only gateway again when it comes back', () => {
        setReadiness(mockMcpGatedDeployReadiness([first]));
        const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
        setReadiness(unavailable(reason));
        renderResult.rerender('team-ns', IMAGE, 'catalog');

        setReadiness(mockMcpGatedDeployReadiness([first]));
        renderResult.rerender('team-ns', IMAGE, 'catalog');
        expect(renderResult.result.current.state).toEqual({
          type: McpGatewayStateType.SELECTABLE,
          gateways: [first],
          lost: 'gateway',
        });

        act(() => renderResult.result.current.select(selectionOf('first')));
        expect(renderResult.result.current.state).toEqual({
          type: McpGatewayStateType.SELECTABLE,
          gateways: [first],
          selection: selectionOf('first', 'mcps'),
        });
      });
    });

    it.each<[string, McpDeployReadinessAnswer | null, Error | undefined]>([
      ['the check failed', null, new Error('boom')],
      ['the user may not deploy to the project', forbidden, undefined],
      [
        'the operator is not ready',
        unavailable(McpDeployReadinessReason.OPERATOR_NOT_READY),
        undefined,
      ],
      [
        'the gateway status could not be read',
        unavailable(McpDeployReadinessReason.GATEWAY_STATUS_UNAVAILABLE),
        undefined,
      ],
    ])('should keep the selection when %s', (_name, readiness, error) => {
      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
      act(() => renderResult.result.current.select(selectionOf('second')));
      setReadiness(readiness, !error, error);
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state.type).toBe(McpGatewayStateType.BLOCKED);

      setReadiness(mockMcpGatedDeployReadiness([first, second]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
        gateways: [first, second],
        selection: selectionOf('second', 'mcps'),
      });
    });
  });

  describe('when a later check fails', () => {
    const onlyTeamA = mockMcpAvailableGateway({ extensionName: 'shared', listeners: [teamA] });

    it('should keep the gateways and the selection, and keep what the user changes meanwhile for the next check that answers', () => {
      const answer = mockMcpGatedDeployReadiness([first, shared]);
      setReadiness(answer);
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
      act(() => renderResult.result.current.select(selectionOf('shared')));
      act(() => renderResult.result.current.select(selectionOf('shared', 'team-b')));

      setReadiness(answer, true, new Error('boom'));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
        gateways: [first, shared],
        selection: selectionOf('shared', 'team-b'),
        isCheckFailed: true,
      });

      act(() => renderResult.result.current.select(selectionOf('shared', 'team-a')));
      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
        gateways: [first, shared],
        selection: selectionOf('shared', 'team-a'),
        isCheckFailed: true,
      });

      setReadiness(mockMcpGatedDeployReadiness([first, shared]));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.SELECTABLE,
        gateways: [first, shared],
        selection: selectionOf('shared', 'team-a'),
      });
    });

    it.each([
      ['gateway', [first], { lost: 'gateway' }],
      ['listener', [first, onlyTeamA], { selection: selectionOf('shared'), lost: 'listener' }],
    ])(
      'should lose the %s the user picked when the next check that answers no longer offers it',
      (_name, gateways, choice) => {
        const answer = mockMcpGatedDeployReadiness([first, shared]);
        setReadiness(answer);
        const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');
        act(() => renderResult.result.current.select(selectionOf('shared', 'team-b')));
        setReadiness(answer, true, new Error('boom'));
        renderResult.rerender('team-ns', IMAGE, 'catalog');

        setReadiness(mockMcpGatedDeployReadiness(gateways));
        renderResult.rerender('team-ns', IMAGE, 'catalog');

        expect(renderResult.result.current.state).toEqual({
          type: McpGatewayStateType.SELECTABLE,
          gateways,
          ...choice,
        });
      },
    );

    it('should report a later check that fails once, however many checks fail after it', () => {
      const answer = mockMcpGatedDeployReadiness([first, second]);
      setReadiness(answer);
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(answer, true, new Error('boom'));
      renderResult.rerender('team-ns', IMAGE, 'catalog');
      setReadiness(answer, true, new Error('boom again'));
      renderResult.rerender('team-ns', IMAGE, 'catalog');

      expect(mockTrackSimpleEvent.mock.calls.map(([, properties]) => properties.state)).toEqual([
        'multiple',
        'error',
      ]);
      expect(mockTrackSimpleEvent).toHaveBeenLastCalledWith(
        McpDeployTrackingEvent.GATEWAY_STATE_VIEWED,
        { state: 'error', reason: undefined, gatewayCount: 0, source: 'catalog' },
      );
    });
  });

  describe('while another check is running', () => {
    it('should expect a gateway for an image that needed one in another project', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('other-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.CHECKING,
        isGatewayExpected: true,
      });
    });

    it('should expect a gateway after the user was refused in another project', () => {
      setReadiness(forbidden);
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('other-ns', IMAGE, 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.CHECKING,
        isGatewayExpected: true,
      });
    });

    it('should not expect a gateway for another image', () => {
      setReadiness(mockMcpGatedDeployReadiness([first]));
      const renderResult = testHook(useMcpDeployGateway)('team-ns', IMAGE, 'catalog');

      setReadiness(null, false);
      renderResult.rerender('team-ns', 'quay.io/mcp/weather:1.2.0', 'catalog');

      expect(renderResult.result.current.state).toEqual({
        type: McpGatewayStateType.CHECKING,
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
      ['forbidden', forbidden, undefined, undefined, 0],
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
