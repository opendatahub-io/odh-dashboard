import { renderHook, waitFor } from '@testing-library/react';
import { getNamespacesWithAccess } from '~/app/api/k8s';
import {
  CONNECTION_NAMESPACE_ACCESS_CHECKS,
  useCreateConnectionNamespaces,
} from '~/app/hooks/useCreateConnectionNamespaces';
import type { NamespaceAccessFailure, NamespaceKind } from '~/app/types';

jest.mock('~/app/api/k8s', () => ({
  getNamespacesWithAccess: jest.fn(),
}));

const mockGetNamespacesWithAccess = jest.mocked(getNamespacesWithAccess);
const requestNamespaces = jest.fn();

describe('useCreateConnectionNamespaces', () => {
  const namespaces: NamespaceKind[] = [
    { name: 'writable-project', displayName: 'Writable Project' },
  ];
  const failure: NamespaceAccessFailure = {
    namespace: 'broken-project',
    verb: 'create',
    group: 'dataconnecthub.opendatahub.io',
    resource: 'data-connections',
    message: 'access review unavailable',
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockGetNamespacesWithAccess.mockReturnValue(requestNamespaces);
  });

  it('returns the namespaces and failures reported by the access endpoint', async () => {
    requestNamespaces.mockResolvedValue({ namespaces, failedChecks: [failure] });

    const { result } = renderHook(() => useCreateConnectionNamespaces(true));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual(namespaces);
    expect(result.current[2]).toBeUndefined();
    expect(result.current[3]).toEqual([failure]);
    expect(mockGetNamespacesWithAccess).toHaveBeenCalledWith('');
    expect(requestNamespaces).toHaveBeenCalledWith(
      expect.anything(),
      CONNECTION_NAMESPACE_ACCESS_CHECKS,
    );
  });

  it('surfaces access-check request failures as the hook error', async () => {
    requestNamespaces.mockRejectedValue(new Error('access review failed'));

    const { result } = renderHook(() => useCreateConnectionNamespaces(true));

    await waitFor(() => expect(result.current[2]).toBeInstanceOf(Error));
    expect(result.current[0]).toEqual([]);
    expect(result.current[3]).toEqual([]);
  });

  it('reports not loaded while the enabled access request is pending', async () => {
    let resolveRequest: ((value: unknown) => void) | undefined;
    requestNamespaces.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const { result, rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) => useCreateConnectionNamespaces(enabled),
      { initialProps: { enabled: false } },
    );

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual([]);

    rerender({ enabled: true });

    await waitFor(() => expect(result.current[1]).toBe(false));
    expect(result.current[0]).toEqual([]);

    resolveRequest?.({ namespaces, failedChecks: [] });
    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual(namespaces);
  });

  it('does not request namespaces when disabled', async () => {
    const { result } = renderHook(() => useCreateConnectionNamespaces(false));

    await waitFor(() => expect(result.current[1]).toBe(true));
    expect(result.current[0]).toEqual([]);
    expect(result.current[3]).toEqual([]);
    expect(mockGetNamespacesWithAccess).not.toHaveBeenCalled();
  });
});
