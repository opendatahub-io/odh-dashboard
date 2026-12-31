import { renderHook, waitFor } from '@testing-library/react';
import {
  MaaSGatewayFieldWizardField,
  type MaaSGatewayFieldData,
} from '~/odh/modelServingExtensions/modelDeploymentWizard/MaaSGatewayField';

describe('MaaSGatewayField', () => {
  beforeEach(() => {
    jest.resetAllMocks();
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

  it('is included in the availability editor networking fields for LLM inference deployments', () => {
    expect(MaaSGatewayFieldWizardField.parentId).toBe('networking');
    expect(
      MaaSGatewayFieldWizardField.isActive({
        deploymentMethod: { method: 'llm-inference-service-llmd' },
      }),
    ).toBe(true);
  });
});
