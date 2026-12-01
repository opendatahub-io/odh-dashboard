import React, { act } from 'react';
import { waitFor } from '@testing-library/react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import type { HostApiCoreServices } from '../../types';
import { HostApiCoreContext } from '../../HostApiCoreContext';
import { useAccessReview, useAccessReviewStatus } from '../useAccessReview';

function createWrapper(
  checkAccess: HostApiCoreServices['checkAccess'],
  retryFailedAccessReviews = false,
  recheckAccess?: HostApiCoreServices['recheckAccess'],
): React.FC<{ children: React.ReactNode }> {
  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const core = React.useContext(HostApiCoreContext);
    return React.createElement(
      HostApiCoreContext.Provider,
      { value: { ...core, checkAccess, retryFailedAccessReviews, recheckAccess } },
      children,
    );
  };
  Wrapper.displayName = 'Wrapper';
  return Wrapper;
}

afterEach(() => {
  jest.useRealTimers();
});

describe('useAccessReview', () => {
  it('should return [false, false] initially', () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    const checkAccess = jest.fn(() => new Promise<boolean>(() => {}));
    const { result } = renderHook(
      () => useAccessReview({ verb: 'create', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );
    expect(result.current).toEqual([false, false]);
  });

  it('should return [true, true] when access is allowed', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(
      () => useAccessReview({ verb: 'create', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );

    await act(() => Promise.resolve());
    expect(result.current).toEqual([true, true]);
  });

  it('should return [false, true] when access is denied', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(false));
    const { result } = renderHook(
      () => useAccessReview({ verb: 'delete', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );

    await act(() => Promise.resolve());
    expect(result.current).toEqual([false, true]);
  });

  it('should not call checkAccess when shouldRunCheck is false', () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(
      () => useAccessReview({ verb: 'get', group: 'apps', resource: 'deployments' }, false),
      { wrapper: createWrapper(checkAccess) },
    );

    expect(checkAccess).not.toHaveBeenCalled();
    expect(result.current).toEqual([false, false]);
  });

  it('should pass defaulted attributes to checkAccess', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    renderHook(() => useAccessReview({ verb: 'list' }), { wrapper: createWrapper(checkAccess) });

    await act(() => Promise.resolve());
    expect(checkAccess).toHaveBeenCalledWith({
      group: '',
      resource: '',
      subresource: '',
      verb: 'list',
      name: '',
      namespace: '',
    });
  });

  it('should re-run the review when the host-reported identity changes', async () => {
    const next = pendingReview();
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockReturnValueOnce(next.promise);

    let currentUserName: string | undefined = 'user-a';
    const IdentityWrapper: React.FC<{ children: React.ReactNode }> = ({ children }) => {
      const core = React.useContext(HostApiCoreContext);
      return React.createElement(
        HostApiCoreContext.Provider,
        { value: { ...core, checkAccess, userName: currentUserName } },
        children,
      );
    };
    IdentityWrapper.displayName = 'IdentityWrapper';

    const { result, rerender } = renderHook(
      () => useAccessReview({ verb: 'create', group: 'apps', resource: 'deployments' }),
      { wrapper: IdentityWrapper },
    );
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(checkAccess).toHaveBeenCalledTimes(1);

    // Same attributes, different caller: the grant must be revoked and the review re-run.
    currentUserName = 'user-b';
    rerender();
    expect(result.current).toEqual([false, false]);
    expect(checkAccess).toHaveBeenCalledTimes(2);

    await act(async () => next.resolve(false));
    expect(result.current).toEqual([false, true]);
  });
});

