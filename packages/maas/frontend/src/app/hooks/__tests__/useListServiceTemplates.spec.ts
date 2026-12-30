import { mockServiceTemplate } from '~/__mocks__/mockServiceTemplates';
import { testHook, standardUseFetchState } from '~/__tests__/unit/testUtils/hooks';
import * as serviceTemplatesApi from '~/app/api/service-templates';
import { useListServiceTemplates } from '~/app/hooks/useListServiceTemplates';

jest.mock('~/app/api/service-templates', () => ({
  listServiceTemplates: jest.fn(),
}));

const mockListServiceTemplates = jest.mocked(serviceTemplatesApi.listServiceTemplates);

describe('useListServiceTemplates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should return the service templates once they are loaded', async () => {
    const serviceTemplates = [mockServiceTemplate()];
    const request = jest.fn().mockResolvedValue(serviceTemplates);
    mockListServiceTemplates.mockReturnValue(request);

    const renderResult = testHook(useListServiceTemplates)();
    expect(renderResult).hookToStrictEqual(standardUseFetchState([]));
    expect(renderResult).hookToHaveUpdateCount(1);

    await renderResult.waitForNextUpdate();
    expect(renderResult).hookToStrictEqual(standardUseFetchState(serviceTemplates, true));
    expect(renderResult).hookToHaveUpdateCount(2);

    renderResult.rerender();
    expect(renderResult).hookToBeStable([true, true, true, true]);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('should return the error when the request fails', async () => {
    mockListServiceTemplates.mockReturnValue(jest.fn().mockRejectedValue(new Error('refused')));

    const renderResult = testHook(useListServiceTemplates)();
    await renderResult.waitForNextUpdate();

    expect(renderResult).hookToStrictEqual(standardUseFetchState([], false, new Error('refused')));
  });
});
