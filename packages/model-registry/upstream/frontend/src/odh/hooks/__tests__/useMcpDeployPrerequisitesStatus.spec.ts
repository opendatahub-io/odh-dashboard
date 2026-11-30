import { act } from '@testing-library/react';
import { testHook } from '~/__tests__/unit/testUtils/hooks';
import { getMcpDeployPrerequisites } from '~/odh/api/mcpCatalogDeployment/service';
import useMcpDeployPrerequisitesStatus from '~/odh/hooks/useMcpDeployPrerequisitesStatus';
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
};

const statusFor = (state: McpPrerequisiteState): McpDeployPrerequisitesStatus => ({
  serviceAccounts: [{ name: 'mcp-viewer', state }],
  configMaps: [{ name: 'openshift-mcp-server-config', state }],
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

    expect(renderResult.result.current).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it('should not fetch when there is nothing to check', async () => {
    const call = mockResponses();
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', {
      serviceAccounts: [],
      configMaps: [],
    });
    await flushPromises();

    expect(renderResult.result.current).toBeUndefined();
    expect(call).not.toHaveBeenCalled();
  });

  it('should return the status for the chosen project', async () => {
    const call = mockResponses(Promise.resolve(statusFor(McpPrerequisiteState.FOUND)));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    expect(renderResult.result.current).toBeUndefined();

    await flushPromises();

    expect(mockGetMcpDeployPrerequisites).toHaveBeenCalledWith('', { namespace: 'team-ns' });
    expect(call).toHaveBeenCalledWith(expect.anything(), NAMES);
    expect(renderResult.result.current).toEqual(statusFor(McpPrerequisiteState.FOUND));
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
    expect(renderResult.result.current).toEqual(statusFor(McpPrerequisiteState.FOUND));

    renderResult.rerender('other-ns', NAMES);
    await flushPromises();
    expect(renderResult.result.current).toBeUndefined();

    await act(async () => {
      resolveSecond(statusFor(McpPrerequisiteState.MISSING));
    });
    await flushPromises();
    expect(renderResult.result.current).toEqual(statusFor(McpPrerequisiteState.MISSING));
  });

  it('should return nothing when the check fails', async () => {
    mockResponses(Promise.reject(new Error('forbidden')));
    const renderResult = testHook(useMcpDeployPrerequisitesStatus)('team-ns', NAMES);
    await flushPromises();

    expect(renderResult.result.current).toBeUndefined();
  });
});
