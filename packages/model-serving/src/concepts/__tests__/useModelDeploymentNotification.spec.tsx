import React from 'react';
import { renderHook } from '@testing-library/react';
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
import { useResolvedDeploymentExtension } from '../extensionUtils';
import { useModelDeploymentNotification } from '../useModelDeploymentNotification';

jest.mock('react-router-dom', () => ({ useNavigate: () => jest.fn() }));
jest.mock('../extensionUtils', () => ({ useResolvedDeploymentExtension: jest.fn() }));

describe('useModelDeploymentNotification', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([true, false])(
    'should preserve startup failures and avoid duplicate Kueue failures (Kueue: %s)',
    async (isKueueFailure) => {
      const model: Deployment = {
        modelServingPlatformId: 'kserve',
        model: mockInferenceServiceK8sResource({}),
        status: { state: ModelDeploymentState.PENDING },
      };
      const fetch = jest
        .fn()
        .mockResolvedValueOnce(model)
        .mockResolvedValueOnce({
          ...model,
          status: {
            state: ModelDeploymentState.FAILED_TO_LOAD,
            message: 'Model failed',
            kueueStatus: isKueueFailure ? { status: KueueWorkloadStatus.Failed } : null,
          },
        });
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
      expect(error).toHaveBeenCalledTimes(isKueueFailure ? 0 : 1);
    },
  );
});
