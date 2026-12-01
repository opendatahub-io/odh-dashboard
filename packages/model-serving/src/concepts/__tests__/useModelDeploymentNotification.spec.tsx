import * as React from 'react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import { NotificationWatcherContext, type NotificationWatcherItem } from '@odh-dashboard/ui-core';
import { AreaContext, SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { ModelDeploymentState } from '@odh-dashboard/model-serving/shared';
import { ModelServingDataContext } from '../../shared/contexts/ModelServingDataContext';
import type { Deployment } from '../../../extension-points';
import {
  useDeploymentOutcomeRegistrar,
  useModelDeploymentNotification,
} from '../useModelDeploymentNotification';

jest.mock('@odh-dashboard/plugin-core', () => {
  const mockFetch = jest.fn();
  const state = { extensionsLoaded: true };
  return {
    __mockFetch: mockFetch,
    __mockState: state,
    useResolvedExtensions: () => [
      [
        {
          type: 'model-serving.platform/fetch-deployment-status',
          properties: { platform: 'llmd-serving', fetch: mockFetch },
        },
      ],
      state.extensionsLoaded,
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
const mockPluginState = jest.requireMock('@odh-dashboard/plugin-core').__mockState as {
  extensionsLoaded: boolean;
};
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
  model: makeDeployment().model,
  status: {
    state,
    message: `status: ${state}`,
    // Mirror getModelDeploymentStoppedStates so polls follow reachable sequences.
    stoppedStates: {
      isStarting: [
        ModelDeploymentState.PENDING,
        ModelDeploymentState.LOADING,
        ModelDeploymentState.STANDBY,
        ModelDeploymentState.UNKNOWN,
      ].includes(state),
      isRunning: [ModelDeploymentState.LOADED, ModelDeploymentState.FAILED_TO_LOAD].includes(state),
    },
  },
});

const makeWatcherWrapper = (
  registerNotification: jest.Mock,
  confirmDeploymentReadiness = false,
) => {
  const servingData = { deploymentPolicy: { confirmDeploymentReadiness } };
  const WatcherWrapper: React.FC<{ children?: React.ReactNode }> = ({ children }) => (
    <NotificationWatcherContext.Provider value={makeWatcherValue(registerNotification)}>
      <ModelServingDataContext.Provider value={servingData}>
        {children}
      </ModelServingDataContext.Provider>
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

beforeEach(() => {
  jest.clearAllMocks();
  mockFetch.mockReset();
});

describe('useDeploymentOutcomeRegistrar', () => {
  it('should pass the fetch options and stop silently when the in-flight request is cancelled', async () => {
    const controller = new AbortController();
    const registerNotification = jest.fn();
    const WatcherWrapper = makeWatcherWrapper(registerNotification);
    const areaValue: React.ContextType<typeof AreaContext> = {
      dscStatus: null,
      dsciStatus: null,
      areasStatus: {
        [SupportedArea.KUEUE]: {
          status: true,
          devFlags: null,
          featureFlags: null,
          reliantAreas: null,
          requiredCapabilities: null,
          requiredComponents: null,
        },
      },
    };
    const servingData = { deploymentPolicy: { allowForbiddenPodList: true } };
    const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <AreaContext.Provider value={areaValue}>
        <WatcherWrapper>
          <ModelServingDataContext.Provider value={servingData}>
            {children}
          </ModelServingDataContext.Provider>
        </WatcherWrapper>
      </AreaContext.Provider>
    );
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), { wrapper: Wrapper });
    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    mockFetch.mockImplementationOnce(async () => {
      controller.abort();
      return statusResult(ModelDeploymentState.FAILED_TO_LOAD);
    });

    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;
    await expect(item.callback(controller.signal)).resolves.toEqual({ status: 'stop' });
    expect(mockFetch).toHaveBeenCalledWith('test-deployment', 'test-project', {
      signal: controller.signal,
      includeKueue: true,
      allowForbiddenPodList: true,
    });
    expect(mockNotificationError).not.toHaveBeenCalled();
    expect(mockNotificationWarning).not.toHaveBeenCalled();
  });

  it.each([null, new Error('HTTP 404')])(
    'should stop silently when fetching a deleted deployment yields %p',
    async (outcome) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification),
      });
      result.current.registerDeploymentOutcome(makeDeployment());
      if (outcome) {
        mockFetch.mockRejectedValueOnce(outcome);
      } else {
        mockFetch.mockResolvedValueOnce(null);
      }

      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).not.toHaveBeenCalled();
      expect(mockNotificationWarning).not.toHaveBeenCalled();
    },
  );

  it('should report failed Pod diagnostics once and still report the eventual deployment failure', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    const pending = {
      ...statusResult(ModelDeploymentState.PENDING),
      podDiscovery: { error: new Error('upstream timed out') },
    };
    mockFetch
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(pending)
      .mockResolvedValueOnce(statusResult(ModelDeploymentState.FAILED_TO_LOAD));

    await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
    await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
    expect(mockNotificationWarning).toHaveBeenCalledTimes(1);
    expect(mockNotificationWarning).toHaveBeenCalledWith(
      'Deployment pod diagnostics unavailable',
      expect.stringContaining('upstream timed out'),
    );
    await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      expect.any(String),
      expect.anything(),
    );
  });

  it('should report a status error even when the resource name contains 404', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment());
    mockFetch.mockRejectedValueOnce(new Error('HTTP 403: model-404 is forbidden'));

    await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
    expect(mockNotificationError).toHaveBeenCalledWith(
      'Error checking model deployment',
      'HTTP 403: model-404 is forbidden',
    );
  });

  it('notifies on a first-poll failure when immediateFailure is set (wizard-created deployments)', async () => {
    const registerNotification = jest.fn();
    const { result: register } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    register.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });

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
    register.current.registerDeploymentOutcome(makeDeployment());

    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const callbackResult = await runCallback(registerNotification);

    expect(mockNotificationError).not.toHaveBeenCalled();
    expect(callbackResult.status).toBe('stop');
  });

  it.each([ModelDeploymentState.LOADED, ModelDeploymentState.FAILED_TO_LOAD])(
    'waits through repeated stale %s before reporting an edit failure',
    async (staleState) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification),
      });
      result.current.registerDeploymentOutcome(makeDeployment(), {
        waitForEditReconciliation: true,
      });

      mockFetch
        .mockResolvedValueOnce(statusResult(staleState))
        .mockResolvedValueOnce(statusResult(staleState))
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING))
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.FAILED_TO_LOAD));

      for (let poll = 0; poll < 3; poll += 1) {
        await expect(runCallback(registerNotification)).resolves.toMatchObject({
          status: 'repoll',
        });
      }
      expect(mockNotificationError).not.toHaveBeenCalled();
      await expect(runCallback(registerNotification)).resolves.toMatchObject({ status: 'stop' });
      expect(mockNotificationError).toHaveBeenCalledTimes(1);
    },
  );

  it.each([ModelDeploymentState.LOADED, ModelDeploymentState.FAILED_TO_LOAD])(
    'uses the observed generation to settle an edit at %s',
    async (finalState) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification),
      });
      const deployment = makeDeployment();
      deployment.model.metadata.generation = 2;
      result.current.registerDeploymentOutcome(deployment, {
        waitForEditReconciliation: true,
        previousGeneration: 1,
      });

      mockFetch
        .mockResolvedValueOnce({
          ...statusResult(ModelDeploymentState.FAILED_TO_LOAD),
          model: { ...deployment.model, status: { observedGeneration: 1 } },
        })
        .mockResolvedValueOnce({
          ...statusResult(finalState),
          model: { ...deployment.model, status: { observedGeneration: 2 } },
        });

      await expect(runCallback(registerNotification)).resolves.toMatchObject({ status: 'repoll' });
      expect(mockNotificationError).not.toHaveBeenCalled();
      await expect(runCallback(registerNotification)).resolves.toMatchObject({ status: 'stop' });
      expect(mockNotificationError).toHaveBeenCalledTimes(
        finalState === ModelDeploymentState.FAILED_TO_LOAD ? 1 : 0,
      );
    },
  );

  it.each([
    [true, true],
    [true, false],
    [false, true],
    [false, false],
  ])(
    'should report an edit failure after the edited generation reports unknown (confirmation: %s, starting: %s)',
    async (confirmReadiness, isStarting) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification, confirmReadiness),
      });
      const deployment = makeDeployment();
      deployment.model.metadata.generation = 2;
      result.current.registerDeploymentOutcome(deployment, {
        waitForEditReconciliation: true,
        previousGeneration: 1,
      });

      const unknown = statusResult(ModelDeploymentState.UNKNOWN);
      const staleFailure = {
        ...statusResult(ModelDeploymentState.FAILED_TO_LOAD),
        model: { ...deployment.model, status: { observedGeneration: 1 } },
      };
      mockFetch
        .mockResolvedValueOnce(staleFailure)
        .mockResolvedValueOnce({
          ...unknown,
          status: {
            ...unknown.status,
            stoppedStates: { ...unknown.status.stoppedStates, isStarting },
          },
          model: { ...deployment.model, status: { observedGeneration: 2 } },
        })
        .mockResolvedValueOnce(staleFailure)
        .mockResolvedValueOnce({
          ...statusResult(ModelDeploymentState.FAILED_TO_LOAD),
          model: { ...deployment.model, status: { observedGeneration: 2 } },
        });

      for (let poll = 0; poll < 3; poll += 1) {
        await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      }
      expect(mockNotificationError).not.toHaveBeenCalled();
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Model deployment failed',
        'status: FailedToLoad',
        expect.anything(),
      );
    },
  );

  it.each([true, false])(
    'should stop watching if a different resource replaces the deployment (confirmation: %s)',
    async (confirmReadiness) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification, confirmReadiness),
      });
      const deployment = makeDeployment();
      deployment.model.metadata.generation = 2;
      result.current.registerDeploymentOutcome(deployment, {
        waitForEditReconciliation: true,
        previousGeneration: 1,
      });

      mockFetch
        .mockResolvedValueOnce({
          ...statusResult(ModelDeploymentState.UNKNOWN),
          model: { ...deployment.model, status: { observedGeneration: 2 } },
        })
        .mockResolvedValueOnce({
          ...statusResult(ModelDeploymentState.FAILED_TO_LOAD),
          model: {
            ...deployment.model,
            metadata: { ...deployment.model.metadata, uid: 'replacement-uid' },
            status: { observedGeneration: 2 },
          },
        });

      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    'should handle an unattributed edit failure after the reconciliation budget (confirmation: %s)',
    async (confirmReadiness) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification, confirmReadiness),
      });
      result.current.registerDeploymentOutcome(makeDeployment(), {
        waitForEditReconciliation: true,
      });
      mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.FAILED_TO_LOAD));

      for (let poll = 0; poll < 10; poll += 1) {
        await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      }
      expect(mockNotificationWarning).not.toHaveBeenCalled();
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).not.toHaveBeenCalled();
      if (confirmReadiness) {
        expect(mockNotificationWarning).toHaveBeenCalledWith(
          'Deployment update status unknown',
          expect.stringContaining('Check the deployment details'),
        );
      } else {
        expect(mockNotificationWarning).not.toHaveBeenCalled();
      }
    },
  );

  it('notifies on a LOADING to FAILED_TO_LOAD transition (weights download fails)', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment());

    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.LOADING));
    const first = await runCallback(registerNotification);
    expect(first.status).toBe('repoll');

    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const second = await runCallback(registerNotification);

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      'status: FailedToLoad',
      expect.anything(),
    );
    expect(second.status).toBe('stop');
  });

  it('notifies on a PENDING to FAILED_TO_LOAD transition (both modes)', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment());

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

  it.each([ModelDeploymentState.LOADED, ModelDeploymentState.FAILED_TO_LOAD])(
    'should confirm a first ready observation on the opted-in host before settling at %s',
    async (finalState) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification, true),
      });
      result.current.registerDeploymentOutcome(makeDeployment());
      mockFetch
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.LOADED))
        .mockResolvedValueOnce(statusResult(finalState));

      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).toHaveBeenCalledTimes(
        finalState === ModelDeploymentState.FAILED_TO_LOAD ? 1 : 0,
      );
    },
  );

  it('should preserve first-poll completion when the host does not require confirmation', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment());
    mockFetch.mockResolvedValueOnce(statusResult(ModelDeploymentState.LOADED));

    await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
  });

  it.each([true, false])(
    'should require fresh readiness confirmation after a queue wait (confirmation: %s)',
    async (confirmReadiness) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification, confirmReadiness),
      });
      result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
      const ready = statusResult(ModelDeploymentState.LOADED);
      mockFetch
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING))
        .mockResolvedValueOnce(ready)
        .mockResolvedValueOnce({
          ...ready,
          status: { ...ready.status, stoppedStates: { isStarting: true, isRunning: false } },
        })
        .mockResolvedValueOnce(ready)
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.FAILED_TO_LOAD));

      for (let poll = 0; poll < 4; poll += 1) {
        await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      }
      expect(mockNotificationError).not.toHaveBeenCalled();
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Model deployment failed',
        'status: FailedToLoad',
        expect.anything(),
      );
    },
  );

  it.each([ModelDeploymentState.LOADED, ModelDeploymentState.FAILED_TO_LOAD])(
    'should report the correct outcome when unconfirmed readiness is followed by %s',
    async (finalState) => {
      const registerNotification = jest.fn();
      const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
        wrapper: makeWatcherWrapper(registerNotification),
      });
      result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });

      mockFetch
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING))
        .mockResolvedValueOnce(statusResult(ModelDeploymentState.LOADED))
        .mockResolvedValueOnce(statusResult(finalState));

      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'repoll' });
      await expect(runCallback(registerNotification)).resolves.toEqual({ status: 'stop' });
      if (finalState === ModelDeploymentState.FAILED_TO_LOAD) {
        expect(mockNotificationError).toHaveBeenCalledWith(
          'Model deployment failed',
          'status: FailedToLoad',
          expect.anything(),
        );
      } else {
        expect(mockNotificationError).not.toHaveBeenCalled();
      }
    },
  );
});

