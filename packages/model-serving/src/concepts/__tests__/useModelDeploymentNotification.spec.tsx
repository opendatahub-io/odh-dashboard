import {
  useKueueConfiguration,
  KueueFilteringState,
} from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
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
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { ModelDeploymentState } from '../../shared';
import {
  type Deployment,
  isModelServingPlatformFetchDeploymentStatus,
} from '../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import {
  clearAlertedKueueEvents,
  useKueueDeploymentAlerts,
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
  const fetch = jest.fn();
  const registerNotification = jest.fn<void, [NotificationWatcherItem]>();
  let model: Deployment;
  let kueueFailed: Deployment;
  const snapshot = (status: KueueWorkloadStatus): Deployment => ({
    ...model,
    status: {
      ...model.status,
      state: ModelDeploymentState.PENDING,
      kueueStatus: { status },
    },
  });
  const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
    <NotificationContext.Provider value={{ error, warning, success: jest.fn(), info: jest.fn() }}>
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
      callback: registerNotification.mock.calls[0][0].callback,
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
    kueueFailed = {
      ...model,
      status: {
        state: ModelDeploymentState.PENDING,
        kueueStatus: { status: KueueWorkloadStatus.Failed, timestamp: '2026-11-23T12:00:00Z' },
      },
    };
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
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).toHaveBeenCalledTimes(1);
  });

  it.each([
    KueueWorkloadStatus.Failed,
    KueueWorkloadStatus.Inadmissible,
    KueueWorkloadStatus.Preempted,
  ])(
    'should notify a Pending deployment %s once after list baselining and navigation',
    async (status) => {
      kueueFailed.status = {
        state: ModelDeploymentState.PENDING,
        kueueStatus: { status, timestamp: '2026-11-23T12:00:00Z' },
      };
      const notify = status === KueueWorkloadStatus.Failed ? error : warning;
      const { callback, signal, unmount } = watchDeployment(status !== KueueWorkloadStatus.Failed);
      expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.REPOLL });
      // The list sees the event before the startup poller's next tick.
      const list = renderHook(
        () =>
          useKueueDeploymentAlerts([kueueFailed], true, [
            mockProjectK8sResource({ k8sName: model.model.metadata.namespace, enableKueue: true }),
          ]),
        { wrapper },
      );
      expect(notify).not.toHaveBeenCalled();
      list.unmount();
      unmount();
      expect(await callback(signal)).toEqual({
        status:
          status === KueueWorkloadStatus.Failed
            ? NotificationResponseStatus.STOP
            : NotificationResponseStatus.REPOLL,
        ...(status !== KueueWorkloadStatus.Failed && { callbackDelay: POLL_INTERVAL }),
      });
      expect(notify).toHaveBeenCalledTimes(1);
    },
  );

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
      const notifications = { error, warning, success: jest.fn(), info: jest.fn() };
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
      .mockResolvedValue(inadmissible);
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
