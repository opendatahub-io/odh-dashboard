import { renderHook, waitFor } from '@testing-library/react';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { useTokenAuthenticationEditAccess } from '../useTokenAuthenticationEditAccess';

jest.mock('@odh-dashboard/k8s-core/api/accessReview');

const reviewAccess = jest.mocked(checkAccess);

describe('useTokenAuthenticationEditAccess', () => {
  beforeEach(() => jest.resetAllMocks());

  it('should require permission for every token operation in the deployment namespace', async () => {
    reviewAccess.mockResolvedValue(true);
    const { result } = renderHook(() => useTokenAuthenticationEditAccess('model', 'project', true));

    await waitFor(() => expect(result.current.allowed).toBe(true));
    expect(reviewAccess.mock.calls.map(([attributes]) => attributes)).toEqual([
      { namespace: 'project', group: '', resource: 'secrets', verb: 'create' },
      { namespace: 'project', group: '', resource: 'secrets', verb: 'update' },
      { namespace: 'project', group: '', resource: 'secrets', verb: 'delete' },
      {
        namespace: 'project',
        group: '',
        resource: 'serviceaccounts',
        verb: 'get',
        name: 'model-sa',
      },
      { namespace: 'project', group: '', resource: 'serviceaccounts', verb: 'create' },
      {
        namespace: 'project',
        group: 'rbac.authorization.k8s.io',
        resource: 'roles',
        verb: 'get',
        name: 'model-view-role',
      },
      {
        namespace: 'project',
        group: 'rbac.authorization.k8s.io',
        resource: 'roles',
        verb: 'create',
      },
      {
        namespace: 'project',
        group: 'rbac.authorization.k8s.io',
        resource: 'rolebindings',
        verb: 'get',
        name: 'model-view',
      },
      {
        namespace: 'project',
        group: 'rbac.authorization.k8s.io',
        resource: 'rolebindings',
        verb: 'create',
      },
    ]);
    expect(reviewAccess).toHaveBeenCalledWith(
      expect.objectContaining({ resource: 'secrets' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
  });

  it('should deny token editing when a token mutation is unauthorized', async () => {
    reviewAccess.mockImplementation(
      async ({ resource, verb }) => !(resource === 'secrets' && verb === 'update'),
    );
    const { result } = renderHook(() => useTokenAuthenticationEditAccess('model', 'project', true));

    await waitFor(() => expect(result.current.checking).toBe(false));
    expect(result.current.allowed).toBe(false);
    expect(result.current.error).toBeUndefined();
  });

  it('should report access review errors and deny editing', async () => {
    const error = new Error('Access review unavailable');
    reviewAccess.mockResolvedValue(true).mockRejectedValueOnce(error);
    const { result } = renderHook(() => useTokenAuthenticationEditAccess('model', 'project', true));

    await waitFor(() => expect(result.current.error).toBe(error));
    expect(result.current.allowed).toBe(false);
  });
});
