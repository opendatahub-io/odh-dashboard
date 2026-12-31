import * as modArchCore from 'mod-arch-core';
import { listOrganizationServiceTemplates } from '~/app/api/organization-service-templates';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  handleRestFailures: jest.fn((response: Promise<unknown>) => response),
  restGET: jest.fn(),
}));

const mockRestGET = jest.mocked(modArchCore.restGET);

const template = {
  id: 'granite-premium',
  displayName: 'Granite Premium',
  models: [{ name: 'granite-3-8b', namespace: 'models' }],
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  status: 'Enabled',
  groups: ['data-science'],
  subscriptionName: 'org-granite-premium',
  hasOtherSubscription: false,
};

describe('listOrganizationServiceTemplates', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns the organization-scoped template list', async () => {
    mockRestGET.mockResolvedValue({ data: [template] });

    await expect(listOrganizationServiceTemplates()({} as never)).resolves.toEqual([template]);
    expect(mockRestGET).toHaveBeenCalledWith(
      '',
      expect.stringContaining('/api/v1/organization-service-templates'),
      {},
      {},
    );
  });

  it('rejects a malformed template instead of showing incorrect status', async () => {
    mockRestGET.mockResolvedValue({ data: [{ ...template, status: 'Unknown' }] });

    await expect(listOrganizationServiceTemplates()({} as never)).rejects.toThrow(
      'Invalid organization service templates response',
    );
  });
});
