import * as modArchCore from 'mod-arch-core';
import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import { listServiceTemplates } from '~/app/api/service-templates';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  restGET: jest.fn(),
}));

const mockRestGET = jest.mocked(modArchCore.restGET);

describe('listServiceTemplates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return the service templates and pass the request options on', async () => {
    const serviceTemplates = [
      mockServiceTemplate(),
      mockServiceTemplate({
        id: 'unlimited',
        description: undefined,
        inferencePriority: undefined,
        models: [{ name: 'flan-t5-small', namespace: 'maas-models', unlimited: true }],
      }),
    ];
    mockRestGET.mockResolvedValue({ data: serviceTemplates });
    const opts = { headers: { 'x-test': 'value' } };

    await expect(listServiceTemplates()(opts)).resolves.toEqual(serviceTemplates);
    expect(mockRestGET).toHaveBeenCalledTimes(1);
    expect(mockRestGET).toHaveBeenCalledWith('', '/maas/api/v1/service-templates', {}, opts);
  });

  it('should return an empty list', async () => {
    mockRestGET.mockResolvedValue({ data: [] });

    await expect(listServiceTemplates()({})).resolves.toEqual([]);
  });

  it.each([
    ['a list without the data envelope', [mockServiceTemplate()]],
    ['data that is not a list', { data: mockServiceTemplate() }],
    ['a template without a model', { data: [{ ...mockServiceTemplate(), models: [] }] }],
    [
      'a template with an invalid token limit',
      {
        data: [
          {
            ...mockServiceTemplate(),
            models: [{ name: 'a', namespace: 'b', tokenRateLimits: [{ limit: '1' }] }],
          },
        ],
      },
    ],
    [
      'a template without the organization count',
      { data: [{ ...mockServiceTemplate(), enabledOrganizationCount: undefined }] },
    ],
  ])('should reject %s', async (_name, response) => {
    mockRestGET.mockResolvedValue(response);

    await expect(listServiceTemplates()({})).rejects.toThrow('Invalid response format');
  });

  it('should reject with the message of the server', async () => {
    mockRestGET.mockResolvedValue({
      error: { code: '404', message: 'the requested resource could not be found' },
    });

    await expect(listServiceTemplates()({})).rejects.toThrow(
      'the requested resource could not be found',
    );
  });
});
