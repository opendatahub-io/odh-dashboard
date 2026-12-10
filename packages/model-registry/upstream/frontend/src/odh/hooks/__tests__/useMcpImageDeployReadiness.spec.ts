import { act } from '@testing-library/react';
import { POLL_INTERVAL } from 'mod-arch-core';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import {
  mockMcpAvailableGateway,
  mockMcpDeployReadiness,
  mockMcpGatedDeployReadiness,
} from '~/__mocks__/mockMcpDeployReadiness';
import { getMcpDeployReadiness } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpImageDeployReadiness from '~/odh/hooks/useMcpImageDeployReadiness';
import {
  McpDeployForbidden,
  McpDeployReadinessAnswer,
  McpDeployReadinessReason,
  McpServerDeployReadiness,
} from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  getMcpDeployReadiness: jest.fn(),
}));

const mockGetMcpDeployReadiness = jest.mocked(getMcpDeployReadiness);

/** Let pending fetch promises settle and React apply the resulting state updates. */
const flushPromises = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.resolve();
    }
  });

const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flushPromises();
};

const IMAGE = 'registry.redhat.io/openshift-mcp/openshift-mcp-server-rhel9:1.0';

const deployable = mockMcpGatedDeployReadiness();
const twoGateways = mockMcpGatedDeployReadiness([
  mockMcpAvailableGateway(),
  mockMcpAvailableGateway({ extensionName: 'team-gateway-extension' }),
]);
const noGatewayNeeded = mockMcpDeployReadiness();
const blocked = mockMcpDeployReadiness({
  gatewayRequired: true,
  deployable: false,
  reason: McpDeployReadinessReason.NO_GATEWAY_AVAILABLE,
});

const forbidden: McpDeployForbidden = {
  forbidden: true,
  message: "You don't have permission to create ConfigMaps in this project.",
  missingPermission: { verb: 'create', resource: 'configmaps' },
};

/** Queue responses; each call consumes the next one (the last one repeats). */
const mockResponses = (...responses: (McpDeployReadinessAnswer | Error)[]) => {
  const fetchFn = jest.fn((): Promise<McpDeployReadinessAnswer> => {
    const next = (responses.length > 1 ? responses.shift() : undefined) ?? responses[0];
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  });
  mockGetMcpDeployReadiness.mockReturnValue(fetchFn);
  return fetchFn;
};

