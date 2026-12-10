import { act } from '@testing-library/react';
import type { APIOptions } from 'mod-arch-core';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import { mockMcpDeployment } from '~/__mocks__/mockMcpDeployment';
import {
  getMcpDeployment,
  getMcpDeploymentProgress,
  McpDeploymentReadError,
} from '~/odh/api/mcpCatalogDeployment/service';
import useMcpDeploymentProgress from '~/odh/components/mcpDeployProgress/useMcpDeploymentProgress';
import {
  McpConditionStatus,
  McpConditionType,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';
import {
  MCP_DEPLOY_PROGRESS_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT,
  MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_TIMEOUT,
  McpDeployReadFailure,
} from '~/odh/components/mcpDeployProgress/const';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  ...jest.requireActual('~/odh/api/mcpCatalogDeployment/service'),
  getMcpDeployment: jest.fn(),
  getMcpDeploymentProgress: jest.fn(),
}));

const mockGetMcpDeployment = jest.mocked(getMcpDeployment);
const mockGetMcpDeploymentProgress = jest.mocked(getMcpDeploymentProgress);

const DETAILS: McpDeploymentProgress = {
  hasGateway: false,
  eventsReadable: true,
  events: [{ type: 'Normal', reason: 'Scheduled', kind: 'Pod', name: 'my-server-abc' }],
};

const condition = (type: McpConditionType, status: McpConditionStatus): McpDeploymentCondition => ({
  type,
  status,
});

const RUNNING = [
  condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE),
  condition(McpConditionType.AVAILABLE, McpConditionStatus.TRUE),
  condition(McpConditionType.VERIFIED, McpConditionStatus.TRUE),
];

const deployment = (conditions: McpDeploymentCondition[], uid = 'uid-1'): McpDeployment =>
  mockMcpDeployment({ name: 'my-server', namespace: 'team-ns', uid, conditions });

const tick = async (ms = MCP_DEPLOY_PROGRESS_POLL_INTERVAL) => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(ms);
  });
};

const mockReads = (...results: (McpDeployment | Error)[]) => {
  const read = jest.fn();
  results.forEach((result) =>
    result instanceof Error
      ? read.mockRejectedValueOnce(result)
      : read.mockResolvedValueOnce(result),
  );
  mockGetMcpDeployment.mockReturnValue(read);
  return read;
};

