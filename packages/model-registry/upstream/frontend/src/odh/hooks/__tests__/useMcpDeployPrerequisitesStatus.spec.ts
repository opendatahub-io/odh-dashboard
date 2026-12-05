import { act } from '@testing-library/react';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpDeployPrerequisitesStatus, {
  MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL,
} from '~/odh/hooks/useMcpDeployPrerequisitesStatus';
import {
  McpDeployPrerequisitesStatus,
  McpPrerequisiteNames,
  McpPrerequisiteState,
} from '~/odh/types/mcpDeploymentTypes';

jest.mock('~/odh/api/mcpCatalogDeployment/service', () => ({
  getMcpDeployPrerequisites: jest.fn(),
}));

const mockGetMcpDeployPrerequisites = jest.mocked(getMcpDeployPrerequisites);

const flushPromises = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) {
      // eslint-disable-next-line no-await-in-loop
      await Promise.resolve();
    }
  });

const NAMES: McpPrerequisiteNames = {
  serviceAccounts: ['mcp-viewer'],
  configMaps: ['openshift-mcp-server-config'],
  secrets: [],
};

const statusFor = (state: McpPrerequisiteState): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state }],
  configMaps: [{ name: 'openshift-mcp-server-config', state }],
  secrets: [],
});

const mockResponses = (...responses: Promise<McpDeployPrerequisitesStatus>[]) => {
  const call = jest.fn();
  responses.forEach((response) => call.mockReturnValueOnce(response));
  mockGetMcpDeployPrerequisites.mockReturnValue(call);
  return call;
};

describe('useMcpDeployPrerequisitesStatus', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should not fetch before a project is chosen', async () => {
    const call = mockResponses();
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)(undefined, NAMES);
    await flushPromises();

    expect(renderResult.result.current).toEqual({ status: undefined, isChecking: false });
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

    expect(renderResult.result.current).toEqual({ status: undefined, isChecking: false });
    expect(call).not.toHaveBeenCalled();
  });

  it('should return the status for the chosen project', async () => {
    const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.FOUND)));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    expect(renderResult.result.current).toEqual({ status: undefined, isChecking: true });

    await flushPromises();

    expect(mockGetMcpDeployPrerequisites).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(call).toHaveBeenCalledWith(expect.anything(), NAMES);
    expect(renderResult.result.current).toEqual({
      status: statusFor(McpPrerequisiteState.FOUND),
      isChecking: false,
    });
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
    expect(renderResult.result.current.status).toEqual(statusFor(McpPrerequisiteState.FOUND));

    renderResult.rerender('other-ns', NAMES);
    await flushPromises();
    // The new project is being checked, so its rows say so instead of showing the old answer.
    expect(renderResult.result.current).toEqual({ status: undefined, isChecking: true });

    await act(async () => {
      resolveSecond(statusFor(McpPrerequisiteState.MISSING));
    });
    await flushPromises();
    expect(renderResult.result.current).toEqual({
      status: statusFor(McpPrerequisiteState.MISSING),
      isChecking: false,
    });
  });

  describe('asking again', () => {
    beforeEach(() => {
      jest.useFakeTimers();
    });

    afterEach(() => {
      jest.useRealTimers();
    });

    const advance = () =>
      act(async () => {
        jest.advanceTimersByTime(MCP_DEPLOY_PREREQUISITES_POLL_INTERVAL);
      });

    it('should ask again while something is missing and stop once it is found', async () => {
      const call = mockResponses(
        Promise.resolve(statusFor(McpPrerequisiteState.MISSING)),
        Promise.resolve(statusFor(McpPrerequisiteState.FOUND)),
      );
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();
      expect(renderResult.result.current.status).toEqual(statusFor(McpPrerequisiteState.MISSING));

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(2);
      // The rows keep their answer while the project is asked again.
      expect(renderResult.result.current).toEqual({
        status: statusFor(McpPrerequisiteState.FOUND),
        isChecking: false,
      });

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(2);
    });

    it('should not ask again when nothing is missing', async () => {
      const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.FOUND)));
      testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(1);
    });

    it('should not wait for a ConfigMap that deploying creates', async () => {
      const call = mockResponses(
        Promise.resolve({
          serviceAccounts: [{ name: 'mcp-viewer', state: McpPrerequisiteState.FOUND }],
          configMaps: [
            { name: 'openshift-mcp-server-config', state: McpPrerequisiteState.MISSING },
          ],
          secrets: [],
        }),
      );
      testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES, ['openshift-mcp-server-config']);
      await flushPromises();

      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(1);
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
      // The second check is still out after two more intervals, and is left to finish.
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
      expect(renderResult.result.current.status).toEqual(statusFor(McpPrerequisiteState.FOUND));
    });

    it('should stop asking once there is no project to ask', async () => {
      const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.MISSING)));
      const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
      await flushPromises();

      renderResult.rerender(undefined, NAMES);
      await advance();
      await flushPromises();
      expect(call).toHaveBeenCalledTimes(1);
    });
  });

  it('should return nothing when the check fails', async () => {
    mockResponses(Promise.reject(new Error('forbidden')));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();

    // A failed check is over, so nothing keeps spinning.
    expect(renderResult.result.current).toEqual({ status: undefined, isChecking: false });
  });
});
