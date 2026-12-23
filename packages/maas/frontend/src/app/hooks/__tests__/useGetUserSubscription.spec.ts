import { renderHook, waitFor } from '@testing-library/react';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { getUserSubscription } from '~/app/api/subscriptions';
import { useGetUserSubscription } from '~/app/hooks/useGetUserSubscription';

jest.mock('~/app/api/subscriptions', () => ({ getUserSubscription: jest.fn() }));

describe('useGetUserSubscription', () => {
  it('should request the subscription with the MaaS tenant header', async () => {
    const request = jest.fn().mockResolvedValue({ name: 'test-sub' });
    const forSubscription = jest.fn().mockReturnValue(request);
    jest.mocked(getUserSubscription).mockReturnValue(forSubscription);
    const { result } = renderHook(() => useGetUserSubscription('test-sub'), {
      wrapper: T2TenantProvider,
    });

    await waitFor(() => expect(result.current[1]).toBe(true));

    expect(forSubscription).toHaveBeenCalledWith('test-sub');
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({
      ...T2_TENANT_OPTIONS,
      signal: expect.any(AbortSignal),
    });
  });
});
