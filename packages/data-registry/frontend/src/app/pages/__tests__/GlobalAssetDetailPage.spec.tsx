import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useGenericTable } from '~/app/hooks/useGenericTable';
import { useVolume } from '~/app/hooks/useVolume';
import { useGlobalProjectDiscovery } from '~/app/hooks/useGlobalProjectDiscovery';
import GlobalAssetDetailPage from '~/app/pages/GlobalAssetDetailPage';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));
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

const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseGenericTable = jest.mocked(useGenericTable);
const mockUseVolume = jest.mocked(useVolume);
const mockUseGlobalProjectDiscovery = jest.mocked(useGlobalProjectDiscovery);

describe('GlobalAssetDetailPage', () => {
  beforeEach(() => {
    mockUseWorkingProject.mockReturnValue({
      status: 'provider-absent',
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });
    mockUseGenericTable.mockReturnValue([null, true, undefined, jest.fn()]);
    mockUseVolume.mockReturnValue([null, true, undefined, jest.fn()]);
    mockUseGlobalProjectDiscovery.mockReturnValue([
      { state: 'unavailable', projects: [] },
      true,
      undefined,
      jest.fn(),
    ]);
  });

  it('explains when the global source selection is unavailable', () => {
    render(
      <MemoryRouter initialEntries={['/global/assets/table/collection/asset']}>
        <Routes>
          <Route
            path="/global/assets/:assetType/:collection/:name"
            element={<GlobalAssetDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByText('Unable to verify the configured global source. Retry to check it again.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('No global source is currently selected.')).not.toBeInTheDocument();
  });

  it('explains when no global source is selected', () => {
    mockUseGlobalProjectDiscovery.mockReturnValue([
      { state: 'unset', projects: [] },
      true,
      undefined,
      jest.fn(),
    ]);

    render(
      <MemoryRouter initialEntries={['/global/assets/table/collection/asset']}>
        <Routes>
          <Route
            path="/global/assets/:assetType/:collection/:name"
            element={<GlobalAssetDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('No global source is currently selected.')).toBeInTheDocument();
    expect(
      screen.queryByText('Unable to verify the configured global source. Retry to check it again.'),
    ).not.toBeInTheDocument();
  });

  it('shows a permission-specific message when the caller cannot read the global asset', () => {
    mockUseGlobalProjectDiscovery.mockReturnValue([
      { state: 'selected', projects: [{ namespace: 'shared-catalog' }] },
      true,
      undefined,
      jest.fn(),
    ]);
    mockUseGenericTable.mockReturnValue([
      null,
      true,
      new Error('status code 403: Forbidden'),
      jest.fn(),
    ]);

    render(
      <MemoryRouter initialEntries={['/global/assets/table/collection/asset']}>
        <Routes>
          <Route
            path="/global/assets/:assetType/:collection/:name"
            element={<GlobalAssetDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Access to global source assets is forbidden')).toBeInTheDocument();
    expect(
      screen.getByText('You do not have permission to read assets in the selected source project.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('status code 403: Forbidden')).not.toBeInTheDocument();
  });

  it('shows a terminal connection state for read-only global asset details', () => {
    mockUseGlobalProjectDiscovery.mockReturnValue([
      { state: 'selected', projects: [{ namespace: 'shared-catalog' }] },
      true,
      undefined,
      jest.fn(),
    ]);
    mockUseGenericTable.mockReturnValue([mockAssetResponse(), true, undefined, jest.fn()]);

    render(
      <MemoryRouter initialEntries={['/global/assets/table/default/test-table']}>
        <Routes>
          <Route
            path="/global/assets/:assetType/:collection/:name"
            element={<GlobalAssetDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('Connection unavailable')).toBeInTheDocument();
    expect(screen.queryByText('Loading connection...')).not.toBeInTheDocument();
  });
});