describe('useAccessReviewStatus', () => {
  it('reports pending as not loaded and not errored', () => {
    // eslint-disable-next-line @typescript-eslint/no-empty-function
    const checkAccess = jest.fn(() => new Promise<boolean>(() => {}));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'create', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );
    expect(result.current).toEqual({ allowed: false, loaded: false, errored: false });
  });

  it('reports a genuine denial as loaded with errored: false', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(false));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'delete', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );
    await act(() => Promise.resolve());
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
  });

  it('should reschedule a denied recheck when the interval changes without rerunning the initial review', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn().mockResolvedValue(false);
    const recheckAccess = jest.fn().mockResolvedValue(true);
    const { result, rerender } = renderHook(
      ({ interval }) =>
        useAccessReviewStatus({ verb: 'patch', resource: 'deployments' }, true, interval),
      {
        initialProps: { interval: 30_000 },
        wrapper: createWrapper(checkAccess, true, recheckAccess),
      },
    );
    await act(() => Promise.resolve());

    rerender({ interval: 60_000 });
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(recheckAccess).not.toHaveBeenCalled();
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(recheckAccess).toHaveBeenCalledTimes(1);
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual({ allowed: true, loaded: true, errored: false });
  });

  it('should stop rechecking a persistent denial after three attempts even when a recheck fails', async () => {
    jest.useFakeTimers();
    try {
      const checkAccess = jest.fn().mockResolvedValue(false);
      const recheckAccess = jest.fn().mockResolvedValue(false).mockRejectedValueOnce(new Error());
      const { result } = renderHook(
        () => useAccessReviewStatus({ verb: 'patch', resource: 'deployments' }, true, 30_000),
        { wrapper: createWrapper(checkAccess, true, recheckAccess) },
      );
      await act(() => Promise.resolve());

      for (let attempt = 0; attempt < 5; attempt += 1) {
        await act(async () => {
          jest.advanceTimersByTime(30_000);
        });
      }

      expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
      expect(recheckAccess).toHaveBeenCalledTimes(3);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each([false, true])(
    'should keep a verified denial through a failed recheck and recover on a grant (retry host: %s)',
    async (retryFailedAccessReviews) => {
      jest.useFakeTimers();
      try {
        const checkAccess = jest.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
        const recheckAccess = jest
          .fn()
          .mockRejectedValueOnce(new Error('SSAR unavailable'))
          .mockResolvedValueOnce(false)
          .mockResolvedValueOnce(true);
        const { result } = renderHook(
          () =>
            useAccessReviewStatus(
              { verb: 'patch', group: 'apps', resource: 'deployments' },
              true,
              30_000,
            ),
          { wrapper: createWrapper(checkAccess, retryFailedAccessReviews, recheckAccess) },
        );
        await act(() => Promise.resolve());
        expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });

        for (let attempt = 0; attempt < 2; attempt++) {
          await act(async () => {
            jest.advanceTimersByTime(30_000);
          });
          expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
        }
        await act(async () => {
          jest.advanceTimersByTime(30_000);
        });
        expect(result.current).toEqual({ allowed: true, loaded: true, errored: false });

        await act(async () => {
          jest.advanceTimersByTime(30_000);
        });
        expect(checkAccess).toHaveBeenCalledTimes(1);
        expect(recheckAccess).toHaveBeenCalledTimes(3);
      } finally {
        jest.useRealTimers();
      }
    },
  );

  it('distinguishes a settled error from a denial on a non-retry host', async () => {
    // The base-contract host (no retryFailedAccessReviews): an errored review settles
    // [false, true] through useAccessReview, but useAccessReviewStatus keeps
    // errored: true so gating copy can avoid asserting a permissions problem.
    const checkAccess = jest.fn(() => Promise.reject(new Error('gateway unavailable')));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'patch', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess) },
    );
    await act(() => Promise.resolve());
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: true });
  });

  it('reports an in-flight retry (retry host) as not loaded but errored', async () => {
    const checkAccess = jest.fn(() => Promise.reject(new Error('gateway unavailable')));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'patch', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess, true) },
    );
    await act(() => Promise.resolve());
    expect(result.current).toEqual({ allowed: false, loaded: false, errored: true });
  });

  it('reports retry exhaustion (retry host) as loaded and errored, not denied', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn(() => Promise.reject(new Error('gateway unavailable')));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'patch', group: 'apps', resource: 'deployments' }),
      { wrapper: createWrapper(checkAccess, true) },
    );
    // Burn through the retry budget (ACCESS_REVIEW_MAX_RETRIES).
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        jest.advanceTimersByTime(30_000);
      });
    }
    expect(result.current).toEqual({ allowed: false, loaded: true, errored: true });
  });

  it('does not call checkAccess when shouldRunCheck is false', () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(
      () => useAccessReviewStatus({ verb: 'get', group: 'apps', resource: 'deployments' }, false),
      { wrapper: createWrapper(checkAccess) },
    );
    expect(checkAccess).not.toHaveBeenCalled();
    expect(result.current).toEqual({ allowed: false, loaded: false, errored: false });
  });
});

