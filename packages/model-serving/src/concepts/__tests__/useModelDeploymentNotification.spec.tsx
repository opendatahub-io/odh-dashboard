import * as React from 'react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import { NotificationWatcherContext, type NotificationWatcherItem } from '@odh-dashboard/ui-core';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import type { Deployment } from '../../../extension-points';
import {
  useDeploymentOutcomeRegistrar,
  useModelDeploymentNotification,
} from '../useModelDeploymentNotification';

jest.mock('@odh-dashboard/plugin-core', () => {
  const mockFetch = jest.fn();
  return {
    __mockFetch: mockFetch,
    useResolvedExtensions: () => [
      [
        {
          type: 'model-serving.platform/fetch-deployment-status',
          properties: { platform: 'llmd-serving', fetch: mockFetch },
        },
      ],
      true,
      [],
    ],
  };
});

jest.mock('react-router-dom', () => ({
  useNavigate: () => jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core', () => {
  const actual = jest.requireActual('@odh-dashboard/ui-core');
  const mockNotificationError = jest.fn();
  return {
    ...actual,
    __mockNotificationError: mockNotificationError,
    useNotification: () => ({ error: mockNotificationError }),
  };
});

const mockFetch = jest.requireMock('@odh-dashboard/plugin-core').__mockFetch as jest.Mock;
const mockNotificationError = jest.requireMock('@odh-dashboard/ui-core')
  .__mockNotificationError as jest.Mock;

const makeDeployment = (): Deployment =>
  ({
    modelServingPlatformId: 'llmd-serving',
    model: {
      apiVersion: 'serving.kserve.io/v1alpha2',
      kind: 'LLMInferenceService',
      metadata: { name: 'test-deployment', namespace: 'test-project', uid: 'test-uid' },
      spec: {},
    },
  } as unknown as Deployment);

const statusResult = (state: ModelDeploymentState) => ({
  status: { state, message: `status: ${state}` },
});

const makeWatcherWrapper = (registerNotification: jest.Mock) => {
  const WatcherWrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
    <NotificationWatcherContext.Provider value={makeWatcherValue(registerNotification)}>
      {children}
    </NotificationWatcherContext.Provider>
  );
  return WatcherWrapper;
};

const makeWatcherValue = (registerNotification: jest.Mock) => ({
  registerNotification: registerNotification as unknown as (item: NotificationWatcherItem) => void,
  unregisterNotification: jest.fn(),
});

const runCallback = async (registerNotification: jest.Mock): Promise<{ status: string }> => {
  const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;
  return item.callback(new AbortController().signal);
};

describe('useDeploymentOutcomeRegistrar', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('notifies on a first-poll failure when immediateFailure is set (wizard-created deployments)', async () => {
    const registerNotification = jest.fn();
    const { result: register } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    register.current(makeDeployment(), { immediateFailure: true });

    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const callbackResult = await runCallback(registerNotification);

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      'status: FailedToLoad',
      expect.anything(),
    );
    expect(callbackResult.status).toBe('stop');
  });

  it('does not notify on a first-poll failure without immediateFailure (restart flows)', async () => {
    const registerNotification = jest.fn();
    const { result: register } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    register.current(makeDeployment());

    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const callbackResult = await runCallback(registerNotification);

    expect(mockNotificationError).not.toHaveBeenCalled();
    expect(callbackResult.status).toBe('stop');
  });

  it('notifies on a PENDING to FAILED_TO_LOAD transition (both modes)', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current(makeDeployment());

    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING));
    await runCallback(registerNotification);
    expect(mockNotificationError).not.toHaveBeenCalled();

    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const callbackResult = await runCallback(registerNotification);

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      'status: FailedToLoad',
      expect.anything(),
    );
    expect(callbackResult.status).toBe('stop');
  });

  it('does not notify on a successful deployment', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current(makeDeployment(), { immediateFailure: true });

    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING));
    await runCallback(registerNotification);
    mockFetch.mockResolvedValue({
      status: { state: ModelDeploymentState.LOADED, stoppedStates: { isRunning: true } },
    });
    // The watcher confirms the running state on a consecutive observation before stopping.
    await runCallback(registerNotification);
    const callbackResult = await runCallback(registerNotification);

    expect(mockNotificationError).not.toHaveBeenCalled();
    expect(callbackResult.status).toBe('stop');
  });
});

describe('useModelDeploymentNotification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('registers a watch for the given deployment on demand', () => {
    const registerNotification = jest.fn();
    const deployment = makeDeployment();
    const { result } = renderHook(() => useModelDeploymentNotification(deployment), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    expect(registerNotification).not.toHaveBeenCalled();
    result.current.watchDeployment();
    expect(registerNotification).toHaveBeenCalledTimes(1);
  });
});
