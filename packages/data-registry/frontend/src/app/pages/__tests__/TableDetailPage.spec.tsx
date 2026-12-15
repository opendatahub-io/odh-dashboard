import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useParams } from 'react-router-dom';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { mockVolumeInfo } from '~/__mocks__/mockVolumeInfo';
import { useGenericTable } from '~/app/hooks/useGenericTable';
import { useVolume } from '~/app/hooks/useVolume';
import { useConnections } from '~/app/hooks/useConnections';
import TableDetailPage from '~/app/pages/TableDetailPage';
import * as access from '~/app/utilities/access';

jest.mock('~/app/hooks/useGenericTable', () => ({ useGenericTable: jest.fn() }));
jest.mock('~/app/hooks/useVolume', () => ({ useVolume: jest.fn() }));
jest.mock('~/app/hooks/useAssets', () => ({
  useAssets: jest.fn(() => [[], true, undefined, jest.fn(), []]),
}));
jest.mock('~/app/hooks/useLabels', () => ({
  useLabels: jest.fn(() => [[], true, undefined, jest.fn()]),
}));
jest.mock('~/app/hooks/useConnections', () => ({
  useConnections: jest.fn(() => [[], true, undefined, jest.fn(), [], []]),
}));
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn() }),
}));
jest.mock('~/app/hooks/useDataRegistryTrackEvent', () => ({
  useDataRegistryTrackEvent: () => jest.fn(),
}));
jest.mock('~/app/pages/TableDetailView', () => ({
  __esModule: true,
  default: () => <div data-testid="table-detail-view" />,
}));
jest.mock('~/app/components/ManageCollectionsModal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/ManageLabelsModal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/DeleteAssetModal', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/EditAssetModal', () => ({
  __esModule: true,
  default: ({ isOpen, onSaved }: { isOpen: boolean; onSaved: () => void }) =>
    isOpen ? (
      <button type="button" data-testid="edit-asset-modal" onClick={onSaved}>
        Save
      </button>
    ) : null,
}));
jest.mock('~/app/utilities/access', () => {
  const actual = jest.requireActual('~/app/utilities/access');
  return {
    ...actual,
    useDataRegistryAccess: jest.fn(() => actual.grantedRegistryAccess()),
  };
});
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: jest.fn(),
  useNavigate: () => jest.fn(),
}));

const renderPage = (search = '') =>
  render(
    <MemoryRouter initialEntries={[`/asset${search}`]}>
      <TableDetailPage />
    </MemoryRouter>,
  );

describe('TableDetailPage permissions', () => {
  beforeEach(() => {
    jest.mocked(useParams).mockReturnValue({
      assetType: 'table',
      project: 'test-project',
      collection: 'analytics',
      name: 'claims-data',
    });
    jest
      .mocked(useGenericTable)
      .mockReturnValue([mockAssetResponse({ name: 'claims-data' }), true, undefined, jest.fn()]);
    jest.mocked(useVolume).mockReturnValue([null, false, undefined, jest.fn()]);
    jest.mocked(access.useDataRegistryAccess).mockReturnValue(access.grantedRegistryAccess());
  });

  it.each(['table', 'volume'] as const)(
    'opens an existing %s editor from ?edit=true only when patch is allowed',
    async (assetType) => {
      jest.mocked(useParams).mockReturnValue({
        assetType,
        project: 'test-project',
        collection: 'analytics',
        name: 'claims-data',
      });
      if (assetType === 'volume') {
        jest.mocked(useGenericTable).mockReturnValue([null, false, undefined, jest.fn()]);
        jest
          .mocked(useVolume)
          .mockReturnValue([mockVolumeInfo({ name: 'claims-data' }), true, undefined, jest.fn()]);
      }
      jest.mocked(access.useDataRegistryAccess).mockReturnValue({
        create: false,
        patch: false,
        delete: true,
        loaded: true,
        refresh: jest.fn(),
      });

      const { rerender } = renderPage('?edit=true');
      expect(screen.queryByTestId('edit-asset-modal')).not.toBeInTheDocument();

      jest.mocked(access.useDataRegistryAccess).mockReturnValue({
        create: false,
        patch: true,
        delete: false,
        loaded: true,
        refresh: jest.fn(),
      });
      rerender(
        <MemoryRouter initialEntries={['/asset?edit=true']}>
          <TableDetailPage />
        </MemoryRouter>,
      );

      await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());
    },
  );

  it('keeps an open editor mounted after patch permission is revoked', async () => {
    const permissions = {
      create: false,
      patch: true,
      delete: false,
      loaded: true,
      refresh: jest.fn(),
    };
    jest.mocked(access.useDataRegistryAccess).mockImplementation(() => permissions);

    const { rerender } = renderPage('?edit=true');
    await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());

    permissions.patch = false;
    rerender(
      <MemoryRouter initialEntries={['/asset?edit=true']}>
        <TableDetailPage />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument();
  });

  it('refreshes connections after an asset edit is saved', async () => {
    const refreshConnections = jest.fn().mockResolvedValue([]);
    jest.mocked(useConnections).mockReturnValue([[], true, undefined, refreshConnections, [], []]);

    renderPage('?edit=true');
    await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('edit-asset-modal'));

    await waitFor(() => expect(refreshConnections).toHaveBeenCalledTimes(1));
  });
});