describe('useDeploymentOutcomeRegistrar — extension wait', () => {
  afterEach(() => {
    mockPluginState.extensionsLoaded = true;
  });

  it('warns and stops when fetch-status extensions never resolve', async () => {
    mockPluginState.extensionsLoaded = false;
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });

    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    // MAX_EXTENSION_WAIT_POLLS (30) polls of waiting for extension resolution, then stop
    for (let i = 0; i < 30; i++) {
      const response = (await item.callback(new AbortController().signal)) as { status: string };
      // The watcher must stay alive for the whole wait budget, not stop early
      expect(response.status).toBe('repoll');
    }
    const final = (await item.callback(new AbortController().signal)) as { status: string };

    expect(final.status).toBe('stop');
    expect(mockNotificationWarning).toHaveBeenCalledWith(
      'Deployment status unknown',
      expect.stringContaining('could not be checked'),
    );
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it('picks up extensions that resolve after registration', async () => {
    mockPluginState.extensionsLoaded = false;
    const registerNotification = jest.fn();
    const { result, rerender } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });
    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });

    const first = await runCallback(registerNotification);
    expect(first.status).toBe('repoll');
    expect(mockFetch).not.toHaveBeenCalled();

    mockPluginState.extensionsLoaded = true;
    rerender();

    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.FAILED_TO_LOAD));
    const second = await runCallback(registerNotification);

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      'status: FailedToLoad',
      expect.anything(),
    );
    expect(second.status).toBe('stop');
  });
});

