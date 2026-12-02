import { act } from '@testing-library/react';
import type { APIOptions } from 'mod-arch-core';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import { mockMcpDeployment } from '~/__mocks__/mockMcpDeployment';
import { getMcpDeployment, getMcpDeploymentProgress } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpDeploymentProgress, {
  MCP_DEPLOY_PROGRESS_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_REQUEST_TIMEOUT,
  MCP_DEPLOY_PROGRESS_SLOW_POLL_INTERVAL,
  MCP_DEPLOY_PROGRESS_TIMEOUT,
} from '~/odh/hooks/useMcpDeploymentProgress';
import {
  McpConditionStatus,
  McpConditionType,
  type McpDeployment,
  type McpDeploymentCondition,
  type McpDeploymentProgress,
} from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  getMcpDeployment: jest.fn(),
  getMcpDeploymentProgress: jest.fn(),
}));

const mockGetMcpDeployment = jest.mocked(getMcpDeployment);
const mockGetMcpDeploymentProgress = jest.mocked(getMcpDeploymentProgress);

const DETAILS: McpDeploymentProgress = {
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
    const renderResult = testHook(useMcpDeploymentProgress)(undefined, false);
    await tick();

    expect(renderResult.result.current).toEqual({
      deployment: undefined,
      details: undefined,
      timedOut: false,
    });
    expect(read).not.toHaveBeenCalled();
  });

  it('should not poll a deployment that is already running', async () => {
    const read = mockReads();
    const created = deployment(RUNNING);
    const renderResult = testHook(useMcpDeploymentProgress)(created, false);
    await tick();

    expect(renderResult.result.current).toEqual({
      deployment: created,
      details: undefined,
      timedOut: false,
    });
    expect(read).not.toHaveBeenCalled();
    expect(mockGetMcpDeploymentProgress).not.toHaveBeenCalled();
  });

  it('should re-read the deployment until the server is running', async () => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const running = deployment(RUNNING);
    const read = mockReads(accepted, running);
    const created = deployment([]);
    const renderResult = testHook(useMcpDeploymentProgress)(created, false);
    expect(renderResult.result.current.deployment).toBe(created);

    await tick();
    expect(mockGetMcpDeployment).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(read).toHaveBeenCalledWith(expect.anything(), 'my-server');
    expect(mockGetMcpDeploymentProgress).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(renderResult.result.current).toEqual({
      deployment: accepted,
      details: DETAILS,
      timedOut: false,
      checkedAt: expect.any(Number),
    });

    await tick();
    expect(renderResult.result.current).toEqual({
      deployment: running,
      details: DETAILS,
      timedOut: false,
      checkedAt: expect.any(Number),
    });

    await tick();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('should keep the last known state and retry when a read fails', async () => {
    const accepted = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = mockReads(accepted, new Error('network'), deployment(RUNNING));
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]), false);

    await tick();
    await tick();
    expect(renderResult.result.current).toEqual({
      deployment: accepted,
      details: DETAILS,
      timedOut: false,
      checkedAt: expect.any(Number),
    });

    await tick();
    expect(renderResult.result.current.deployment?.conditions).toEqual(RUNNING);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it('should wait for the gateway to register a gateway deployment', async () => {
    const read = jest.fn().mockResolvedValue(deployment(RUNNING));
    mockGetMcpDeployment.mockReturnValue(read);
    testHook(useMcpDeploymentProgress)(deployment([]), true);

    await tick();
    await tick();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('should report a slow start after the timeout and keep checking, less often', async () => {
    const stuck = deployment([condition(McpConditionType.ACCEPTED, McpConditionStatus.TRUE)]);
    const read = jest.fn().mockResolvedValue(stuck);
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]), false);

    // The check that lands on the timeout is the first to report it.
    await tick(MCP_DEPLOY_PROGRESS_TIMEOUT);
    expect(renderResult.result.current).toEqual({
      deployment: stuck,
      details: DETAILS,
      timedOut: true,
      checkedAt: expect.any(Number),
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
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]), false);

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
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]), false);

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
    const renderResult = testHook(useMcpDeploymentProgress)(created, false);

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
      checkedAt: expect.any(Number),
    });
  });

  it('should stop polling when unmounted', async () => {
    const read = jest.fn().mockResolvedValue(deployment([]));
    mockGetMcpDeployment.mockReturnValue(read);
    const renderResult = testHook(useMcpDeploymentProgress)(deployment([]), false);

    await tick();
    renderResult.unmount();
    await tick(MCP_DEPLOY_PROGRESS_POLL_INTERVAL * 3);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
