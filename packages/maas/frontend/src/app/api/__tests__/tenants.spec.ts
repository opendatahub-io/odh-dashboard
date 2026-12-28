import * as modArchCore from 'mod-arch-core';
import { listTenants } from '~/app/api/tenants';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  handleRestFailures: jest.fn((promise: Promise<unknown>) => promise),
  restGET: jest.fn(),
}));

const mockRestGET = jest.mocked(modArchCore.restGET);

describe('listTenants', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should return the caller-visible tenant list', async () => {
    const tenants = [
      { name: 'red', gateway: { name: 'red-gateway' } },
      { name: 'blue', default: true, gateway: { name: 'blue-gateway' } },
    ];
    mockRestGET.mockResolvedValue({ data: { tenants } });

    await expect(listTenants()({})).resolves.toEqual(tenants);
    expect(mockRestGET).toHaveBeenCalledWith('', '/maas/api/v1/tenants', {}, {});
  });

  it('should reject an invalid response so Governance can fall back without a header', async () => {
    mockRestGET.mockResolvedValue({ data: { tenants: [{ name: '', gateway: {} }] } });

    await expect(listTenants()({})).rejects.toThrow('Invalid tenant response format');
  });
});
