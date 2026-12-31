import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useAssets } from '~/app/hooks/useAssets';
import { useGenericTable } from '~/app/hooks/useGenericTable';
import { useVolume } from '~/app/hooks/useVolume';
import { useGlobalProjectDiscovery } from '~/app/hooks/useGlobalProjectDiscovery';
import GlobalAssetDetailPage from '~/app/pages/GlobalAssetDetailPage';
import GlobalDataAssetsPage from '~/app/pages/GlobalDataAssetsPage';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { GLOBAL_DATA_ASSETS_PATH } from '~/app/utilities/routes';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));
jest.mock('~/app/hooks/useAssets', () => ({ useAssets: jest.fn() }));
jest.mock('~/app/hooks/useGenericTable', () => ({ useGenericTable: jest.fn() }));
jest.mock('~/app/hooks/useVolume', () => ({ useVolume: jest.fn() }));
jest.mock('~/app/hooks/useGlobalProjectDiscovery', () => ({
  useGlobalProjectDiscovery: jest.fn(),
}));
jest.mock('~/app/hooks/useGlobalProjectNavigationFilter', () => ({
  useGlobalProjectNavigationFilter: jest.fn(),
}));
jest.mock('~/app/hooks/useIsDataRegistryAdmin', () => ({
  __esModule: true,
  default: () => false,
}));
jest.mock('~/app/pages/TableDetailView', () => ({
  __esModule: true,
  default: ({ asset }: { asset: { display_name?: string } }) => (
    <div data-testid="global-asset-detail">{asset.display_name}</div>
  ),
}));

const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseAssets = jest.mocked(useAssets);
const mockUseGenericTable = jest.mocked(useGenericTable);
const mockUseVolume = jest.mocked(useVolume);
const mockUseGlobalProjectDiscovery = jest.mocked(useGlobalProjectDiscovery);
const globalAssets: ReturnType<typeof useAssets>[0] = [
  {
    name: 'Claims data',
    resourceName: 'claims-data',
    description: 'Shared claims table',
    format: 'parquet',
    assetType: 'table',
    location: '',
    connectionRef: '',
    labels: ['production'],
    collection: 'analytics',
    properties: { owner: 'risk-team' },
  },
  {
    name: 'Policy documents',
    resourceName: 'policy-documents',
    description: 'Policy reference files',
    format: 'documents',
    assetType: 'volume',
    location: '',
    connectionRef: '',
    labels: ['reference'],
    collection: 'knowledge',
    properties: {},
  },
];

describe('GlobalDataAssetsPage', () => {
  beforeEach(() => {
    mockUseWorkingProject.mockReturnValue({ activeProject: { name: 'my-project' } } as ReturnType<
      typeof useWorkingProject
    >);
    mockUseAssets.mockReturnValue([globalAssets, true, undefined, jest.fn(), ['analytics']]);
    mockUseGenericTable.mockReturnValue([
      // eslint-disable-next-line camelcase -- mirrors the generated asset API field.
      mockAssetResponse({ name: 'claims-data', display_name: 'Claims data' }),
      true,
      undefined,
      jest.fn(),
    ]);
    mockUseVolume.mockReturnValue([null, false, undefined, jest.fn()]);
    mockUseGlobalProjectDiscovery.mockReturnValue([
      { state: 'selected', projects: [{ namespace: 'global-catalog' }] },
      true,
      undefined,
      jest.fn(),
    ]);
  });

  it('opens a caller-visible global asset and preserves the local project on return', () => {
    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
          <Route
            path={`${GLOBAL_DATA_ASSETS_PATH}/assets/:assetType/:collection/:name`}
            element={<GlobalAssetDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Claims data' }));

    expect(screen.getByTestId('global-asset-detail')).toHaveTextContent('Claims data');
    expect(
      screen.getByText('Read-only details from the global source project.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to global data assets' })).toHaveAttribute(
      'href',
      `${GLOBAL_DATA_ASSETS_PATH}?project=my-project`,
    );
  });

  it('shows the shared category, value, and search filters without project actions', () => {
    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('global-filter-category')).toHaveTextContent('Labels');
    expect(screen.getByTestId('global-filter-value')).toHaveTextContent('Labels');
    expect(screen.getByTestId('global-asset-search')).toBeInTheDocument();
    expect(screen.getByTestId('global-assets-toolbar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register data' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Actions' })).not.toBeInTheDocument();
  });

  it.each([
    { name: 'label', category: 'Labels', value: 'production' },
    { name: 'asset type', category: 'Asset type', value: 'Structured' },
    { name: 'format', category: 'Format', value: 'Apache Parquet' },
  ])('filters assets by $name independently', ({ category, value }) => {
    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    if (category !== 'Labels') {
      fireEvent.click(screen.getByTestId('global-filter-category'));
      fireEvent.click(screen.getByRole('option', { name: category }));
    }
    fireEvent.click(screen.getByTestId('global-filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: value }));

    expect(screen.getByText('Claims data')).toBeInTheDocument();
    expect(screen.queryByText('Policy documents')).not.toBeInTheDocument();
  });

  it('filters searchable metadata independently', () => {
    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.change(screen.getByTestId('global-asset-search').querySelector('input')!, {
      target: { value: 'risk-team' },
    });

    expect(screen.getByText('Claims data')).toBeInTheDocument();
    expect(screen.queryByText('Policy documents')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('global-asset-search').querySelector('input')!, {
      target: { value: 'no-match' },
    });
    expect(screen.getByText('No matching global data assets')).toBeInTheDocument();
  });

  it('resets pagination when filters are applied and cleared', () => {
    const paginatedAssets = Array.from({ length: 12 }, (_, index) => ({
      ...globalAssets[0],
      name: `Asset ${index + 1}`,
      resourceName: `asset-${index + 1}`,
      labels: index === 11 ? ['rare'] : ['common'],
    }));
    mockUseAssets.mockReturnValue([paginatedAssets, true, undefined, jest.fn(), ['analytics']]);

    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Go to next page' }));
    expect(screen.getByText('Asset 11')).toBeInTheDocument();
    expect(screen.queryByText('Asset 1')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('global-filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'common' }));
    expect(screen.getByText('Asset 1')).toBeInTheDocument();
    expect(screen.queryByText('Asset 11')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Clear all filters' }));
    expect(screen.getByText('Asset 1')).toBeInTheDocument();
    expect(screen.queryByText('Asset 11')).not.toBeInTheDocument();
  });

  it('explains when the caller cannot read the selected source project', () => {
    mockUseAssets.mockReturnValue([
      [],
      true,
      new Error('status code 403: Forbidden'),
      jest.fn(),
      [],
    ]);

    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Access to global source assets is forbidden')).toBeInTheDocument();
    expect(
      screen.getByText('You do not have permission to read assets in the selected source project.'),
    ).toBeInTheDocument();
  });

  it('shows a generic message for non-permission asset loading errors', () => {
    mockUseAssets.mockReturnValue([[], true, new Error('registry is unavailable'), jest.fn(), []]);

    render(
      <MemoryRouter initialEntries={[GLOBAL_DATA_ASSETS_PATH]}>
        <Routes>
          <Route path={GLOBAL_DATA_ASSETS_PATH} element={<GlobalDataAssetsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Unable to load global data assets')).toBeInTheDocument();
    expect(screen.getByText('registry is unavailable')).toBeInTheDocument();
    expect(
      screen.queryByText('Access to global source assets is forbidden'),
    ).not.toBeInTheDocument();
  });
});
