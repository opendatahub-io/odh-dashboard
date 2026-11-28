import * as React from 'react';
import { act, render, waitFor } from '@testing-library/react';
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
    const Harness: React.FC = () => {
      const [reviewsAllowed, setReviewsAllowed] = React.useState(false);
      return (
        <HostApiCoreContext.Provider value={core}>
          <AccessReviewCacheProvider>
            {showConsumer ? <ReviewConsumer onSettled={setReviewsAllowed} /> : null}
            <span>{String(reviewsAllowed)}</span>
          </AccessReviewCacheProvider>
        </HostApiCoreContext.Provider>
      );
    };

    const ReviewConsumer: React.FC<{ onSettled: (allowed: boolean) => void }> = ({ onSettled }) => {
      const [allowed, loaded] = useAccessReview(attributes);
      React.useEffect(() => {
        if (loaded) {
          onSettled(allowed);
        }
      }, [allowed, loaded, onSettled]);
      return null;
    };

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

  it('does not cache failed reviews', async () => {
    const checkAccess = jest
      .fn<Promise<boolean>, []>()
      .mockRejectedValueOnce(new Error('SSAR failed'))
      .mockResolvedValueOnce(true);

    const wrapper = ({ children }: { children?: React.ReactNode }) => (
      <HostApiCoreContext.Provider value={createCore(checkAccess)}>
        <AccessReviewCacheProvider>{children}</AccessReviewCacheProvider>
      </HostApiCoreContext.Provider>
    );

    const first = renderHook(() => useAccessReview(attributes), { wrapper });
    await waitFor(() => expect(first.result.current).toEqual([false, false]));
    first.unmount();

    const second = renderHook(() => useAccessReview(attributes), { wrapper });
    await waitFor(() => expect(second.result.current).toEqual([true, true]));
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

    // The previous grant is revoked and the new identity's review runs fresh.
    await waitFor(() => expect(getByText('false')).toBeInTheDocument());
    expect(coreB.checkAccess).toHaveBeenCalledTimes(1);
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
