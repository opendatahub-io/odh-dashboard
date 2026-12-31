import * as serviceTemplatesApi from '~/app/api/organization-service-templates';
import { useListOrganizationServiceTemplates } from '~/app/hooks/useListOrganizationServiceTemplates';
import type { OrganizationServiceTemplate } from '~/app/types/organization-service-templates';
import { standardUseFetchState, testHook } from '~/__tests__/unit/testUtils/hooks';

jest.mock('~/app/api/organization-service-templates', () => ({
  listOrganizationServiceTemplates: jest.fn(),
}));

const mockList = jest.mocked(serviceTemplatesApi.listOrganizationServiceTemplates);

const template: OrganizationServiceTemplate = {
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

describe('useListOrganizationServiceTemplates', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should return the organization templates after loading', async () => {
    mockList.mockReturnValue(() => Promise.resolve([template]));

    const result = testHook(useListOrganizationServiceTemplates)();
    await result.waitForNextUpdate();

    expect(result).hookToStrictEqual(standardUseFetchState([template], true));
    expect(mockList).toHaveBeenCalledTimes(1);
  });

  it('should expose a fetch error', async () => {
    const error = new Error('Templates unavailable');
    mockList.mockReturnValue(() => Promise.reject(error));

    const result = testHook(useListOrganizationServiceTemplates)();
    await result.waitForNextUpdate();

    expect(result).hookToStrictEqual(standardUseFetchState([], false, error));
  });
});
