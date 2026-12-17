import { renderHook, waitFor, act } from '@testing-library/react';
import * as React from 'react';
import { DeploymentMode, ModularArchContext } from 'mod-arch-core';
import { checkAccess as k8sCheckAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { checkAccessViaBFF } from '~/app/api/accessReview';
import { useMaaSGovernanceAccessReview } from '~/app/hooks/useMaaSGovernanceAccessReview';
import { pendingChecks } from '~/app/hooks/maasGovernanceAccessReviewCache';

jest.mock('@odh-dashboard/k8s-core/api/accessReview', () => ({
  checkAccess: jest.fn(),
}));

jest.mock('~/app/api/accessReview', () => ({
  checkAccessViaBFF: jest.fn(),
}));

const mockK8sCheckAccess = jest.mocked(k8sCheckAccess);
const mockCheckAccessViaBFF = jest.mocked(checkAccessViaBFF);

const attrs: AccessReviewResourceAttributes = {
  group: 'maas.opendatahub.io',
  resource: 'maassubscriptions',
  name: 'sub-granite',
  namespace: 'test-namespace',
  verb: 'update',
};

const withName = (name: string): AccessReviewResourceAttributes => ({
  ...attrs,
  name,
});

const wrapperFor =
  (deploymentMode?: string): React.FC<{ children: React.ReactNode }> =>
  // eslint-disable-next-line react/display-name
  ({ children }) =>
    React.createElement(
      ModularArchContext.Provider,
      {
        value: {
          config: { deploymentMode } as unknown as { deploymentMode: string },
        } as unknown as React.ContextType<typeof ModularArchContext>,
      },
      children,
    );

describe('useMaaSGovernanceAccessReview', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    pendingChecks.clear();
  });

  it('should allow federated access when SSAR returns true and use failureMode reject', async () => {
    mockK8sCheckAccess.mockResolvedValue(true);

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });

    // initially pending
    expect(result.current).toEqual([false, false]);
    expect(mockK8sCheckAccess).toHaveBeenCalledWith(
      {
        group: 'maas.opendatahub.io',
        resource: 'maassubscriptions',
        subresource: '',
        verb: 'update',
        name: 'sub-granite',
        namespace: 'test-namespace',
      },
      { failureMode: 'reject' },
    );

    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(1);
    expect(mockCheckAccessViaBFF).not.toHaveBeenCalled();
  });

  it('should deny federated access when SSAR returns false', async () => {
    mockK8sCheckAccess.mockResolvedValue(false);

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });

    await waitFor(() => expect(result.current).toEqual([false, true]));
    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(1);
  });

  it('should deny federated access when SSAR rejects (network/error) and still set loaded', async () => {
    mockK8sCheckAccess.mockRejectedValue(new Error('network error'));

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });

    await waitFor(() => expect(result.current).toEqual([false, true]));
    expect(mockK8sCheckAccess).toHaveBeenCalledWith(expect.anything(), { failureMode: 'reject' });
  });

  it('should verify failureMode reject is always passed for federated', async () => {
    mockK8sCheckAccess.mockResolvedValue(true);
    const deleteAttrs: AccessReviewResourceAttributes = {
      group: 'g',
      resource: 'r',
      verb: 'delete',
      name: 'n',
      namespace: 'ns',
    };
    const { result } = renderHook(() => useMaaSGovernanceAccessReview(deleteAttrs, true), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });
    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(mockK8sCheckAccess).toHaveBeenCalledWith(expect.anything(), { failureMode: 'reject' });
    // ensure removing the option would break the test: the mock would still be called with reject
    expect(mockK8sCheckAccess.mock.calls[0][1]).toEqual({ failureMode: 'reject' });
  });

  it('should call BFF for Standalone and skip k8s SSAR', async () => {
    const inner = jest.fn().mockResolvedValue({ allowed: true });
    mockCheckAccessViaBFF.mockReturnValue(inner as unknown as ReturnType<typeof checkAccessViaBFF>);

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Standalone),
    });

    expect(result.current).toEqual([false, false]);
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledWith(
      {},
      expect.objectContaining({
        group: 'maas.opendatahub.io',
        resource: 'maassubscriptions',
        verb: 'update',
        name: 'sub-granite',
        namespace: 'test-namespace',
      }),
    );
    expect(mockK8sCheckAccess).not.toHaveBeenCalled();
  });

  it('should call BFF for Kubeflow and XKS and handle deny', async () => {
    const innerDeny = jest.fn().mockResolvedValue({ allowed: false });
    mockCheckAccessViaBFF.mockReturnValue(
      innerDeny as unknown as ReturnType<typeof checkAccessViaBFF>,
    );

    const { result: kubeflow } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Kubeflow),
    });
    await waitFor(() => expect(kubeflow.current).toEqual([false, true]));
    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
    mockCheckAccessViaBFF.mockClear();
    pendingChecks.clear();

    const innerAllow = jest.fn().mockResolvedValue({ allowed: true });
    mockCheckAccessViaBFF.mockReturnValue(
      innerAllow as unknown as ReturnType<typeof checkAccessViaBFF>,
    );
    const { result: xks } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.XKS),
    });
    await waitFor(() => expect(xks.current).toEqual([true, true]));
    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
    expect(mockK8sCheckAccess).not.toHaveBeenCalled();
  });

  it('should deny when BFF rejects for non-federated', async () => {
    const innerReject = jest.fn().mockRejectedValue(new Error('bff error'));
    mockCheckAccessViaBFF.mockReturnValue(
      innerReject as unknown as ReturnType<typeof checkAccessViaBFF>,
    );

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Standalone),
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));
    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
  });

  it('should deny on missing or unknown deploymentMode without calling BFF or k8s', async () => {
    const { result: missing } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(undefined),
    });
    expect(missing.current).toEqual([false, true]);
    expect(mockK8sCheckAccess).not.toHaveBeenCalled();
    expect(mockCheckAccessViaBFF).not.toHaveBeenCalled();

    const { result: unknown } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor('unknown-mode'),
    });
    expect(unknown.current).toEqual([false, true]);
    expect(mockK8sCheckAccess).not.toHaveBeenCalled();
    expect(mockCheckAccessViaBFF).not.toHaveBeenCalled();
  });

  it('should defer checks when shouldRunCheck is false and not call APIs', async () => {
    const { result, rerender } = renderHook(
      ({ shouldRun }) => useMaaSGovernanceAccessReview(attrs, shouldRun),
      {
        wrapper: wrapperFor(DeploymentMode.Federated),
        initialProps: { shouldRun: false },
      },
    );

    expect(result.current).toEqual([false, false]);
    expect(mockK8sCheckAccess).not.toHaveBeenCalled();
    expect(mockCheckAccessViaBFF).not.toHaveBeenCalled();

    mockK8sCheckAccess.mockResolvedValue(true);
    rerender({ shouldRun: true });
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(1);
  });

  it('should defer BFF checks when shouldRunCheck is false for non-federated', async () => {
    const { result, rerender } = renderHook(
      ({ shouldRun }) => useMaaSGovernanceAccessReview(attrs, shouldRun),
      {
        wrapper: wrapperFor(DeploymentMode.Standalone),
        initialProps: { shouldRun: false },
      },
    );
    expect(result.current).toEqual([false, false]);
    expect(mockCheckAccessViaBFF).not.toHaveBeenCalled();

    const inner = jest.fn().mockResolvedValue({ allowed: true });
    mockCheckAccessViaBFF.mockReturnValue(inner as unknown as ReturnType<typeof checkAccessViaBFF>);
    rerender({ shouldRun: true });
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
  });

  it('should coalesce concurrent checks for same resource and cleanup pending map', async () => {
    let resolve: (v: boolean) => void = () => undefined;
    mockK8sCheckAccess.mockReturnValue(
      new Promise<boolean>((res) => {
        resolve = res;
      }),
    );

    const wrapper = wrapperFor(DeploymentMode.Federated);
    const { result: r1 } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper,
    });
    const { result: r2 } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper,
    });

    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(1);
    expect(pendingChecks.size).toBe(1);
    expect(r1.current).toEqual([false, false]);
    expect(r2.current).toEqual([false, false]);

    await act(async () => {
      resolve(true);
    });

    await waitFor(() => expect(r1.current).toEqual([true, true]));
    await waitFor(() => expect(r2.current).toEqual([true, true]));
    expect(pendingChecks.size).toBe(0);
  });

  it('should coalesce concurrent BFF checks for same resource and cleanup', async () => {
    let resolve: (v: { allowed: boolean }) => void = () => undefined;
    const inner = jest.fn().mockReturnValue(
      new Promise<{ allowed: boolean }>((res) => {
        resolve = res;
      }),
    );
    mockCheckAccessViaBFF.mockReturnValue(inner as unknown as ReturnType<typeof checkAccessViaBFF>);

    const wrapper = wrapperFor(DeploymentMode.Standalone);
    const { result: r1 } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper,
    });
    const { result: r2 } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper,
    });

    expect(mockCheckAccessViaBFF).toHaveBeenCalledTimes(1);
    expect(inner).toHaveBeenCalledTimes(1);
    expect(pendingChecks.size).toBe(1);

    await act(async () => {
      resolve({ allowed: false });
    });
    await waitFor(() => expect(r1.current).toEqual([false, true]));
    await waitFor(() => expect(r2.current).toEqual([false, true]));
    expect(pendingChecks.size).toBe(0);
  });

  it('should handle changed resource (stale request) by ignoring earlier resolve', async () => {
    let resolveFirst: (v: boolean) => void = () => undefined;
    let resolveSecond: (v: boolean) => void = () => undefined;
    const firstPromise = new Promise<boolean>((res) => {
      resolveFirst = res;
    });
    const secondPromise = new Promise<boolean>((res) => {
      resolveSecond = res;
    });
    mockK8sCheckAccess.mockReturnValueOnce(firstPromise).mockReturnValueOnce(secondPromise);

    const wrapper = wrapperFor(DeploymentMode.Federated);
    const { result, rerender } = renderHook(
      ({ name }) => useMaaSGovernanceAccessReview(withName(name), true),
      { wrapper, initialProps: { name: 'sub-a' } },
    );

    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(1);
    rerender({ name: 'sub-b' });
    expect(mockK8sCheckAccess).toHaveBeenCalledTimes(2);
    expect(result.current).toEqual([false, false]);

    // Resolve live request (sub-b) first with false
    await act(async () => {
      resolveSecond(false);
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));

    // Resolve stale request (sub-a) with opposing outcome - should not overwrite live result
    await act(async () => {
      resolveFirst(true);
    });
    expect(result.current).toEqual([false, true]);
    expect(mockK8sCheckAccess).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'sub-b' }),
      expect.anything(),
    );
  });

  it('should cleanup pendingChecks on rejection and not leak', async () => {
    mockK8sCheckAccess.mockRejectedValue(new Error('fail'));

    const { result } = renderHook(() => useMaaSGovernanceAccessReview(attrs, true), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });
    await waitFor(() => expect(result.current).toEqual([false, true]));
    expect(pendingChecks.size).toBe(0);
  });

  it('should return [false,false] when shouldRunCheck false regardless of mode', () => {
    const { result: fed } = renderHook(() => useMaaSGovernanceAccessReview(attrs, false), {
      wrapper: wrapperFor(DeploymentMode.Federated),
    });
    expect(fed.current).toEqual([false, false]);

    const { result: standalone } = renderHook(() => useMaaSGovernanceAccessReview(attrs, false), {
      wrapper: wrapperFor(DeploymentMode.Standalone),
    });
    expect(standalone.current).toEqual([false, false]);

    const { result: unknown } = renderHook(() => useMaaSGovernanceAccessReview(attrs, false), {
      wrapper: wrapperFor(undefined),
    });
    expect(unknown.current).toEqual([false, false]);
  });
});
