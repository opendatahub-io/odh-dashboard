import {
  useKueueConfiguration,
  KueueFilteringState,
} from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import React from 'react';
import { act, render, renderHook } from '@testing-library/react';
import {
  NotificationContext,
  NotificationWatcherContext,
  NotificationResponseStatus,
} from '@odh-dashboard/ui-core';
import {
  NotificationWatcherContextProvider,
  type NotificationWatcherItem,
} from '@odh-dashboard/ui-core/contexts/NotificationWatcherContext';
import { FAST_POLL_INTERVAL, POLL_INTERVAL } from '@odh-dashboard/ui-core/utilities';
import {
  KueueWorkloadStatus,
  type KueueWorkloadStatusWithMessage,
} from '@odh-dashboard/k8s-core/kueue/types';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { ModelDeploymentState } from '../../shared';
import {
  type Deployment,
  isModelServingPlatformFetchDeploymentStatus,
} from '../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import {
  clearAlertedKueueEvents,
  notifyKueueDeploymentStatus,
} from '../../hooks/useKueueDeploymentAlerts';
import { useModelDeploymentNotification } from '../useModelDeploymentNotification';

jest.mock('@odh-dashboard/hardware-profiles/shared/kueueUtils', () => ({
  ...jest.requireActual('@odh-dashboard/hardware-profiles/shared/kueueUtils'),
  useKueueConfiguration: jest.fn(),
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn(), useParams: () => ({}) }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: true }),
}));
jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useResolvedExtensions: jest.fn(),
}));

const enabledConfig = {
  isKueueFeatureEnabled: true,
  isProjectKueueEnabled: true,
  isKueueDisabled: false,
  kueueFilteringState: KueueFilteringState.ONLY_KUEUE_PROFILES,
};

