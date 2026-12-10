import { renderHook, waitFor } from '@testing-library/react';
import { getNamespacesWithAccess } from '~/app/api/k8s';
import {
  CONNECTION_NAMESPACE_ACCESS_CHECKS,
  useCreateConnectionNamespaces,
} from '~/app/hooks/useCreateConnectionNamespaces';
import type { NamespaceKind } from '~/app/types';

jest.mock('~/app/api/k8s', () => ({
  getNamespacesWithAccess: jest.fn(),
}));

const mockGetNamespacesWithAccess = jest.mocked(getNamespacesWithAccess);
const requestNamespaces = jest.fn();

describe('useCreateConnectionNamespaces', () => {
  const namespaces: NamespaceKind[] = [
    { name: 'writable-project', displayName: 'Writable Project' },
  ];

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetNamespacesWithAccess.mockReturnValue(requestNamespaces);
  });

  it('returns the namespaces reported by the access-aware endpoint', async () => {
    requestNamespaces.mockResolvedValue(namespaces);

    const { result } = renderHook(() => useCreateConnectionNamespaces(true));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual(namespaces);
    expect(result.current[2]).toBeUndefined();
    expect(mockGetNamespacesWithAccess).toHaveBeenCalledWith('');
    expect(requestNamespaces).toHaveBeenCalledWith(
      expect.anything(),
      CONNECTION_NAMESPACE_ACCESS_CHECKS,
    );
  });

  it('surfaces access-check failures as the hook error', async () => {
    requestNamespaces.mockRejectedValue(new Error('access review failed'));

    const { result } = renderHook(() => useCreateConnectionNamespaces(true));

    await waitFor(() => expect(result.current[2]).toBeInstanceOf(Error));
    expect(result.current[0]).toEqual([]);
  });

  it('does not request namespaces when disabled', async () => {
    const { result } = renderHook(() => useCreateConnectionNamespaces(false));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual([]);
    expect(mockGetNamespacesWithAccess).not.toHaveBeenCalled();
  });
});