describe('useMcpDeploymentProgress', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    mockGetMcpDeploymentProgress.mockReturnValue(jest.fn().mockResolvedValue(DETAILS));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should do nothing before a deployment is created', async () => {
    const read = mockReads();
    const renderResult = testHook(useMcpDeploymentProgress)(undefined);
    await tick();

    expect(renderResult.result.current).toEqual({
      deployment: undefined,
      details: undefined,
      timedOut: false,
      readFailure: undefined,
    });
    expect(read).not.toHaveBeenCalled();
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should not poll a deployment that is already running', async () => {
    const read = mockReads();
    const created = deployment(RUNNING);
    const renderResult = testHook(useMcpDeploymentProgress)(created);
    await tick();

    expect(renderResult.result.current).toEqual({
      deployment: created,
      details: undefined,
      timedOut: false,
      readFailure: undefined,
    });
    expect(read).not.toHaveBeenCalled();
    expect(mockGetMcpDeploymentProgress).not.toHaveBeenCalled();
    expect(renderResult).hookToHaveUpdateCount(1);
  });

  it('should re-read the deployment until the server is running', async () => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const running = deployment(RUNNING);
    const read = mockReads(accepted, running);
    const created = deployment([]);
    const renderResult = testHook(useMcpDeploymentProgress)(created);
    expect(renderResult.result.current.deployment).toBe(created);

    await tick();
    expect(mockGetMcpDeployment).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(read).toHaveBeenCalledWith(expect.anything(), 'my-server');
    expect(mockGetMcpDeploymentProgress).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(renderResult.result.current).toEqual({
      deployment: accepted,
      details: DETAILS,
      timedOut: false,
      readFailure: undefined,
    });

    await tick();
    expect(renderResult.result.current).toEqual({
      deployment: running,
      details: DETAILS,
      timedOut: false,
      readFailure: undefined,
    });

    await tick();
    expect(read).toHaveBeenCalledTimes(2);
    expect(renderResult).hookToHaveUpdateCount(3);
  });

  it('should keep the last known state and retry when a read fails', async () => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = mockReads(accepted, new Error('network'), deployment(RUNNING));
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    await tick();
    expect(renderResult.result.current).toEqual({
      deployment: accepted,
      details: DETAILS,
      timedOut: false,
      readFailure: undefined,
    });

    await tick();
    expect(renderResult.result.current.deployment?.conditions).toEqual(RUNNING);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('should keep following a running server until its gateway has registered it', async () => {
    const gatewayDetails = { ...DETAILS, hasGateway: true };
    // The gateway is remembered when a later read of the details fails.
    mockGetMcpDeploymentProgress.mockReturnValue(
      jest.fn().mockResolvedValueOnce(gatewayDetails).mockRejectedValue(new Error('network')),
    );
    const registered = deployment([
      ...RUNNING,
      condition(McpConditionType.GATEWAY_REGISTERED, McpConditionStatus.TRUE),
    ]);
    const read = mockReads(deployment(RUNNING), deployment(RUNNING), registered);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    await tick();
    expect(read).toHaveBeenCalledTimes(2);
    expect(renderResult.result.current.details).toEqual(gatewayDetails);

    await tick();
    await tick();
    expect(read).toHaveBeenCalledTimes(3);
    expect(renderResult.result.current.deployment).toBe(registered);
  });

  it.each([
    ['is gone', '404', McpDeployReadFailure.NOT_FOUND],
    ['may no longer be read', '403', McpDeployReadFailure.NOT_ALLOWED],
    ['is read without a valid session', '401', McpDeployReadFailure.NOT_ALLOWED],
  ])('should stop and say so when the server %s', async (_name, code, readFailure) => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = mockReads(accepted, new McpDeploymentReadError('refused', code));
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    expect(renderResult.result.current.readFailure).toBeUndefined();

    await tick();
    expect(renderResult.result.current).toEqual({
      deployment: accepted,
      details: DETAILS,
      timedOut: false,
      readFailure,
    });

    await tick(MCP_DEPLOY_PROGRESS_TIMEOUT);
    expect(read).toHaveBeenCalledTimes(2);
    expect(renderResult).hookToHaveUpdateCount(3);
  });

  it('should stop when only the progress read says the server is gone', async () => {
    const detailsRead = jest.fn().mockRejectedValue(new McpDeploymentReadError('gone', '404'));
    mockGetMcpDeploymentProgress.mockReturnValue(detailsRead);
    const read = jest.fn().mockResolvedValue(deployment([]));
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    await tick(MCP_DEPLOY_PROGRESS_POLL_INTERVAL * 3);
    expect(renderResult.result.current.readFailure).toBe(McpDeployReadFailure.NOT_FOUND);
    expect(detailsRead).toHaveBeenCalledTimes(1);
  });

  it('should keep checking after a server error', async () => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = mockReads(new McpDeploymentReadError('boom', '500'), accepted);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    expect(renderResult.result.current.readFailure).toBeUndefined();
    await tick();
    expect(renderResult.result.current.deployment).toBe(accepted);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('should report a slow start after the timeout and keep checking, less often', async () => {
    const stuck = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = jest.fn().mockResolvedValue(stuck);
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick(MCP_DEPLOY_PROGRESS_TIMEOUT);
    expect(renderResult.result.current).toEqual({
      deployment: stuck,
      details: DETAILS,
      timedOut: true,
      readFailure: undefined,
    });

    const callsAtTimeout = read.mock.calls.length;
    await tick(MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL - 1);
    expect(read).toHaveBeenCalledTimes(callsAtTimeout);
    await tick(1);
    expect(read).toHaveBeenCalledTimes(callsAtTimeout + 1);
  });

  it('should report a server that starts after the timeout as running, and stop', async () => {
    const stuck = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = jest.fn().mockResolvedValue(stuck);
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick(MCP_DEPLOY_PROGRESS_TIMEOUT + MCP_DEPLOY_PROGRESS_POLL_INTERVAL);
    expect(renderResult.result.current.timedOut).toBe(true);

    read.mockResolvedValue(deployment(RUNNING));
    await tick(MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL);
    expect(renderResult.result.current.deployment?.conditions).toEqual(RUNNING);
    expect(renderResult.result.current.timedOut).toBe(false);

    const callsWhenRunning = read.mock.calls.length;
    await tick(MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL * 3);
    expect(read).toHaveBeenCalledTimes(callsWhenRunning);
  });

  it('should keep following the deployment when the details cannot be read', async () => {
    const detailsRead = jest
      .fn()
      .mockResolvedValueOnce(DETAILS)
      .mockRejectedValue(new Error('forbidden'));
    mockGetMcpDeploymentProgress.mockReturnValue(detailsRead);
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    mockReads(accepted, deployment(RUNNING));
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    await tick();
    expect(renderResult.result.current.deployment?.conditions).toEqual(RUNNING);
    expect(renderResult.result.current.details).toEqual(DETAILS);
  });

  it('should drop a read that stalls and still report a slow start after the timeout', async () => {
    const stalled = jest.fn(
      ({ signal }: APIOptions) =>
        new Promise<McpDeployment>((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    mockGetMcpDeployment.mockReturnValue(stalled);
    const created = deployment([]);
    const renderResult = testHook(useMcpDeploymentProgress)(created);

    await tick(MCP_DEPLOY_PROGRESS_POLL_INTERVAL + MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT);
    expect(stalled).toHaveBeenCalledTimes(1);
    expect(renderResult.result.current.timedOut).toBe(false);

    await tick(MCP_DEPLOY_PROGRESS_POLL_INTERVAL);
    expect(stalled).toHaveBeenCalledTimes(2);

    await tick(MCP_DEPLOY_PROGRESS_TIMEOUT);
    expect(renderResult.result.current).toEqual({
      deployment: created,
      details: DETAILS,
      timedOut: true,
      readFailure: undefined,
    });
  });

  it('should stop polling when unmounted', async () => {
    const read = jest.fn().mockResolvedValue(deployment([]));
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]));

    await tick();
    renderResult.unmount();
    await tick(MCP_DEPLOY_PROGRESS_POLL_INTERVAL * 3);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
