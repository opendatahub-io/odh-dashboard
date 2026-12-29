import { renderHook, waitFor } from '@testing-library/react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import {
  MaaSGatewayFieldWizardField,
  type MaaSGatewayFieldData,
} from '~/odh/modelServingExtensions/modelDeploymentWizard/MaaSGatewayField';

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(),
}));

const mockUseFeatureFlag = jest.mocked(useFeatureFlag);

describe('MaaSGatewayField', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    mockUseFeatureFlag.mockReturnValue([true, jest.fn()]);
  });

  afterEach(() => {
    delete (global as { fetch?: typeof fetch }).fetch;
  });

  it('should load MaaS gateways when multi-tenancy is enabled', async () => {
    const gateways: MaaSGatewayFieldData = [
      { name: 'tenant-gateway', namespace: 'tenant-ns', maas: true },
    ];
    const fetchSpy = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ gateways }),
    } as Response);
    global.fetch = fetchSpy;

    const { result } = renderHook(() =>
      MaaSGatewayFieldWizardField.externalDataHook?.({
        project: { projectName: 'project-ns', setProjectName: jest.fn() },
      }),
    );

    await waitFor(() => expect(result.current).toMatchObject({ loaded: true, data: gateways }));
    expect(fetchSpy).toHaveBeenCalledWith(
      '/maas/api/v1/gateways?namespace=project-ns',
      expect.objectContaining({ method: 'GET' }),
    );
  });
});