describe('useMcpImageDeployReadiness', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should check readiness once for the image in the deploy namespace', async () => {
    const fetchFn = mockResponses(deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();

    expect(renderResult.result.current[1]).toBe(true);
    expect(renderResult.result.current[0]).toEqual(deployable);
    expect(mockGetMcpDeployReadiness).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(fetchFn).toHaveBeenCalledWith(expect.anything(), IMAGE);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['no namespace', undefined, IMAGE],
    ['no image', 'team-ns', ''],
  ])('should not call the API with %s', async (_label, namespace, image) => {
    const fetchFn = mockResponses(deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)(namespace, image);
    await advance(POLL_INTERVAL);

    expect(fetchFn).not.toHaveBeenCalled();
    expect(renderResult.result.current[1]).toBe(false);
  });

  it.each<[string, McpDeployReadinessAnswer | Error]>([
    ['a usable gateway', deployable],
    ['no usable gateway', blocked],
    ['a refusal for lack of permission', forbidden],
    ['a check that fails', new Error('Service Unavailable')],
  ])('should check once, then once per interval, after %s', async (_name, answer) => {
    const fetchFn = mockResponses(answer);

    testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await advance(POLL_INTERVAL - 1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    await advance(POLL_INTERVAL);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('should show gateways that are added later', async () => {
    mockResponses(blocked, deployable, twoGateways);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    expect(renderResult.result.current[0]).toEqual(blocked);

    await advance(POLL_INTERVAL);
    expect(renderResult.result.current[0]).toEqual(deployable);

    await advance(POLL_INTERVAL);
    expect(renderResult.result.current[0]).toEqual(twoGateways);
  });

  it('should recover after a check that fails', async () => {
    const error = new Error('Service Unavailable');
    mockResponses(error, deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    expect(renderResult.result.current[2]).toBe(error);

    await advance(POLL_INTERVAL);
    expect(renderResult.result.current[2]).toBeUndefined();
    expect(renderResult.result.current[0]).toEqual(deployable);
  });

  it('should take a refusal for lack of permission as the answer', async () => {
    mockResponses(forbidden, deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    expect(renderResult.result.current[0]).toEqual(forbidden);
    expect(renderResult.result.current[1]).toBe(true);
    expect(renderResult.result.current[2]).toBeUndefined();

    await advance(POLL_INTERVAL);
    expect(renderResult.result.current[0]).toEqual(deployable);
  });

  it.each([
    ['gateways, then a refusal', [deployable, forbidden]],
    ['a refusal', [forbidden]],
  ])('should keep the last answer when a check fails after %s', async (_name, answers) => {
    const error = new Error('Service Unavailable');
    mockResponses(...answers, error);
    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    await advance(POLL_INTERVAL * (answers.length - 1));
    expect(renderResult.result.current[0]).toEqual(forbidden);

    await advance(POLL_INTERVAL);

    expect(renderResult.result.current[2]).toBe(error);
    expect(renderResult.result.current[0]).toEqual(forbidden);
    expect(renderResult.result.current[1]).toBe(true);
  });

  it('should not let an aborted request change polling for the next image', async () => {
    const otherImage = 'quay.io/x/weather:1';
    let resolveStale: (value: McpServerDeployReadiness) => void = () => undefined;
    const fetchFn = jest.fn(
      (_opts: unknown, image: string): Promise<McpServerDeployReadiness> =>
        image === IMAGE
          ? new Promise<McpServerDeployReadiness>((resolve) => {
              resolveStale = resolve;
            })
          : Promise.resolve(noGatewayNeeded),
    );
    mockGetMcpDeployReadiness.mockReturnValue(fetchFn);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    renderResult.rerender('team-ns', otherImage);
    await flushPromises();
    expect(renderResult.result.current[0]).toEqual(noGatewayNeeded);

    // The superseded request for the gated image settles as blocked after the switch.
    resolveStale(blocked);
    await flushPromises();
    const callsForOtherImage = fetchFn.mock.calls.filter(([, image]) => image === otherImage);

    await advance(POLL_INTERVAL * 3);
    expect(fetchFn.mock.calls.filter(([, image]) => image === otherImage)).toHaveLength(
      callsForOtherImage.length,
    );
    expect(renderResult.result.current[0]).toEqual(noGatewayNeeded);
  });

  it('should check an image that needs no gateway once and not again', async () => {
    const fetchFn = mockResponses(noGatewayNeeded);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', 'quay.io/x/weather:1');
    await flushPromises();
    expect(renderResult.result.current[0]).toEqual(noGatewayNeeded);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    await advance(POLL_INTERVAL * 3);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('should stop checking when an image that was blocked needs no gateway after all', async () => {
    const fetchFn = mockResponses(blocked, noGatewayNeeded);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    await advance(POLL_INTERVAL);
    expect(renderResult.result.current[0]).toEqual(noGatewayNeeded);
    expect(fetchFn).toHaveBeenCalledTimes(2);

    await advance(POLL_INTERVAL * 3);
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('should check a second project once and count the interval from then', async () => {
    const fetchFn = mockResponses(deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    await advance(POLL_INTERVAL - 1000);
    expect(fetchFn).toHaveBeenCalledTimes(1);

    renderResult.rerender('other-ns', IMAGE);
    await flushPromises();
    expect(mockGetMcpDeployReadiness).toHaveBeenLastCalledWith('', { namespace: 'other-ns' });
    expect(fetchFn).toHaveBeenCalledTimes(2);

    await advance(POLL_INTERVAL - 1);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it('should not check again after it is unmounted', async () => {
    const fetchFn = mockResponses(deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', IMAGE);
    await flushPromises();
    renderResult.unmount();

    await advance(POLL_INTERVAL * 3);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it('should re-check when the image changes', async () => {
    const fetchFn = mockResponses(deployable);

    const renderResult = testHook(useMcpImageDeployReadiness)('team-ns', 'quay.io/x/other:1');
    await flushPromises();
    renderResult.rerender('team-ns', IMAGE);
    await flushPromises();

    expect(fetchFn).toHaveBeenLastCalledWith(expect.anything(), IMAGE);
  });
});
