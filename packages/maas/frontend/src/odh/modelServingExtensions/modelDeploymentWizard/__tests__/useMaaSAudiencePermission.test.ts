import { renderHook, waitFor } from '@testing-library/react';
import { mock404Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { k8sGetResource } from '@openshift/dynamic-plugin-sdk-utils';
import { useMaaSAudiencePermission } from '~/odh/modelServingExtensions/modelDeploymentWizard/useMaaSAudiencePermission';

const mockCheckAccess = jest.fn();
jest.mock('@odh-dashboard/plugin-core', () => ({
  useHostApiCore: () => ({ checkAccess: mockCheckAccess }),
}));
jest.mock('@openshift/dynamic-plugin-sdk-utils');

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

    await waitFor(() => expect(result.current).toEqual({ loaded: true, allowed: true }));
    expect(mockCheckAccess).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ ...deployment, verb: 'get', resource: 'maasmodelrefs' }),
    );
    expect(mockCheckAccess).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ namespace: deployment.namespace, name: '', verb: 'create' }),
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

    await waitFor(() => expect(result.current).toEqual({ loaded: true, allowed: false }));
    expect(mockCheckAccess).toHaveBeenLastCalledWith(
      expect.objectContaining({ ...deployment, verb: 'update' }),
    );
  });

  it('should check delete access before unpublishing a subscribed deployment', async () => {
    mockCheckAccess.mockResolvedValue(false);

    const { result } = renderHook(() => useMaaSAudiencePermission(deployment, true));

    await waitFor(() => expect(result.current).toEqual({ loaded: true, allowed: false }));
    expect(mockCheckAccess).toHaveBeenCalledTimes(1);
    expect(mockCheckAccess).toHaveBeenCalledWith(
      expect.objectContaining({ ...deployment, verb: 'delete' }),
    );
    expect(mockGet).not.toHaveBeenCalled();
  });
});
