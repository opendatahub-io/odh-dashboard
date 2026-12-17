/* eslint-disable camelcase */
import { isModArchResponse, restGET } from 'mod-arch-core';
import { getMaaSSubscriptions } from '~/app/api/maas';

jest.mock('mod-arch-core', () => ({
  handleRestFailures: jest.fn((promise) => promise),
  isModArchResponse: jest.fn(),
  restGET: jest.fn(),
  asEnumMember: jest.fn((value: unknown) => value),
  DeploymentMode: { Federated: 'federated', Standalone: 'standalone', Kubeflow: 'kubeflow' },
}));

const mockRestGET = jest.mocked(restGET);
const mockIsModArchResponse = jest.mocked(isModArchResponse);

describe('getMaaSSubscriptions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should request subscriptions for the selected namespace', async () => {
    const response = {
      data: {
        subscriptions: [
          {
            name: 'enterprise',
            display_name: 'Enterprise',
            priority: 10,
            secret_name: 'autorag-maas-enterprise-a1b2c3d4',
          },
        ],
      },
    };
    mockRestGET.mockResolvedValue(response as never);
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getMaaSSubscriptions('')('my-project')({})).resolves.toEqual({
      subscriptions: [
        {
          name: 'enterprise',
          displayName: 'Enterprise',
          priority: 10,
          secretName: 'autorag-maas-enterprise-a1b2c3d4',
        },
      ],
    });
    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      '/autorag/api/v1/maas/subscriptions',
      { namespace: 'my-project' },
      {},
    );
  });

  it('should reject malformed subscription responses', async () => {
    mockRestGET.mockResolvedValue({
      data: { subscriptions: [{ name: 'missing-fields' }] },
    } as never);
    mockIsModArchResponse.mockReturnValue(true);

    await expect(getMaaSSubscriptions('')('my-project')({})).rejects.toThrow(
      'Invalid response format',
    );
  });
});