const pendingReview = () => {
  const resolve = jest.fn<void, [boolean]>();
  const reject = jest.fn<void, [Error]>();
  const promise = new Promise<boolean>((resolvePromise, rejectPromise) => {
    resolve.mockImplementation(resolvePromise);
    reject.mockImplementation(rejectPromise);
  });
  return { promise, resolve, reject };
};

const attributes: Required<AccessReviewResourceAttributes> = {
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  subresource: '',
  verb: 'delete',
  name: 'model',
  namespace: 'first-project',
};

describe('useAccessReview request isolation', () => {
  it('should discard a grant from a recheck of the previous project', async () => {
    jest.useFakeTimers();
    try {
      const previousReview = pendingReview();
      const checkAccess = jest.fn().mockResolvedValue(false);
      const recheckAccess = jest.fn().mockReturnValue(previousReview.promise);
      const { result, rerender } = renderHook(
        (attrs) => useAccessReviewStatus(attrs, true, 30_000),
        {
          initialProps: attributes,
          wrapper: createWrapper(checkAccess, false, recheckAccess),
        },
      );
      await act(() => Promise.resolve());
      await act(async () => {
        jest.advanceTimersByTime(30_000);
      });
      expect(recheckAccess).toHaveBeenCalledWith(attributes);

      rerender({ ...attributes, namespace: 'second-project' });
      await act(async () => previousReview.resolve(true));
      expect(result.current).toEqual({ allowed: false, loaded: true, errored: false });
    } finally {
      jest.useRealTimers();
    }
  });

  it.each<Partial<AccessReviewResourceAttributes>>([
    { group: 'example.io' },
    { resource: 'inferenceservices' },
    { subresource: 'status' },
    { verb: 'patch' },
    { name: 'other-model' },
    { namespace: 'second-project' },
  ])('should immediately revoke an earlier grant when attributes change: %j', async (change) => {
    const next = pendingReview();
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockReturnValueOnce(next.promise);
    const { result, rerender } = renderHook((attrs) => useAccessReview(attrs), {
      initialProps: attributes,
      wrapper: createWrapper(checkAccess),
    });
    await waitFor(() => expect(result.current).toEqual([true, true]));

    const changed = { ...attributes, ...change };
    rerender(changed);
    expect(result.current).toEqual([false, false]);
    expect(checkAccess).toHaveBeenLastCalledWith(changed);

    await act(async () => next.resolve(false));
    expect(result.current).toEqual([false, true]);
  });

  it('should ignore an old approval that arrives after the current denial', async () => {
    const first = pendingReview();
    const checkAccess = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(false);
    const { result, rerender } = renderHook((attrs) => useAccessReview(attrs), {
      initialProps: attributes,
      wrapper: createWrapper(checkAccess),
    });
    rerender({ ...attributes, namespace: 'second-project' });
    await waitFor(() => expect(result.current).toEqual([false, true]));

    await act(async () => first.resolve(true));
    expect(result.current).toEqual([false, true]);
  });

  it('should ignore an old rejection after the current approval', async () => {
    const first = pendingReview();
    const checkAccess = jest.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(true);
    const { result, rerender } = renderHook((attrs) => useAccessReview(attrs), {
      initialProps: attributes,
      wrapper: createWrapper(checkAccess),
    });
    rerender({ ...attributes, name: 'other-model' });
    await waitFor(() => expect(result.current).toEqual([true, true]));

    await act(async () => first.reject(new Error('Old request failed')));
    expect(result.current).toEqual([true, true]);
  });

  it('should review again when returning to a previously approved resource', async () => {
    const last = pendingReview();
    const checkAccess = jest
      .fn()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false)
      .mockReturnValueOnce(last.promise);
    const { result, rerender } = renderHook((attrs) => useAccessReview(attrs), {
      initialProps: attributes,
      wrapper: createWrapper(checkAccess),
    });
    await waitFor(() => expect(result.current).toEqual([true, true]));
    rerender({ ...attributes, namespace: 'second-project' });
    await waitFor(() => expect(result.current).toEqual([false, true]));
    rerender(attributes);

    expect(result.current).toEqual([false, false]);
    expect(checkAccess).toHaveBeenCalledTimes(3);
    await act(async () => last.resolve(false));
    expect(result.current).toEqual([false, true]);
  });

  it('should revoke access when disabled and recheck when enabled again', async () => {
    const next = pendingReview();
    const checkAccess = jest.fn().mockResolvedValueOnce(true).mockReturnValueOnce(next.promise);
    const { result, rerender } = renderHook((enabled) => useAccessReview(attributes, enabled), {
      initialProps: true,
      wrapper: createWrapper(checkAccess),
    });
    await waitFor(() => expect(result.current).toEqual([true, true]));
    rerender(false);
    expect(result.current).toEqual([false, false]);
    expect(checkAccess).toHaveBeenCalledTimes(1);
    rerender(true);
    expect(result.current).toEqual([false, false]);
    await act(async () => next.resolve(false));
    expect(result.current).toEqual([false, true]);
  });

  it('should ignore a pending approval after disabling the check', async () => {
    const pending = pendingReview();
    const checkAccess = jest.fn(() => pending.promise);
    const { result, rerender } = renderHook((enabled) => useAccessReview(attributes, enabled), {
      initialProps: true,
      wrapper: createWrapper(checkAccess),
    });
    rerender(false);
    await act(async () => pending.resolve(true));
    expect(result.current).toEqual([false, false]);
  });

  it('should discard the previous host service approval when the host service changes', async () => {
    const previous = pendingReview();
    const current = pendingReview();
    let checkAccess = jest.fn(() => previous.promise);
    const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) => {
      const core = React.useContext(HostApiCoreContext);
      return React.createElement(
        HostApiCoreContext.Provider,
        { value: { ...core, checkAccess } },
        children,
      );
    };
    const { result, rerender } = renderHook(() => useAccessReview(attributes), {
      wrapper: Wrapper,
    });
    checkAccess = jest.fn(() => current.promise);
    rerender();
    await act(async () => previous.resolve(true));
    expect(result.current).toEqual([false, false]);
    await act(async () => current.resolve(false));
    expect(result.current).toEqual([false, true]);
  });

  it('should not repeat reviews for equivalent attributes', async () => {
    const checkAccess = jest.fn().mockResolvedValue(true);
    const renderResult = renderHook((attrs) => useAccessReview(attrs), {
      initialProps: attributes,
      wrapper: createWrapper(checkAccess),
    });
    const { result, rerender } = renderResult;
    expect(renderResult).hookToHaveUpdateCount(1);
    await waitFor(() => expect(result.current).toEqual([true, true]));
    expect(renderResult).hookToHaveUpdateCount(2);
    rerender({ ...attributes });
    expect(result.current).toEqual([true, true]);
    expect(renderResult).hookToHaveUpdateCount(3);
    expect(checkAccess).toHaveBeenCalledTimes(1);
  });

  it('should ignore the first StrictMode effect after its cleanup', async () => {
    const first = pendingReview();
    const second = pendingReview();
    const checkAccess = jest
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    const Provider = createWrapper(checkAccess);
    const Wrapper: React.FC<React.PropsWithChildren> = ({ children }) =>
      React.createElement(React.StrictMode, null, React.createElement(Provider, null, children));
    const { result } = renderHook(() => useAccessReview(attributes), { wrapper: Wrapper });

    await act(async () => first.resolve(true));
    expect(result.current).toEqual([false, false]);
    await act(async () => second.resolve(false));
    expect(result.current).toEqual([false, true]);
  });
});