describe('useModelDeploymentNotification', () => {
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
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('should warn once at the cap, slow the polling, and stop after the slow-phase budget', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.PENDING));
    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });

    expect(registerNotification).toHaveBeenCalledTimes(1);
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    // 251 polls: MAX_TOTAL_POLLS (250) exceeded on the 251st — warn once and slow down
    let lastResponse: { status: string; callbackDelay?: number } | undefined;
    for (let i = 0; i < 251; i++) {
      const response = (await item.callback(new AbortController().signal)) as typeof lastResponse;
      // Every poll of the wait budget must keep the watcher alive
      expect(response?.status).toBe('repoll');
      lastResponse = response;
    }

    expect(lastResponse?.status).toBe('repoll');
    expect(lastResponse?.callbackDelay).toBe(30000);
    expect(mockNotificationWarning).toHaveBeenCalledTimes(1);
    expect(mockNotificationWarning).toHaveBeenCalledWith(
      'Deployment status unknown',
      expect.stringContaining('could not be determined'),
    );
    expect(mockNotificationError).not.toHaveBeenCalled();

    // MAX_SLOW_POLLS (120) more slow polls, then the watcher stops — a never-admitted
    // deployment reaches no terminal state, so the watcher must stay bounded
    for (let i = 0; i < 119; i++) {
      const response = (await item.callback(new AbortController().signal)) as typeof lastResponse;
      expect(response?.status).toBe('repoll');
    }
    lastResponse = (await item.callback(new AbortController().signal)) as typeof lastResponse;
    expect(lastResponse?.status).toBe('stop');
    expect(mockNotificationWarning).toHaveBeenCalledTimes(1);
  });

  it('should fire the failure toast for a verdict that lands after the cap (slow phase)', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // 260 polls of PENDING — past MAX_TOTAL_POLLS (250), the watcher warns and slows
    // but keeps watching — then a long-pending (e.g. Kueue-gated) deployment fails.
    // Stopping at the cap would have swallowed this verdict.
    const pending = statusResult(ModelDeploymentState.PENDING);
    const failed = statusResult(ModelDeploymentState.FAILED_TO_LOAD);
    for (let i = 0; i < 260; i++) {
      mockFetch.mockResolvedValueOnce(pending);
    }
    mockFetch.mockResolvedValue(failed);

    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    let response: { status: string } | undefined;
    for (let i = 0; i < 260; i++) {
      response = (await item.callback(new AbortController().signal)) as { status: string };
      expect(response.status).toBe('repoll');
    }
    response = (await item.callback(new AbortController().signal)) as { status: string };

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      expect.any(String),
      expect.anything(),
    );
    expect(mockNotificationWarning).toHaveBeenCalledTimes(1);
    expect(response.status).toBe('stop');
  });

  it('should still fire the failure toast for a slow failure that lands after 5 min but before the cap', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // 200 polls of PENDING (~10 min — the k8s default ProgressDeadlineSeconds),
    // then the CR reports FAILED_TO_LOAD. The old 100-poll cap would have
    // stopped the watcher at ~5 min and swallowed this verdict.
    const pending = statusResult(ModelDeploymentState.PENDING);
    const failed = statusResult(ModelDeploymentState.FAILED_TO_LOAD);
    for (let i = 0; i < 200; i++) {
      mockFetch.mockResolvedValueOnce(pending);
    }
    mockFetch.mockResolvedValue(failed);

    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    let response: { status: string } | undefined;
    for (let i = 0; i < 200; i++) {
      response = (await item.callback(new AbortController().signal)) as { status: string };
      expect(response.status).toBe('repoll');
    }
    response = (await item.callback(new AbortController().signal)) as { status: string };

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Model deployment failed',
      expect.any(String),
      expect.anything(),
    );
    expect(mockNotificationWarning).not.toHaveBeenCalled();
    expect(response.status).toBe('stop');
  });

  it('should keep polling slowly past both budgets for a progressing deployment without a timeout warning', async () => {
    const registerNotification = jest.fn();
    const { result } = renderHook(() => useDeploymentOutcomeRegistrar(), {
      wrapper: makeWatcherWrapper(registerNotification),
    });

    // A large model legitimately spends an unbounded time in LOADING (weights
    // download has no k8s deadline). 380 LOADING polls go past both budgets
    // before LOADED. The never-progressed timeout must not fire and the watcher must
    // still be alive to observe the terminal state.
    const loading = statusResult(ModelDeploymentState.LOADING);
    for (let i = 0; i < 380; i++) {
      mockFetch.mockResolvedValueOnce(loading);
    }
    mockFetch.mockResolvedValue(statusResult(ModelDeploymentState.LOADED));

    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    for (let i = 0; i < 380; i++) {
      await expect(item.callback(new AbortController().signal)).resolves.toEqual(
        i < 250 ? { status: 'repoll' } : { status: 'repoll', callbackDelay: 30_000 },
      );
    }
    // First LOADED observation is recorded; the watcher stays alive to confirm it
    await expect(item.callback(new AbortController().signal)).resolves.toEqual({
      status: 'repoll',
      callbackDelay: 30_000,
    });
    // Second consecutive LOADED confirms the deployment is running — stop
    await expect(item.callback(new AbortController().signal)).resolves.toEqual({ status: 'stop' });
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
      .mockResolvedValueOnce(statusResult(ModelDeploymentState.PENDING))
      .mockResolvedValue(statusResult(ModelDeploymentState.LOADED));

    result.current.registerDeploymentOutcome(makeDeployment(), { immediateFailure: true });
    const item = registerNotification.mock.calls[0][0] as NotificationWatcherItem;

    const first = await item.callback(new AbortController().signal);
    expect((first as { status: string }).status).toBe('repoll');

    await item.callback(new AbortController().signal);
    const third = await item.callback(new AbortController().signal);
    expect((third as { status: string }).status).toBe('stop');

    expect(mockNotificationError).not.toHaveBeenCalled();
  });
});
