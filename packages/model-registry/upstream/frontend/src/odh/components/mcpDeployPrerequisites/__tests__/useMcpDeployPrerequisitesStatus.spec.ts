import { act } from '@testing-library/react';
import { standardUseFetchState, testHook } from '~/__tests__/unit/testUtils/hooks';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpDeployPrerequisitesStatus from '~/odh/components/mcpDeployPrerequisites/useMcpDeployPrerequisitesStatus';
import { MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL } from '~/odh/components/mcpDeployPrerequisites/const';
import {
  McpAccessState,
  McpDeployPrerequisitesStatus,
  McpPrerequisiteNames,
  McpPrerequisiteState,
} from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  getMcpDeployPrerequisites: jest.fn(),
}));

const mockGetMcpDeployPrerequisites = jest.mocked(getMcpDeployPrerequisites);

/** Lets pending promises settle and React apply the state updates, without moving the clock. */
const flushPromises = () => act(() => jest.advanceTimersByTimeAsync(0));

const NAMES: McpPrerequisiteNames = {
  serviceAccounts: ['mcp-viewer'],
  configMaps: ['openshift-mcp-server-config'],
  secrets: [],
};

const statusFor = (state: McpPrerequisiteState): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state }],
  configMaps: [{ name: 'openshift-mcp-server-config', state }],
  secrets: [],
  configMapCreateAccess: McpAccessState.ALLOWED,
});

const UNAVAILABLE = new Error('unavailable');

type PendingCall = {
  namespace: string;
  signal: AbortSignal;
  resolve: (status: McpDeployPrerequisitesStatus) => void;
  reject: (error: Error) => void;
};

/** Every request stays open until the test answers it or it is aborted, as a real one does. */
const mockPendingCalls = (): PendingCall[] => {
  const calls: PendingCall[] = [];
  mockGetMcpDeployPrerequisites.mockImplementation(
    (_hostPath, queryParams) => (opts) =>
      new Promise<McpDeployPrerequisitesStatus>((resolve, reject) => {
        if (!opts.signal) {
          throw new Error('the request cannot be cancelled');
        }
        opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
        calls.push({
          namespace: String(queryParams?.namespace),
          signal: opts.signal,
          resolve,
          reject,
        });
      }),
  );
  return calls;
};

const mockResponses = (...responses: Promise<McpDeployPrerequisitesStatus>[]) => {
  const call = jest.fn();
  responses.forEach((response) => call.mockReturnValueOnce(response));
  mockGetMcpDeployPrerequisites.mockReturnValue(call);
  return call;
};

describe('useMcpDeployPrerequisitesStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should not fetch before a project is chosen', async () => {
    const call = mockResponses();
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)(undefined, NAMES);
    await flushPromises();

    expect(renderResult.result.current).toEqual(standardUseFetchState(null));
    expect(call).not.toHaveBeenCalled();
  });

  it('should not fetch when there is nothing to check', async () => {
    const call = mockResponses();
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', {
      serviceAccounts: [],
      configMaps: [],
      secrets: [],
    });
    await flushPromises();

    expect(renderResult.result.current).toEqual(standardUseFetchState(null));
    expect(call).not.toHaveBeenCalled();
  });

  it('should return the status for the chosen project', async () => {
    const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.FOUND)));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    expect(renderResult.result.current).toEqual(standardUseFetchState(null));

    await flushPromises();

    expect(mockGetMcpDeployPrerequisites).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(call).toHaveBeenCalledWith(expect.anything(), NAMES);
    expect(renderResult.result.current).toEqual(
      standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
    );
  });

  it('should not fetch again for equal names in a new object', async () => {
    const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.FOUND)));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();

    renderResult.rerender('team-ns', {
      serviceAccounts: [...NAMES.serviceAccounts],
      configMaps: [...NAMES.configMaps],
      secrets: [],
    });
    expect(renderResult.result.current).toEqual(
      standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
    );
    await flushPromises();

    expect(call).toHaveBeenCalledTimes(1);
  });

  it('should fetch again for different names', async () => {
    const call = mockResponses(
      Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
    );
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();

    renderResult.rerender('team-ns', { ...NAMES, secrets: ['db-credentials'] });
    await flushPromises();

    expect(call).toHaveBeenCalledTimes(2);
  });

  it('should ask again when told to', async () => {
    const call = mockResponses(
      Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      Promise.resolve(statusFor(McpPrerequisiteState.MISSING)),
    );
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();
    expect(call).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderResult.result.current[3]();
    });
    await flushPromises();

    expect(call).toHaveBeenCalledTimes(2);
    expect(renderResult.result.current[0]).toEqual(statusFor(McpPrerequisiteState.MISSING));
  });

  it('should not show the previous project status after switching projects', async () => {
    let resolveSecond: (status: McpDeployPrerequisitesStatus) => void = () => undefined;
    mockResponses(
      Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      new Promise((resolve) => {
        resolveSecond = resolve;
      }),
    );
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();
    expect(renderResult.result.current[0]).toEqual(statusFor(McpPrerequisiteState.FOUND));

    renderResult.rerender('other-ns', NAMES);
    await flushPromises();
    expect(renderResult.result.current).toEqual(standardUseFetchState(null));

    await act(async () => {
      resolveSecond(statusFor(McpPrerequisiteState.MISSING));
    });
    await flushPromises();
    expect(renderResult.result.current).toEqual(
      standardUseFetchState(statusFor(McpPrerequisiteState.MISSING), true),
    );
  });

  describe('asking again', () => {
    const advance = () =>
      act(async () => {
        jest.advanceTimersByTime(MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL);
      });

    it('should keep asking while something is missing and after it is found', async () => {
      const call = mockResponses(
        Promise.resolve(statusFor(McpPrerequisiteState.MISSING)),
        Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
        Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      );
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      expect(renderResult.result.current[0]).toEqual(statusFor(McpPrerequisiteState.MISSING));

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(2);
      // The rows keep their answer while the project is asked again.
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
      );

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(3);
    });

    it('should keep asking when the project could say nothing about any name', async () => {
      const call = mockResponses(
        Promise.resolve(statusFor(McpPrerequisiteState.UNKNOWN)),
        Promise.resolve(statusFor(McpPrerequisiteState.UNKNOWN)),
        Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      );
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.UNKNOWN), true),
      );
      expect(jest.getTimerCount()).toBe(1);

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(2);

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(3);
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
      );
    });

    it('should not ask beside a first check that is slow', async () => {
      const calls = mockPendingCalls();
      testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      expect(jest.getTimerCount()).toBe(0);

      await advance();
      await advance();
      await flushPromises();
      expect(calls).toHaveLength(1);
      expect(calls[0].signal.aborted).toBe(false);
    });

    it('should time the next check from the answer, not cut a slow check off', async () => {
      let resolveSecond: (status: McpDeployPrerequisitesStatus) => void = () => undefined;
      const call = mockResponses(
        Promise.resolve(statusFor(McpPrerequisiteState.MISSING)),
        new Promise((resolve) => {
          resolveSecond = resolve;
        }),
        Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      );
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();

      await advance();
      expect(call).toHaveBeenCalledTimes(2);
      await advance();
      await advance();
      expect(call).toHaveBeenCalledTimes(2);
      expect(call.mock.calls[1][0].signal.aborted).toBe(false);

      await act(async () => {
        resolveSecond(statusFor(McpPrerequisiteState.MISSING));
      });
      await flushPromises();
      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(3);
      expect(renderResult.result.current[0]).toEqual(statusFor(McpPrerequisiteState.FOUND));
    });

    it('should stop asking, and drop the check that is out, when it goes away', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await advance();
      expect(calls).toHaveLength(2);

      renderResult.unmount();
      expect(calls[1].signal.aborted).toBe(true);
      await flushPromises();
      await advance();
      await advance();
      await flushPromises();
      expect(calls).toHaveLength(2);
    });

    it('should not ask after it goes away while waiting for the next check', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await flushPromises();

      renderResult.unmount();
      await advance();
      await advance();
      await flushPromises();
      expect(calls).toHaveLength(1);
    });

    it('should stop asking about a project once another is chosen', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await advance();
      expect(calls).toHaveLength(2);

      renderResult.rerender('other-ns', NAMES);
      await flushPromises();
      expect(calls.map((call) => call.namespace)).toEqual(['team-ns', 'team-ns', 'other-ns']);
      expect(calls[1].signal.aborted).toBe(true);

      await advance();
      await advance();
      await flushPromises();
      expect(calls).toHaveLength(3);
      expect(calls[2].signal.aborted).toBe(false);

      await act(async () => calls[2].resolve(statusFor(McpPrerequisiteState.FOUND)));
      await advance();
      await flushPromises();
      expect(calls.map((call) => call.namespace).slice(3)).toEqual(['other-ns']);
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
      );
    });

    it('should drop the next check once there is no project to ask', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await flushPromises();
      expect(jest.getTimerCount()).toBe(1);

      renderResult.rerender(undefined, NAMES);
      expect(jest.getTimerCount()).toBe(0);
      expect(renderResult.result.current).toEqual(standardUseFetchState(null));
    });

    it('should report a first check that failed, ask again, and drop the error once a check succeeds', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      expect(renderResult.result.current).toEqual(standardUseFetchState(null));
      await act(async () => calls[0].reject(UNAVAILABLE));
      await flushPromises();
      expect(renderResult.result.current).toEqual(standardUseFetchState(null, false, UNAVAILABLE));

      await advance();
      expect(calls).toHaveLength(2);
      await act(async () => calls[1].reject(UNAVAILABLE));
      await flushPromises();
      expect(renderResult.result.current).toEqual(standardUseFetchState(null, false, UNAVAILABLE));

      await advance();
      expect(calls).toHaveLength(3);
      await act(async () => calls[2].resolve(statusFor(McpPrerequisiteState.FOUND)));
      await flushPromises();
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
      );

      await advance();
      await flushPromises();
      expect(calls).toHaveLength(4);
    });

    it('should keep the last answer beside the error, and ask again, after a later check that failed', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await advance();
      await act(async () => calls[1].reject(UNAVAILABLE));
      await flushPromises();
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.MISSING), true, UNAVAILABLE),
      );

      await advance();
      expect(calls).toHaveLength(3);
      await act(async () => calls[2].resolve(statusFor(McpPrerequisiteState.FOUND)));
      await flushPromises();
      expect(renderResult.result.current).toEqual(
        standardUseFetchState(statusFor(McpPrerequisiteState.FOUND), true),
      );
    });

    it('should ask again on the same timer after a check asked for by hand failed', async () => {
      const calls = mockPendingCalls();
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      await act(async () => calls[0].resolve(statusFor(McpPrerequisiteState.MISSING)));
      await flushPromises();
      expect(jest.getTimerCount()).toBe(1);

      await act(async () => {
        renderResult.result.current[3]();
      });
      await act(async () => calls[1].reject(UNAVAILABLE));
      await flushPromises();
      expect(jest.getTimerCount()).toBe(1);
      await advance();
      expect(calls).toHaveLength(3);
    });
  });
});
