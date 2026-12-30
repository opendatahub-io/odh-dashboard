import { act, renderHook, waitFor } from '@testing-library/react';
import { mock404Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { checkAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import { k8sGetResource } from '@openshift/dynamic-plugin-sdk-utils';
import { useMaaSAudiencePermission } from '~/odh/modelServingExtensions/modelDeploymentWizard/useMaaSAudiencePermission';

jest.mock('@odh-dashboard/k8s-core/api/accessReview');
jest.mock('@openshift/dynamic-plugin-sdk-utils');

const mockCheckAccess = jest.mocked(checkAccess);
const mockGet = jest.mocked(k8sGetResource);
const deployment = { name: 'example-model', namespace: 'example-project' };

describe('useMaaSAudiencePermission', () => {
  beforeEach(() => jest.resetAllMocks());

  it('should permit publication with create access when the reference is missing', async () => {
    mockCheckAccess.mockResolvedValue(true);
    mockGet.mockRejectedValue(
      Object.assign(new Error('MaaSModelRef not found'), { statusObject: mock404Error({}) }),
    );

    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, false));

    await waitFor(() => expect(result.current).toMatchObject({ loaded: true, allowed: true }));
    expect(mockCheckAccess).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ ...deployment, verb: 'get', resource: 'maasmodelrefs' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
    expect(mockCheckAccess).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ namespace: deployment.namespace, name: '', verb: 'create' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
  });

  it('should require update access to publish when the reference already exists', async () => {
    mockCheckAccess.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mockGet.mockResolvedValue({
      apiVersion: 'maas.opendatahub.io/v1alpha1',
      kind: 'MaaSModelRef',
      metadata: deployment,
    });

    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, false));

    await waitFor(() => expect(result.current).toMatchObject({ loaded: true, allowed: false }));
    expect(mockCheckAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...deployment, verb: 'update' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
  });

  it('should check delete access before unpublishing a subscribed deployment', async () => {
    mockCheckAccess.mockResolvedValue(false);

    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, true));

    await waitFor(() => expect(result.current).toMatchObject({ loaded: true, allowed: false }));
    expect(result.current.error).toBeUndefined();
    expect(mockCheckAccess).toHaveBeenCalledTimes(1);
    expect(mockCheckAccess).toHaveBeenCalledWith(
      expect.objectContaining({ ...deployment, verb: 'delete' }),
      expect.objectContaining({ failureMode: 'reject' }),
    );
    expect(mockGet).not.toHaveBeenCalled();
  });

  it('should report an access review failure and allow a retry', async () => {
    const error = new Error('Access review unavailable');
    mockCheckAccess.mockRejectedValueOnce(error).mockResolvedValueOnce(true);
    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, true));

    await waitFor(() =>
      expect(result.current).toMatchObject({ loaded: true, allowed: false, error }),
    );
    await act(async () => {
      await result.current.retry();
    });

    expect(result.current).toMatchObject({ loaded: true, allowed: true });
    expect(result.current.error).toBeUndefined();
  });

  it('should report a failed ModelRef lookup without checking create or update access', async () => {
    const error = new Error('ModelRef lookup failed');
    mockCheckAccess.mockResolvedValue(true);
    mockGet.mockRejectedValue(error);
    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, false));

    await waitFor(() =>
      expect(result.current).toMatchObject({ loaded: true, allowed: false, error }),
    );
    expect(mockCheckAccess).toHaveBeenCalledTimes(1);
  });
});
