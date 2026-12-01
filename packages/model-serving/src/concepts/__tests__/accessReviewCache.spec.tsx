import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import {
  HostApiCoreContext,
  useAccessReview,
  type HostApiCoreServices,
} from '@odh-dashboard/plugin-core/host-api';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { AccessReviewCacheProvider } from '../accessReviewCache';

const attributes: Required<AccessReviewResourceAttributes> = {
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  subresource: '',
  verb: 'patch',
  name: '',
  namespace: 'test-project',
};

const otherAttributes: Required<AccessReviewResourceAttributes> = { ...attributes, verb: 'delete' };

const createCore = (checkAccess: HostApiCoreServices['checkAccess']): HostApiCoreServices => ({
  dashboardNamespace: 'opendatahub',
  checkAccess,
  fetchDashboardConfig: jest.fn(),
  fetchClusterSettings: jest.fn(),
  updateClusterSettings: jest.fn(),
});

describe('AccessReviewCacheProvider', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.clearAllMocks();
  });

  const renderReviews = (count: number, attrs = attributes) => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(
      () => {
        const reviews = Array.from({ length: count }, () => useAccessReview(attrs));
        return reviews;
      },
      {
        wrapper: ({ children }: { children?: React.ReactNode }) => (
          <HostApiCoreContext.Provider value={createCore(checkAccess)}>
            <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
          </HostApiCoreContext.Provider>
        ),
      },
    );
    return { checkAccess, result };
  };

  it('shares one review across concurrent consumers with identical attributes', async () => {
    const { checkAccess, result } = renderReviews(5);

    await act(async () => Promise.resolve());
    expect(checkAccess).toHaveBeenCalledTimes(1);
    expect(result.current.every(([allowed, loaded]) => allowed && loaded)).toBe(true);
  });

  it('should deduplicate rechecks for the same resource and use the strict host review', async () => {
    const checkAccess = jest.fn().mockResolvedValue(true);
    const recheckAccess = jest.fn().mockResolvedValue(false);
    const core = { ...createCore(checkAccess), recheckAccess };
    const deployment = { ...attributes, name: 'deployment' };
    const otherDeployment = { ...attributes, name: 'other-deployment' };
    const { result } = renderHook(() => React.useContext(HostApiCoreContext), {
      wrapper: ({ children }) => (
        <HostApiCoreContext.Provider value={core}>
          <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
        </HostApiCoreContext.Provider>
      ),
    });

    await expect(result.current.checkAccess(deployment)).resolves.toBe(true);
    await expect(
      Promise.all([
        result.current.recheckAccess?.(deployment),
        result.current.recheckAccess?.(deployment),
        result.current.recheckAccess?.(otherDeployment),
      ]),
    ).resolves.toEqual([false, false, false]);
    expect(recheckAccess.mock.calls).toEqual([[deployment], [otherDeployment]]);
    expect(checkAccess).toHaveBeenCalledTimes(1);

    recheckAccess.mockResolvedValue(true);
    await expect(result.current.recheckAccess?.(deployment)).resolves.toBe(true);
    expect(recheckAccess).toHaveBeenCalledTimes(3);
    expect(checkAccess).toHaveBeenCalledTimes(1);
  });

  it('issues separate reviews for different attributes', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    const { result } = renderHook(
      () => [useAccessReview(attributes), useAccessReview(otherAttributes)],
      {
        wrapper: ({ children }: { children?: React.ReactNode }) => (
          <HostApiCoreContext.Provider value={createCore(checkAccess)}>
            <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
          </HostApiCoreContext.Provider>
        ),
      },
    );

    await act(async () => Promise.resolve());
    expect(checkAccess).toHaveBeenCalledTimes(2);
    expect(result.current.every(([allowed, loaded]) => allowed && loaded)).toBe(true);
  });

  it('reuses a settled result within the TTL and re-runs after it', async () => {
    const checkAccess = jest.fn(() => Promise.resolve(true));
    // Hosts memoize the core services value; recreate it only when the identity changes.
    const core = createCore(checkAccess);

    // One persistent provider (as in the deployments table); only the consumer remounts,
    // the way rows do across pagination and filtering.
    let showConsumer = true;
    const ReviewConsumer: React.FC = () => {
      const [allowed, loaded] = useAccessReview(attributes);
      return loaded ? <span>{String(allowed)}</span> : null;
    };
    const Harness: React.FC = () => (
      <HostApiCoreContext.Provider value={core}>
        <AccessReviewCacheProvider>
          {showConsumer ? <ReviewConsumer /> : null}
        </AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>
    );

    const { rerender, getByText } = render(<Harness />);
    await waitFor(() => expect(getByText('true')).toBeInTheDocument());
    expect(checkAccess).toHaveBeenCalledTimes(1);

    // Consumer unmounts and remounts within the TTL: served from the cache.
    showConsumer = false;
    rerender(<Harness />);
    showConsumer = true;
    rerender(<Harness />);
    await waitFor(() => expect(getByText('true')).toBeInTheDocument());
    expect(checkAccess).toHaveBeenCalledTimes(1);

    // After the TTL the review runs again.
    act(() => {
      jest.advanceTimersByTime(31_000);
    });
    showConsumer = false;
    rerender(<Harness />);
    showConsumer = true;
    rerender(<Harness />);
    await waitFor(() => expect(getByText('true')).toBeInTheDocument());
    expect(checkAccess).toHaveBeenCalledTimes(2);
  });

  it('should evict expired row reviews when a different review is inserted', async () => {
    const core = createCore(jest.fn().mockResolvedValue(true));
    const { rerender, result } = renderHook(
      ({ name }) => useAccessReview({ ...attributes, name }),
      {
        initialProps: { name: 'retired-model' },
        wrapper: ({ children }: React.PropsWithChildren) => (
          <HostApiCoreContext.Provider value={core}>
            <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
          </HostApiCoreContext.Provider>
        ),
      },
    );

    await waitFor(() => expect(result.current).toEqual([true, true]));
    act(() => jest.advanceTimersByTime(31_000));
    const deleteEntry = jest.spyOn(Map.prototype, 'delete');
    try {
      rerender({ name: 'replacement-model' });
      await waitFor(() => expect(result.current).toEqual([true, true]));
      expect(deleteEntry).toHaveBeenCalledWith(expect.stringContaining('"name":"retired-model"'));
    } finally {
      deleteEntry.mockRestore();
    }
  });

  it('does not cache failed reviews', async () => {
    const checkAccess = jest
      .fn<Promise<boolean>, []>()
      .mockRejectedValueOnce(new Error('SSAR failed'))
      .mockResolvedValueOnce(true);
    // Hosts memoize the core services value; recreate it only when the identity changes.
    const core = createCore(checkAccess);

    const ReviewConsumer: React.FC<{ onSettled: (allowed: boolean) => void }> = ({ onSettled }) => {
      const [allowed, loaded] = useAccessReview(attributes);
      React.useEffect(() => {
        if (loaded) {
          onSettled(allowed);
        }
      }, [allowed, loaded, onSettled]);
      return null;
    };

    // One persistent provider; only the consumer remounts, the way rows do.
    let showConsumer = true;
    const Harness: React.FC = () => {
      const [reviewsAllowed, setReviewsAllowed] = React.useState<boolean | null>(null);
      return (
        <HostApiCoreContext.Provider value={core}>
          <AccessReviewCacheProvider>
            {showConsumer ? <ReviewConsumer onSettled={setReviewsAllowed} /> : null}
            <span>{String(reviewsAllowed)}</span>
          </AccessReviewCacheProvider>
        </HostApiCoreContext.Provider>
      );
    };

    const { getByText, rerender } = render(<Harness />);
    // The rejected review settles as denied (base contract), not as a cached verdict.
    await waitFor(() => expect(getByText('false')).toBeInTheDocument());
    expect(checkAccess).toHaveBeenCalledTimes(1);

    // Remount within the TTL: the failure is not cached, so the review re-runs.
    showConsumer = false;
    rerender(<Harness />);
    showConsumer = true;
    rerender(<Harness />);
    await waitFor(() => expect(getByText('true')).toBeInTheDocument());
    expect(checkAccess).toHaveBeenCalledTimes(2);
  });

  it('does not serve a settled grant from a previous identity after the core changes', async () => {
    // Two identities with different grants: the cache must not leak user A's approval to user B
    // in the same commit that switches the identity.
    const coreA = createCore(jest.fn(() => Promise.resolve(true)));
    const coreB = createCore(jest.fn(() => Promise.resolve(false)));
    let core = coreA;

    const ReviewConsumer: React.FC<{ onSettled: (allowed: boolean) => void }> = ({ onSettled }) => {
      const [allowed, loaded] = useAccessReview(attributes);
      React.useEffect(() => {
        if (loaded) {
          onSettled(allowed);
        }
      }, [allowed, loaded, onSettled]);
      return null;
    };

    const Harness: React.FC = () => {
      const [reviewsAllowed, setReviewsAllowed] = React.useState<boolean | null>(null);
      return (
        <HostApiCoreContext.Provider value={core}>
          <AccessReviewCacheProvider>
            <ReviewConsumer onSettled={setReviewsAllowed} />
            <span>{String(reviewsAllowed)}</span>
          </AccessReviewCacheProvider>
        </HostApiCoreContext.Provider>
      );
    };

    const { getByText, rerender } = render(<Harness />);
    await waitFor(() => expect(getByText('true')).toBeInTheDocument());
    expect(coreA.checkAccess).toHaveBeenCalledTimes(1);

    // Identity switches while the table (and provider) stay mounted.
    core = coreB;
    rerender(<Harness />);

    await waitFor(() => expect(getByText('false')).toBeInTheDocument());
    expect(coreB.checkAccess).toHaveBeenCalledTimes(1);
  });

  it('rejects a superseded callback before it can share a review with the current host', async () => {
    const oldCheck = jest.fn().mockResolvedValue(true);
    const newCheck = jest.fn().mockResolvedValue(false);
    let core = createCore(oldCheck);
    const wrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
      <HostApiCoreContext.Provider value={core}>
        <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>
    );
    const { result, rerender } = renderHook(() => React.useContext(HostApiCoreContext), {
      wrapper,
    });
    const staleCheckAccess = result.current.checkAccess;

    core = createCore(newCheck);
    rerender();

    await Promise.all([
      expect(staleCheckAccess(attributes)).rejects.toThrow('Access review host has changed'),
      expect(result.current.checkAccess(attributes)).resolves.toBe(false),
    ]);
    expect(oldCheck).not.toHaveBeenCalled();
    expect(newCheck).toHaveBeenCalledTimes(1);
  });

  it('does not let an in-flight review settle into the cache after the identity changed', async () => {
    let resolveOld!: (value: boolean) => void;
    const coreA = createCore(
      jest.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveOld = resolve;
          }),
      ),
    );
    const coreB = createCore(jest.fn(() => Promise.resolve(false)));
    let core = coreA;

    const results: boolean[] = [];
    const CallCheck: React.FC = () => {
      const { checkAccess } = React.useContext(HostApiCoreContext);
      return (
        <button
          data-testid="call-check"
          onClick={() => checkAccess(attributes).then((v) => results.push(v))}
        />
      );
    };

    const Harness: React.FC = () => (
      <HostApiCoreContext.Provider value={core}>
        <AccessReviewCacheProvider>
          <CallCheck />
        </AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>
    );

    const { rerender } = render(<Harness />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('call-check'));
    });
    expect(coreA.checkAccess).toHaveBeenCalledTimes(1);

    core = coreB;
    rerender(<Harness />);

    await act(async () => {
      resolveOld(true);
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('call-check'));
    });
    expect(coreB.checkAccess).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(results).toEqual([true, false]));
  });

  it('does not let an in-flight rejection from a previous identity delete the new identity entry', async () => {
    let rejectOld!: (error: Error) => void;
    const coreA = createCore(
      jest.fn(
        () =>
          new Promise<boolean>((_, reject) => {
            rejectOld = reject;
          }),
      ),
    );
    let resolveNew!: (value: boolean) => void;
    const coreB = createCore(
      jest.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveNew = resolve;
          }),
      ),
    );
    let core = coreA;

    const results: boolean[] = [];
    const CallCheck: React.FC = () => {
      const { checkAccess } = React.useContext(HostApiCoreContext);
      return (
        <button
          data-testid="call-check"
          onClick={() =>
            checkAccess(attributes).then(
              (v) => results.push(v),
              () => results.push(false),
            )
          }
        />
      );
    };

    const Harness: React.FC = () => (
      <HostApiCoreContext.Provider value={core}>
        <AccessReviewCacheProvider>
          <CallCheck />
        </AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>
    );

    const { rerender } = render(<Harness />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('call-check'));
    });
    expect(coreA.checkAccess).toHaveBeenCalledTimes(1);

    core = coreB;
    rerender(<Harness />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('call-check'));
    });
    expect(coreB.checkAccess).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectOld(new Error('identity A SSAR failed'));
    });
    await waitFor(() => expect(results).toEqual([false]));

    await act(async () => {
      fireEvent.click(screen.getByTestId('call-check'));
    });
    expect(coreB.checkAccess).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveNew(true);
    });
    await waitFor(() => expect(results).toEqual([false, true, true]));
  });

  it('renders children unchanged', () => {
    const { container } = render(
      <HostApiCoreContext.Provider value={createCore(jest.fn())}>
        <AccessReviewCacheProvider>
          <div data-testid="child">content</div>
        </AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>,
    );
    expect(container.textContent).toBe('content');
  });
});
