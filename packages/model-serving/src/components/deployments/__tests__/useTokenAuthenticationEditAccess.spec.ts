import { renderHook, waitFor } from '@testing-library/react';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { useTokenAuthenticationEditAccess } from '../useTokenAuthenticationEditAccess';

jest.mock('@odh-dashboard/k8s-core/api/accessReview');

const reviewAccess = jest.mocked(checkAccess);
const tokens = [{ k8sName: 'model-token', uuid: 'token-id', displayName: 'Existing token' }];

describe('useTokenAuthenticationEditAccess', () => {
  beforeEach(() => jest.resetAllMocks());

  it('should allow editing a named Secret with only update access', async () => {
    reviewAccess.mockImplementation(
      async ({ resource, verb, name }) =>
        resource === 'secrets' && verb === 'update' && name === 'model-token',
    );
    const { result } = renderHook(() => useTokenAuthenticationEditAccess('project', tokens, true));

    await waitFor(() => expect(result.current.allowed).toBe(true));
    expect(result.current.permissions).toEqual({
      create: false,
      update: new Set(['model-token']),
      delete: new Set(),
    });
    expect(reviewAccess.mock.calls.map(([attributes]) => attributes)).toEqual([
      { namespace: 'project', group: '', resource: 'secrets', verb: 'create' },
      { namespace: 'project', group: '', resource: 'secrets', verb: 'update', name: 'model-token' },
      { namespace: 'project', group: '', resource: 'secrets', verb: 'delete', name: 'model-token' },
    ]);
    expect(reviewAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'secrets' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
  });

  it('should deny token editing when adding a first token is unauthorized', async () => {
    reviewAccess.mockResolvedValue(false);
    const { result } = renderHook(() =>
      useTokenAuthenticationEditAccess('project', undefined, true),
    );

    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.allowed).toBe(false);
    expect(result.current.error).toBeUndefined();
    expect(reviewAccess).toHaveBeenCalledTimes(1);
  });

  it('should report access review errors and deny editing', async () => {
    const error = new Error('Access review unavailable');
    reviewAccess.mockResolvedValue(true).mockRejectedValueOnce(error);
    const { result } = renderHook(() => useTokenAuthenticationEditAccess('project', tokens, true));

    await waitFor(() => expect(result.current.error).toBe(error));
    expect(result.current.allowed).toBe(false);
  });
});