describe('useModelDeploymentNotification', () => {
  const error = jest.fn();
  const warning = jest.fn();
  const notifications = { error, warning, success: jest.fn(), info: jest.fn() };
  const fetch = jest.fn();
  const registerNotification = jest.fn<void, [NotificationWatcherItem]>();
  let model: Deployment;
  let kueueFailed: Deployment;
  const snapshot = (
    status: KueueWorkloadStatus,
    details: Pick<KueueWorkloadStatusWithMessage, 'timestamp' | 'workloadName'> = {},
    includeStoppedStates = true,
  ): Deployment => ({
    ...model,
    status: {
      ...(includeStoppedStates ? model.status : {}),
      state: ModelDeploymentState.PENDING,
      kueueStatus: { status, ...details },
    },
  });
  const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <NotificationContext.Provider value={notifications}>
      <NotificationWatcherContext.Provider
        value={{ registerNotification, unregisterNotification: jest.fn() }}
      >
        {children}
      </NotificationWatcherContext.Provider>
    </NotificationContext.Provider>
  );
  const watchDeployment = (savedDeployment = false) => {
    const hook = renderHook(
      () =>
        useModelDeploymentNotification(
          savedDeployment ? undefined : model,
          model.model.metadata.namespace,
        ),
      { wrapper },
    );
    hook.result.current.watchDeployment(savedDeployment ? model : undefined);
    return {
      ...hook,
      callback:
        registerNotification.mock.calls[registerNotification.mock.calls.length - 1][0].callback,
      signal: new AbortController().signal,
    };
  };

  beforeEach(() => {
    jest.clearAllMocks();
    clearAlertedKueueEvents();
    jest.mocked(useKueueConfiguration).mockReturnValue(enabledConfig);
    model = {
      modelServingPlatformId: 'kserve',
      model: mockInferenceServiceK8sResource({ displayName: 'myModel' }),
      status: {
        state: ModelDeploymentState.PENDING,
        stoppedStates: { isStarting: true, isRunning: false, isStopped: false },
      },
    };
    kueueFailed = snapshot(
      KueueWorkloadStatus.Failed,
      { timestamp: '2026-11-23T12:00:00Z' },
      false,
    );
    fetch.mockReset().mockResolvedValueOnce(model).mockResolvedValue(kueueFailed);
    jest.mocked(useResolvedExtensions).mockReturnValue([
      [
        {
          type: 'model-serving.platform/fetch-deployment-status',
          pluginName: 'test',
          uid: 'test-fetch-status',
          properties: { platform: 'kserve', fetch },
        },
      ],
      true,
      [],
    ]);
  });

  it('should use resolved extensions in an already registered callback', async () => {
    const resolved = useResolvedExtensions(isModelServingPlatformFetchDeploymentStatus);
    jest.mocked(useResolvedExtensions).mockReturnValue([[], false, []]);
    const { callback, signal, rerender } = watchDeployment();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.REPOLL });
    expect(fetch).not.toHaveBeenCalled();
    jest.mocked(useResolvedExtensions).mockReturnValue(resolved);
    rerender();
    await callback(signal);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('should wait past the previous failed workload when redeploying', async () => {
    model = snapshot(KueueWorkloadStatus.Failed);
    kueueFailed = model;
    fetch
      .mockReset()
      .mockResolvedValueOnce(kueueFailed)
      .mockResolvedValueOnce(snapshot(KueueWorkloadStatus.Queued))
      .mockResolvedValue(kueueFailed);
    const { callback, signal } = watchDeployment();
    expect(await callback(signal)).toEqual({
      status: NotificationResponseStatus.REPOLL,
      callbackDelay: POLL_INTERVAL,
    });
    expect(error).not.toHaveBeenCalled();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.REPOLL });
    expect(await callback(signal)).toEqual({
      status: NotificationResponseStatus.STOP,
    });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('should report a first-fetch failure for a newly created deployment', async () => {
    fetch.mockReset().mockResolvedValue({
      ...model,
      status: {
        state: ModelDeploymentState.FAILED_TO_LOAD,
        message: 'Failed to load',
        stoppedStates: { isStarting: false, isRunning: false, isStopped: false },
      },
    });
    const { callback, signal } = watchDeployment(true);
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).toHaveBeenCalledWith(
      'Model deployment failed',
      'Failed to load',
      expect.anything(),
    );
  });

  it.each([false, true])(
    'should not show a generic toast after a Kueue failure (deduplicated: %s)',
    async (deduplicated) => {
      if (deduplicated) {
        notifyKueueDeploymentStatus(
          model.model,
          kueueFailed.status?.kueueStatus,
          notifications,
          jest.fn(),
        );
      }
      fetch.mockReset().mockResolvedValue({
        ...kueueFailed,
        status: {
          ...kueueFailed.status,
          state: ModelDeploymentState.FAILED_TO_LOAD,
        },
      });
      const { callback, signal } = watchDeployment(true);
      expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
      expect(error).toHaveBeenCalledTimes(1);
    },
  );

  it.each([false, true])('ignores a superseded poller that later %s', async (reject) => {
    let settle!: (value: Deployment) => void;
    let rejectRequest!: (error: Error) => void;
    fetch.mockReset().mockReturnValueOnce(
      new Promise((resolve, rejectPromise) => {
        settle = resolve;
        rejectRequest = rejectPromise;
      }),
    );
    const old = watchDeployment();
    const pending = old.callback(old.signal);
    expect(fetch).toHaveBeenCalledTimes(1);
    const replacement = watchDeployment();
    if (reject) rejectRequest(new Error('stale failure'));
    else settle(model);
    expect(await pending).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(model);
    expect(await replacement.callback(replacement.signal)).toEqual({
      status: NotificationResponseStatus.REPOLL,
    });
  });

  it('preserves errors from the active poller', async () => {
    fetch.mockReset().mockRejectedValueOnce(new Error('network failure'));
    const { callback, signal } = watchDeployment();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).toHaveBeenCalledWith('Error checking model deployment', 'network failure');
  });

  it('ignores a pending result after the retry deadline', async () => {
    jest.useFakeTimers();
    try {
      let resolveRequest!: (deployment: Deployment) => void;
      fetch.mockReset().mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRequest = resolve;
        }),
      );
      const { callback, signal } = watchDeployment();
      const pending = callback(signal);
      jest.advanceTimersByTime(10 * 60 * 1000);
      resolveRequest(model);
      expect(await pending).toEqual({ status: NotificationResponseStatus.STOP });
      expect(error).not.toHaveBeenCalled();
      expect(warning).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('should stop polling after the finite retry deadline', async () => {
    jest.useFakeTimers();
    try {
      const { callback, signal } = watchDeployment();
      jest.advanceTimersByTime(10 * 60 * 1000);
      expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
      expect(fetch).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([
    [KueueWorkloadStatus.Preempted, false, false],
    [KueueWorkloadStatus.Preempted, true, false],
    [KueueWorkloadStatus.Inadmissible, false, false],
    [KueueWorkloadStatus.Inadmissible, true, false],
    [KueueWorkloadStatus.Preempted, false, true],
  ] as const)(
    'should keep polling after %s away from the list (queued: %s, running: %s)',
    async (status, queued, running) => {
      jest.useFakeTimers();
      const Starter: React.FC = () => {
        const { watchDeployment: start } = useModelDeploymentNotification(model);
        React.useEffect(() => start(), [start]);
        return null;
      };
      const App: React.FC<{ showStarter: boolean }> = ({ showStarter }) => (
        <NotificationContext.Provider value={notifications}>
          <NotificationWatcherContextProvider>
            {showStarter ? <Starter /> : null}
          </NotificationWatcherContextProvider>
        </NotificationContext.Provider>
      );
      fetch
        .mockReset()
        .mockResolvedValueOnce(snapshot(status))
        .mockResolvedValueOnce(snapshot(status));
      if (queued) fetch.mockResolvedValueOnce(snapshot(KueueWorkloadStatus.Queued));
      fetch.mockResolvedValue(
        running
          ? {
              ...model,
              status: {
                state: ModelDeploymentState.LOADED,
                stoppedStates: { isRunning: true, isStarting: false, isStopped: false },
                kueueStatus: { status: KueueWorkloadStatus.Running },
              },
            }
          : snapshot(KueueWorkloadStatus.Failed),
      );
      const app = render(<App showStarter />);
      try {
        await act(async () => {
          await Promise.resolve();
        });
        app.rerender(<App showStarter={false} />);
        expect(warning).toHaveBeenCalledTimes(1);
        await act(async () => jest.advanceTimersByTimeAsync(FAST_POLL_INTERVAL));
        expect(warning).toHaveBeenCalledTimes(1);
        expect(fetch).toHaveBeenCalledTimes(1);
        await act(async () => jest.advanceTimersByTimeAsync(POLL_INTERVAL - FAST_POLL_INTERVAL));
        if (queued) await act(async () => jest.advanceTimersByTimeAsync(FAST_POLL_INTERVAL));
        await act(async () => jest.advanceTimersByTimeAsync(POLL_INTERVAL));
        expect(error).toHaveBeenCalledTimes(running ? 0 : 1);
        if (running) await act(async () => jest.advanceTimersByTimeAsync(FAST_POLL_INTERVAL));
        const calls = fetch.mock.calls.length;
        await act(async () => jest.advanceTimersByTimeAsync(FAST_POLL_INTERVAL * 2));
        expect(fetch).toHaveBeenCalledTimes(calls);
      } finally {
        app.unmount();
        jest.useRealTimers();
      }
    },
  );

  it('should notify a new inadmissible episode after poll-only recovery', async () => {
    const inadmissible = snapshot(KueueWorkloadStatus.Inadmissible);
    fetch
      .mockReset()
      .mockResolvedValueOnce(inadmissible)
      .mockResolvedValueOnce(model)
      .mockResolvedValueOnce(snapshot(KueueWorkloadStatus.Queued))
      .mockResolvedValue({
        ...inadmissible,
        status: {
          ...inadmissible.status,
          kueueStatus: { status: KueueWorkloadStatus.Inadmissible, workloadName: 'new-workload' },
        },
      });
    const { callback, signal } = watchDeployment();
    for (let index = 0; index < 4; index++) {
      expect(await callback(signal)).toEqual({
        status: NotificationResponseStatus.REPOLL,
        ...((index === 0 || index === 3) && { callbackDelay: POLL_INTERVAL }),
      });
    }
    expect(warning).toHaveBeenCalledTimes(2);
  });

  it('should use the latest Kueue configuration in the registered callback', async () => {
    jest.mocked(useKueueConfiguration).mockReturnValue({
      ...enabledConfig,
      isProjectKueueEnabled: false,
    });
    const { callback, signal, rerender, unmount } = watchDeployment();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.REPOLL });
    jest.mocked(useKueueConfiguration).mockReturnValue(enabledConfig);
    rerender();
    expect(registerNotification).toHaveBeenCalledTimes(1);
    unmount();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it('should stop without notifying when the deployment has been replaced', async () => {
    kueueFailed.model = {
      ...model.model,
      metadata: { ...model.model.metadata, uid: 'replacement-uid' },
    };
    const { callback, signal } = watchDeployment();
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.REPOLL });
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).not.toHaveBeenCalled();
    expect(warning).not.toHaveBeenCalled();
  });
});
