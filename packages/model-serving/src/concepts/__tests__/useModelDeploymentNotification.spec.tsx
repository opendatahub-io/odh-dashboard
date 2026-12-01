import React from 'react';
import { renderHook } from '@testing-library/react';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import {
  NotificationContext,
  NotificationWatcherContext,
  NotificationResponseStatus,
} from '@odh-dashboard/ui-core';
import type { NotificationWatcherItem } from '@odh-dashboard/ui-core/contexts/NotificationWatcherContext';
import { KueueWorkloadStatus } from '@odh-dashboard/k8s-core/kueue/types';
import { ModelDeploymentState } from '../../shared';
import type { Deployment } from '../../../extension-points';
import { mockInferenceServiceK8sResource } from '../../__mocks__/mockInferenceServiceK8sResource';
import { clearAlertedKueueEvents } from '../../hooks/useKueueDeploymentAlerts';
import { useResolvedDeploymentExtension } from '../extensionUtils';
import { useModelDeploymentNotification } from '../useModelDeploymentNotification';

jest.mock('@odh-dashboard/hardware-profiles/shared/kueueUtils', () => ({
  useKueueConfiguration: jest.fn(),
}));
jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('../extensionUtils', () => ({ useResolvedDeploymentExtension: jest.fn() }));

describe('useModelDeploymentNotification', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    clearAlertedKueueEvents();
    jest.mocked(useKueueConfiguration).mockReturnValue({
      isKueueFeatureEnabled: true,
      isProjectKueueEnabled: true,
    } as ReturnType<typeof useKueueConfiguration>);
  });

  it('should emit deduplicated Kueue failure alert once even after leaving deployments', async () => {
    const model: Deployment = {
      modelServingPlatformId: 'kserve',
      model: mockInferenceServiceK8sResource({ displayName: 'myModel' }),
      status: { state: ModelDeploymentState.PENDING },
    };
    const kueueFailed = {
      ...model,
      status: {
        state: ModelDeploymentState.FAILED_TO_LOAD,
        kueueStatus: { status: KueueWorkloadStatus.Failed, timestamp: '2026-11-23T12:00:00Z' },
      },
    };
    const fetch = jest.fn().mockResolvedValueOnce(model).mockResolvedValue(kueueFailed);
    jest.mocked(useResolvedDeploymentExtension).mockReturnValue([
      {
        type: 'model-serving.platform/fetch-deployment-status',
        properties: { platform: 'kserve', fetch },
      },
      true,
      [],
    ]);
    const error = jest.fn();
    const registerNotification = jest.fn<void, [NotificationWatcherItem]>();
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <NotificationContext.Provider
        value={{ error, warning: jest.fn(), success: jest.fn(), info: jest.fn() }}
      >
        <NotificationWatcherContext.Provider
          value={{ registerNotification, unregisterNotification: jest.fn() }}
        >
          {children}
        </NotificationWatcherContext.Provider>
      </NotificationContext.Provider>
    );
    const { result } = renderHook(() => useModelDeploymentNotification(model), { wrapper });
    result.current.watchDeployment();
    const { callback } = registerNotification.mock.calls[0][0];
    const { signal } = new AbortController();
    await callback(signal);
    expect(await callback(signal)).toEqual({ status: NotificationResponseStatus.STOP });
    expect(error).toHaveBeenCalledTimes(1);
    expect(error.mock.calls[0][2]).toHaveLength(2);
  });
});
