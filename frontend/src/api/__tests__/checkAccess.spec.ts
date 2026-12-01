import React from 'react';
import { act } from '@testing-library/react';
import { k8sCreateResource } from '@openshift/dynamic-plugin-sdk-utils';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import {
  HostApiCoreContext,
  useAccessReview,
  useAccessReviewStatus,
} from '@odh-dashboard/plugin-core/host-api';
import { checkAccess, recheckAccess } from '#~/api/checkAccess';

jest.mock('@openshift/dynamic-plugin-sdk-utils', () => ({
  k8sCreateResource: jest.fn(),
}));

const k8sCreateResourceMock = jest.mocked(k8sCreateResource);

describe('RHOAI access-review hooks', () => {
  const attributes = {
    group: 'serving.kserve.io',
    resource: 'inferenceservices',
    verb: 'patch',
    name: 'model',
    namespace: 'test-ns',
  } as const;
  const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
    const core = React.useContext(HostApiCoreContext);
    return React.createElement(
      HostApiCoreContext.Provider,
      { value: { ...core, checkAccess, recheckAccess } },
      children,
    );
  };

  beforeEach(() => {
    k8sCreateResourceMock.mockReset();
    jest.useFakeTimers();
    jest.spyOn(console, 'warn').mockImplementation();
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('should preserve the initial transport-error fallback without scheduling a retry', async () => {
    k8sCreateResourceMock.mockRejectedValueOnce(new Error('network error'));
    const { result } = renderHook(() => useAccessReview(attributes), { wrapper: Wrapper });

    await act(() => Promise.resolve());
    expect(result.current).toEqual([true, true]);
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(k8sCreateResourceMock).toHaveBeenCalledTimes(1);
  });

  it('should keep a denial after strict recheck failure and recover on a later explicit grant', async () => {
    k8sCreateResourceMock
      .mockResolvedValueOnce({ status: { allowed: false } })
      .mockRejectedValueOnce(new Error('network error'))
      .mockResolvedValueOnce({ status: { allowed: true } });
    const { result } = renderHook(() => useAccessReviewStatus(attributes, true, 30_000), {
      wrapper: Wrapper,
    });

    await act(() => Promise.resolve());
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(result.current).toEqual({ allowed: true, loaded: true, errored: false });
    expect(k8sCreateResourceMock).toHaveBeenCalledTimes(3);
  });
});

describe('recheckAccess', () => {
  const attributes = {
    group: 'serving.kserve.io',
    resource: 'inferenceservices',
    subresource: '',
    verb: 'patch',
    name: 'model',
    namespace: 'test-ns',
  } as const;

  it('should only allow access when the API explicitly grants it', async () => {
    k8sCreateResourceMock
      .mockResolvedValueOnce({ status: {} })
      .mockResolvedValueOnce({ status: { allowed: true } });

    await expect(recheckAccess(attributes)).resolves.toBe(false);
    await expect(recheckAccess(attributes)).resolves.toBe(true);
  });

  it('should reject on transport failure while the legacy check still allows access', async () => {
    const warning = jest.spyOn(console, 'warn').mockImplementation();
    const error = new Error('network error');
    try {
      k8sCreateResourceMock.mockRejectedValueOnce(error).mockRejectedValueOnce(error);

      await expect(recheckAccess(attributes)).rejects.toThrow(error.message);
      await expect(checkAccess(attributes)).resolves.toBe(true);
    } finally {
      warning.mockRestore();
    }
  });
});

describe('checkAccess', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return true when access is allowed', async () => {
    k8sCreateResourceMock.mockResolvedValue({
      status: { allowed: true },
    });

    const result = await checkAccess({
      group: 'apps',
      resource: 'deployments',
      subresource: '',
      verb: 'create',
      name: '',
      namespace: 'test-ns',
    });

    expect(result).toBe(true);
    expect(k8sCreateResourceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({
          spec: expect.objectContaining({
            resourceAttributes: expect.objectContaining({
              namespace: 'test-ns',
            }),
          }),
        }),
      }),
    );
  });

  it('should return false when access is denied', async () => {
    k8sCreateResourceMock.mockResolvedValue({
      status: { allowed: false },
    });

    const result = await checkAccess({
      group: 'apps',
      resource: 'deployments',
      subresource: '',
      verb: 'create',
      name: '',
      namespace: 'test-ns',
    });

    expect(result).toBe(false);
  });

  it('should default to true when status.allowed is undefined', async () => {
    k8sCreateResourceMock.mockResolvedValue({
      status: {},
    });

    const result = await checkAccess({
      group: 'apps',
      resource: 'deployments',
      subresource: '',
      verb: 'get',
      name: '',
      namespace: 'test-ns',
    });

    expect(result).toBe(true);
  });

  it('should use name as namespace for Project resources', async () => {
    k8sCreateResourceMock.mockResolvedValue({
      status: { allowed: true },
    });

    await checkAccess({
      group: 'project.openshift.io',
      resource: 'projects',
      subresource: '',
      verb: 'get',
      name: 'my-project',
      namespace: 'should-be-ignored',
    });

    expect(k8sCreateResourceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({
          spec: expect.objectContaining({
            resourceAttributes: expect.objectContaining({
              namespace: 'my-project',
            }),
          }),
        }),
      }),
    );
  });

  it('should use provided namespace for non-Project resources', async () => {
    k8sCreateResourceMock.mockResolvedValue({
      status: { allowed: true },
    });

    await checkAccess({
      group: 'apps',
      resource: 'deployments',
      subresource: '',
      verb: 'list',
      name: 'my-deploy',
      namespace: 'target-ns',
    });

    expect(k8sCreateResourceMock).toHaveBeenCalledWith(
      expect.objectContaining({
        resource: expect.objectContaining({
          spec: expect.objectContaining({
            resourceAttributes: expect.objectContaining({
              namespace: 'target-ns',
            }),
          }),
        }),
      }),
    );
  });

  it('should return true and log warning on API failure', async () => {
    const consoleSpy = jest.spyOn(console, 'warn').mockImplementation();
    k8sCreateResourceMock.mockRejectedValue(new Error('network error'));

    const result = await checkAccess({
      group: 'apps',
      resource: 'deployments',
      subresource: '',
      verb: 'create',
      name: '',
      namespace: 'test-ns',
    });

    expect(result).toBe(true);
    expect(consoleSpy).toHaveBeenCalledWith('SelfSubjectAccessReview failed', expect.any(Error));
    consoleSpy.mockRestore();
  });
});
