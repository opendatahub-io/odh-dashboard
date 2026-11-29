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
  const mockNotificationWarning = jest.fn();
  return {
    ...actual,
    __mockNotificationError: mockNotificationError,
    __mockNotificationWarning: mockNotificationWarning,
    useNotification: () => ({ error: mockNotificationError, warning: mockNotificationWarning }),
  };
});

const mockFetch = jest.requireMock('@odh-dashboard/plugin-core').__mockFetch as jest.Mock;
const mockNotificationError = jest.requireMock('@odh-dashboard/ui-core')
  .__mockNotificationError as jest.Mock;
const mockNotificationWarning = jest.requireMock('@odh-dashboard/ui-core')
  .__mockNotificationWarning as jest.Mock;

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

describe('useDeploymentOutcomeRegistrar — total poll cap', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should emit a timeout warning after exceeding MAX_TOTAL_POLLS and stop', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // Mock the fetch to always return PENDING (never terminal)
    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.PENDING));
    result.current(makeDeployment(), { immediateFailure: true });

    // Verify the registration was created
    expect(registerNotification).toHaveBeenCalledTimes(1);
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    // Simulate 251 polls (MAX_TOTAL_POLLS = 250, so the 251st triggers timeout)
    let lastResponse: { status: string } | undefined;
    for (let i = 0; i < 251; i++) {
      const response = await item.callback(new AbortController().signal);
      lastResponse = response as { status: string };
    }

    // The 251st poll should have returned STOP (not REPOLL)
    expect(lastResponse?.status).toBe('stop');

    // The timeout warning was emitted (not an error)
    expect(mockNotificationWarning).toHaveBeenCalledWith(
      'Deployment status unknown',
      expect.stringContaining('could not be determined'),
    );
    expect(mockNotificationError).not.toHaveBeenCalled();
  });

  it('should still fire the failure toast for a slow failure that lands after 5 min but before the cap', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // 200 polls of PENDING (~10 min — the k8s default ProgressDeadlineSeconds),
    // then the CR reports FAILED_TO_LOAD. The old 100-poll cap would have
    // stopped the watcher at ~5 min and swallowed this verdict.
    const pending = {
      status: {
        state: ModelDeploymentState.PENDING,
        stoppedStates: { isStarting: true },
      },
    };
    const failed = {
      status: {
        state: ModelDeploymentState.FAILED_TO_LOAD,
        stoppedStates: { isFailed: true },
      },
    };
    for (let i = 0; i < 200; i++) {
      mockFetch.mockResolvedValueOnce(pending);
    }
    mockFetch.mockResolvedValue(failed);

    result.current(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    let response: { status: string } | undefined;
    for (let i = 0; i < 202; i++) {
      response = (await item.callback(new AbortController().signal)) as { status: string };
    }

    // The failure was observed and produced the failure toast — not the timeout warning
    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      expect.any(String),
      expect.anything(),
    );
    expect(mockNotificationWarning).not.toHaveBeenCalled();
    expect(response?.status).toBe('stop');
  });

  it('should keep polling past the cap for a deployment observed making progress, without a timeout warning', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // A large model legitimately spends an unbounded time in LOADING (weights
    // download has no k8s deadline). 260 LOADING polls — past MAX_TOTAL_POLLS (250)
    // — then LOADED. The never-progressed timeout must not fire; the watcher must
    // still be alive to observe the terminal state.
    const loading = {
      status: {
        state: ModelDeploymentState.LOADING,
        stoppedStates: { isStarting: true },
      },
    };
    for (let i = 0; i < 260; i++) {
      mockFetch.mockResolvedValueOnce(loading);
    }
    mockFetch.mockResolvedValue({
      status: { state: ModelDeploymentState.LOADED, stoppedStates: { isRunning: true } },
    });

    result.current(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    let response: { status: string } | undefined;
    for (let i = 0; i < 263; i++) {
      response = (await item.callback(new AbortController().signal)) as { status: string };
    }

    // Polls 251–260 (past the cap) still REPOLLed, and the LOADED observation stopped
    // the watcher normally — no false 'status unknown' warning.
    expect(response?.status).toBe('stop');
    expect(mockNotificationWarning).not.toHaveBeenCalled();
    expect(mockNotificationError).not.toHaveBeenCalled();
  });

  it('should NOT trigger the timeout when the deployment reaches a terminal state quickly', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // PENDING then LOADED (terminal)
    mockFetch
      .mockResolvedValueOnce({
        status: {
          state: ModelDeploymentState.PENDING,
          stoppedStates: { isStarting: true },
        },
      })
      .mockResolvedValue({
        status: { state: ModelDeploymentState.LOADED, stoppedStates: { isRunning: true } },
      });

    result.current(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    // First poll: PENDING → REPOLL
    const first = await item.callback(new AbortController().signal);
    expect((first as { status: string }).status).toBe('repoll');

    // Second poll: LOADED → confirm running → STOP
    await item.callback(new AbortController().signal);
    const third = await item.callback(new AbortController().signal);
    expect((third as { status: string }).status).toBe('stop');

    // Only 3 polls total — far below the cap
    expect(mockNotificationError).not.toHaveBeenCalled();
  });
});
