import * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { createTrackingWrapper } from '~/__tests__/unit/testUtils/TrackingProvider';
import MaaSModelsPageProvider from '~/app/pages/MaaSModelsPageProvider';

jest.mock('~/app/hooks/useAiAssetModelAsServiceEnabled', () => ({
  __esModule: true,
  default: () => true,
}));
jest.mock('~/app/hooks/useGenAiDashboardConfig', () => ({
  __esModule: true,
  default: () => undefined,
}));

describe('MaaSModelsPageProvider', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should load the portal models page without asking for tenants or sending a tenant header', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, text: () => Promise.resolve('{"data":[]}') });
    global.fetch = fetchMock;

    render(
      <MemoryRouter>
        <MaaSModelsPageProvider />
      </MemoryRouter>,
      { wrapper: createTrackingWrapper(jest.fn()) },
    );

    await waitFor(() => expect(screen.getByTestId('maas-models-empty')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain('/gen-ai/api/v1/aaa/models');
    expect(init.headers).toEqual({});
  });
});
