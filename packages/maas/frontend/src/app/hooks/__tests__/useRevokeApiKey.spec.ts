import { act, renderHook } from '@testing-library/react';
import { T2_TENANT_OPTIONS, T2TenantProvider } from '~/__tests__/unit/testUtils/T2TenantProvider';
import { revokeApiKey } from '~/app/api/api-keys';
import useRevokeApiKey from '~/app/hooks/useRevokeApiKey';

jest.mock('~/app/api/api-keys', () => ({ revokeApiKey: jest.fn() }));

describe('useRevokeApiKey', () => {
  it('should revoke the key with the MaaS tenant header', async () => {
    const request = jest.fn().mockResolvedValue(undefined);
    jest.mocked(revokeApiKey).mockReturnValue(request);
    const { result } = renderHook(() => useRevokeApiKey(), { wrapper: T2TenantProvider });

    await act(() => result.current.revokeApiKeyCallback('test-key'));

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(T2_TENANT_OPTIONS, 'test-key');
  });
});