describe('useAccessReview failure handling', () => {
  it('should deny a rejected review and stay pending (loaded: false) until the retry settles (opt-in host)', async () => {
    const checkAccess = jest.fn().mockRejectedValue(new Error('Forbidden'));
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess, true),
    });
    // Errored reviews report loaded: false so consumers show their pending/
    // “checking” state — the 30s retry will settle it to a real verdict.
    await act(async () => Promise.resolve());
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual([false, false]);
  });

  it('should deny a synchronously throwing host service and stay pending (opt-in host)', async () => {
    const checkAccess = jest.fn(() => {
      throw new Error('Host service unavailable');
    });
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess, true),
    });
    await act(async () => Promise.resolve());
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual([false, false]);
  });

  it('should deny when no host provider is mounted', async () => {
    // Missing host services settle as denied (base contract) — never a grant.
    const { result } = renderHook(() => useAccessReview(attributes));
    await waitFor(() => expect(result.current).toEqual([false, true]));
  });
});

describe('useAccessReview retry exhaustion', () => {
  it('should settle to terminal [false, true] after max retries and stop the retry timer', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn().mockRejectedValue(new Error('SSAR backend down'));
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess, true),
    });

    // Initial attempt: errored, stays pending
    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toEqual([false, false]);

    // Advance past each retry interval — ACCESS_REVIEW_MAX_RETRIES total attempts
    // (the initial attempt plus 9 retries)
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        jest.advanceTimersByTime(30_000);
        await Promise.resolve();
      });
    }

    // After the 10th attempt, the hook settles to terminal [false, true]
    expect(result.current).toEqual([false, true]);
    expect(checkAccess).toHaveBeenCalledTimes(10);

    // Verify the timer is disarmed — advancing more time should not re-fire
    const callCount = checkAccess.mock.calls.length;
    await act(async () => {
      jest.advanceTimersByTime(120_000);
      await Promise.resolve();
    });
    expect(checkAccess.mock.calls.length).toBe(callCount);
    expect(result.current).toEqual([false, true]);
  });

  it('should NOT retry a genuine denial (SSAR returned allowed: false)', async () => {
    jest.useFakeTimers();
    // The SSAR succeeded but returned allowed: false — not an error
    const checkAccess = jest.fn().mockResolvedValue(false);
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess),
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current).toEqual([false, true]);
    expect(checkAccess).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(120_000);
      await Promise.resolve();
    });
    expect(checkAccess).toHaveBeenCalledTimes(1);
  });

  it('should NOT retry a genuine denial on a retry-enabled host', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn().mockResolvedValue(false);
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess, true),
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(result.current).toEqual([false, true]);
    expect(checkAccess).toHaveBeenCalledTimes(1);

    await act(async () => {
      jest.advanceTimersByTime(120_000);
      await Promise.resolve();
    });
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual([false, true]);
  });
});

describe('useAccessReview base behavior (host did not opt into retries)', () => {
  it('should settle a rejected review as terminal [false, true] immediately (base contract)', async () => {
    const checkAccess = jest.fn().mockRejectedValue(new Error('SSAR backend down'));
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess),
    });

    await act(async () => {
      await Promise.resolve();
    });
    // No retry: a failed review settles as denied so data-fetch gates degrade
    // to read-only instead of blocking the page on a spinner during an outage.
    expect(result.current).toEqual([false, true]);
    expect(checkAccess).toHaveBeenCalledTimes(1);
  });

  it('should not retry a throwing host service when retries are not opted in', async () => {
    jest.useFakeTimers();
    const checkAccess = jest.fn(() => {
      throw new Error('Host service unavailable');
    });
    const { result } = renderHook(() => useAccessReview(attributes), {
      wrapper: createWrapper(checkAccess),
    });

    await act(async () => {
      await Promise.resolve();
    });
    expect(result.current).toEqual([false, true]);

    // No retry timer is armed — advancing time does not re-fire
    await act(async () => {
      jest.advanceTimersByTime(120_000);
      await Promise.resolve();
    });
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current).toEqual([false, true]);
  });
});
