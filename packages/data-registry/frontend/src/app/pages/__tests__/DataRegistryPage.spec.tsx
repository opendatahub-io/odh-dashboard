import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import DataRegistryPage from '~/app/pages/DataRegistryPage';
import DataRegistryCoreLoader from '~/app/pages/DataRegistryCoreLoader';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useAssets } from '~/app/hooks/useAssets';
import { useCollections } from '~/app/hooks/useCollections';
import { useConnections } from '~/app/hooks/useConnections';
import { useLabels } from '~/app/hooks/useLabels';

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    ProviderAbsent: 'provider-absent',
    Loading: 'loading',
    Listed: 'listed',
    EmptyList: 'empty-list',
    NoProjectSelected: 'no-project-selected',
    ListingUnavailable: 'listing-unavailable',
    ProjectSourceError: 'project-source-error',
    RouteInvalid: 'route-invalid',
  },
  requiresWorkingProjectSelection: (status: string) =>
    ['loading', 'project-source-error', 'no-project-selected'].includes(status),
  useWorkingProject: jest.fn(),
}));

jest.mock('~/app/hooks/useNamespaces', () => ({ useNamespaces: jest.fn() }));
jest.mock('~/app/hooks/useAssets', () => ({ useAssets: jest.fn() }));
jest.mock('~/app/hooks/useCollections', () => ({ useCollections: jest.fn() }));
jest.mock('~/app/hooks/useConnections', () => ({ useConnections: jest.fn() }));
jest.mock('~/app/hooks/useLabels', () => ({ useLabels: jest.fn() }));
jest.mock('~/app/hooks/useDataRegistryTrackEvent', () => ({
  useDataRegistryTrackEvent: () => jest.fn(),
}));

jest.mock('~/app/utilities/access', () => ({
  hasDataRegistryWriteAccess: () => false,
  useDataRegistryAccess: () => ({}),
}));
jest.mock('~/app/utilities/connectionUtils', () => ({
  shouldDisplayConnectionWarning: () => false,
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => ({
  __esModule: true,
  default: ({
    namespace,
    onSelection,
    getSelectionHref,
    namespacesOverride,
  }: {
    namespace: string;
    onSelection: (name: string) => void;
    getSelectionHref?: (name: string) => string | undefined;
    namespacesOverride?: { name: string; displayName?: string }[];
  }) => (
    <button
      data-testid="project-selector"
      data-selection-href={getSelectionHref?.('project-b')}
      data-project-options={JSON.stringify(namespacesOverride)}
      onClick={() => onSelection('project-b')}
    >
      {namespace}
    </button>
  ),
}));

jest.mock('~/app/components/RegistryTable', () => ({
  __esModule: true,
  default: ({
    project,
    onManageCollections,
    onManageLabels,
    onRegisterData,
    onRetry,
  }: {
    project: string;
    onManageCollections: () => void;
    onManageLabels: () => void;
    onRegisterData: () => void;
    onRetry: () => void;
  }) => (
    <>
      <div data-testid="registry-project">{project}</div>
      <input data-testid="table-filter" defaultValue="" />
      <button data-testid="open-collections" onClick={onManageCollections}>
        Collections
      </button>
      <button data-testid="open-labels" onClick={onManageLabels}>
        Labels
      </button>
      <button data-testid="open-register" onClick={onRegisterData}>
        Register
      </button>
      <button data-testid="retry-registry" onClick={onRetry}>
        Retry
      </button>
    </>
  ),
}));

jest.mock('~/app/components/ManageCollectionsModal', () => ({
  __esModule: true,
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <span data-testid="collections-modal" /> : null,
}));
jest.mock('~/app/components/ManageLabelsModal', () => ({
  __esModule: true,
  default: ({ isOpen }: { isOpen: boolean }) =>
    isOpen ? <span data-testid="labels-modal" /> : null,
}));
jest.mock('~/app/components/RegisterDataModal', () => ({
  __esModule: true,
  default: ({ isOpen, onCreated }: { isOpen: boolean; onCreated: () => void | Promise<void> }) =>
    isOpen ? (
      <>
        <span data-testid="register-modal" />
        <button type="button" data-testid="complete-registration" onClick={() => void onCreated()}>
          Complete registration
        </button>
      </>
    ) : null,
}));
jest.mock('~/app/components/NewProjectButton', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/errors/ServiceUnavailableError', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/errors/AccessDeniedError', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('~/app/components/errors/ConnectionError', () => ({
  __esModule: true,
  default: () => null,
}));

jest.mock('~/images/RHOAI-Registerdata-Noprojects-RGB.png', () => 'no-projects.png');

const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseNamespaces = jest.mocked(useNamespaces);
const mockUseAssets = jest.mocked(useAssets);
const mockUseCollections = jest.mocked(useCollections);
const mockUseConnections = jest.mocked(useConnections);
const mockUseLabels = jest.mocked(useLabels);
const mockAssetsRefresh = jest.fn().mockResolvedValue([]);
const mockCollectionsRefresh = jest.fn().mockResolvedValue([]);
const mockConnectionsRefresh = jest.fn().mockResolvedValue([]);
const mockLabelsRefresh = jest.fn().mockResolvedValue([]);

const projects = [{ name: 'project-a' }, { name: 'project-b' }];

const LocationCapture: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
};

const renderPage = (initialEntry: string) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <DataRegistryPage />
      <LocationCapture />
    </MemoryRouter>,
  );

describe('DataRegistryPage project synchronization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAssetsRefresh.mockResolvedValue([]);
    mockCollectionsRefresh.mockResolvedValue([]);
    mockConnectionsRefresh.mockResolvedValue([]);
    mockLabelsRefresh.mockResolvedValue([]);
    mockUseNamespaces.mockReturnValue([projects, true, undefined, jest.fn()] as ReturnType<
      typeof useNamespaces
    >);
    mockUseAssets.mockReturnValue([[], true, undefined, mockAssetsRefresh, []]);
    mockUseCollections.mockReturnValue([[], true, undefined, mockCollectionsRefresh] as ReturnType<
      typeof useCollections
    >);
    mockUseConnections.mockReturnValue([[], true, undefined, mockConnectionsRefresh, [], []]);
    mockUseLabels.mockReturnValue([[], true, undefined, mockLabelsRefresh] as ReturnType<
      typeof useLabels
    >);
    mockUseWorkingProject.mockReturnValue({
      status: 'listed',
      projects,
      activeProject: { name: 'project-a' },
      selectProject: jest.fn(),
    });
  });

  it('should leave query normalization to the loader', () => {
    renderPage('/ai-hub/data/browse?tab=assets');
    expect(screen.getByTestId('location')).toHaveTextContent('/ai-hub/data/browse?tab=assets');
    expect(screen.getByTestId('location')).not.toHaveTextContent('project=');
  });

  it('should use the working project even when a nonempty BFF list does not contain it', () => {
    mockUseNamespaces.mockReturnValue([[{ name: 'project-b' }], true, undefined, jest.fn()]);
    renderPage('/ai-hub/data/browse?project=project-a');
    expect(screen.getByTestId('registry-project')).toHaveTextContent('project-a');
    expect(mockUseAssets).toHaveBeenLastCalledWith('project-a');
    expect(mockUseConnections).toHaveBeenLastCalledWith('project-a');
    expect(mockUseWorkingProject().selectProject).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/data/browse?project=project-a',
    );
  });

  it('should retain the working project selection and URL while BFF namespaces load and then arrive', () => {
    mockUseNamespaces.mockReturnValue([[], false, undefined, jest.fn()]);
    const view = () => (
      <MemoryRouter initialEntries={['/ai-hub/data/browse?project=project-a']}>
        <DataRegistryPage />
        <LocationCapture />
      </MemoryRouter>
    );
    const { rerender } = render(view());
    expect(screen.getByTestId('registry-project')).toHaveTextContent('project-a');
    expect(screen.queryByText('Project not found')).not.toBeInTheDocument();
    expect(mockUseWorkingProject().selectProject).not.toHaveBeenCalled();

    mockUseNamespaces.mockReturnValue([projects, true, undefined, jest.fn()]);
    rerender(view());
    expect(screen.getByTestId('registry-project')).toHaveTextContent('project-a');
    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/data/browse?project=project-a',
    );
  });

  it('should ignore an empty BFF list when the working project provides the selected project', () => {
    mockUseNamespaces.mockReturnValue([[], true, undefined, jest.fn()]);
    renderPage('/ai-hub/data/browse?project=project-a');
    expect(screen.getByTestId('registry-project')).toHaveTextContent('project-a');
    expect(mockUseWorkingProject().selectProject).not.toHaveBeenCalled();
    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/data/browse?project=project-a',
    );
  });

  it.each(['collections', 'labels', 'register'])(
    'should reset the %s modal and table state and scope data to the new project',
    async (modal) => {
      const view = () => (
        <MemoryRouter initialEntries={['/ai-hub/data/browse?project=project-a']}>
          <DataRegistryCoreLoader>
            <DataRegistryPage />
          </DataRegistryCoreLoader>
          <LocationCapture />
        </MemoryRouter>
      );
      const { rerender } = render(view());
      fireEvent.change(screen.getByTestId('table-filter'), {
        target: { value: 'old-project-filter' },
      });
      fireEvent.click(screen.getByTestId(`open-${modal}`));
      expect(screen.getByTestId(`${modal}-modal`)).toBeInTheDocument();
      expect(screen.getByTestId('table-filter')).toHaveValue('old-project-filter');

      mockUseWorkingProject.mockReturnValue({
        status: 'listed',
        projects,
        activeProject: projects[1],
        selectProject: jest.fn(),
      });
      rerender(view());

      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent('project=project-b'),
      );
      expect(screen.queryByTestId(`${modal}-modal`)).not.toBeInTheDocument();
      expect(screen.getByTestId('table-filter')).toHaveValue('');
      expect(screen.getByTestId('registry-project')).toHaveTextContent('project-b');
      expect(mockUseAssets).toHaveBeenLastCalledWith('project-b');
      expect(mockUseConnections).toHaveBeenLastCalledWith('project-b');
      expect(mockUseCollections).toHaveBeenLastCalledWith('project-b', [], []);
      expect(mockUseLabels).toHaveBeenLastCalledWith('project-b');
    },
  );

  it('should render the context project and leave URL reconciliation to the loader', () => {
    const selectProject = jest.fn();
    mockUseWorkingProject.mockReturnValue({
      status: 'listed',
      projects,
      activeProject: { name: 'project-a' },
      selectProject,
    });

    renderPage('/ai-hub/data/browse?project=project-b');

    expect(selectProject).not.toHaveBeenCalled();
    expect(screen.getByTestId('registry-project')).toHaveTextContent('project-a');
    expect(mockUseAssets).toHaveBeenLastCalledWith('project-a');
  });

  it('should not select or overwrite an invalid URL project', () => {
    const selectProject = jest.fn();
    mockUseWorkingProject.mockReturnValue({
      status: 'listed',
      projects,
      activeProject: { name: 'project-a' },
      selectProject,
    });

    renderPage('/ai-hub/data/browse?project=unknown&tab=assets');

    expect(selectProject).not.toHaveBeenCalled();
    expect(screen.queryByTestId('registry-project')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/ai-hub/data/browse?project=unknown&tab=assets',
    );
    expect(screen.getByText('Project not found')).toBeInTheDocument();
  });

  it('should not redirect to persisted state while the host has no active project', () => {
    mockUseWorkingProject.mockReturnValue({
      status: 'no-project-selected',
      projects,
      activeProject: null,
      selectProject: jest.fn(),
    });

    renderPage('/ai-hub/data/browse?tab=assets');

    expect(screen.getByTestId('location')).toHaveTextContent('/ai-hub/data/browse?tab=assets');
    expect(screen.getByTestId('select-project-empty-state')).toBeInTheDocument();
    expect(screen.getByText('Select a project to begin')).toBeInTheDocument();
  });

  it('should show the loading state while projects are loading', () => {
    mockUseWorkingProject.mockReturnValue({
      status: 'loading',
      projects,
      activeProject: null,
      selectProject: jest.fn(),
    });

    renderPage('/ai-hub/data/browse?tab=assets');

    expect(screen.getByText('Loading')).toBeInTheDocument();
  });

  it('should show the selection state when no working project is selected', () => {
    mockUseNamespaces.mockReturnValue([
      [{ name: 'project-a' }],
      true,
      undefined,
      jest.fn(),
    ] as ReturnType<typeof useNamespaces>);
    mockUseWorkingProject.mockReturnValue({
      status: 'no-project-selected',
      projects,
      activeProject: null,
      selectProject: jest.fn(),
    });

    renderPage('/ai-hub/data/browse?project=project-b');

    expect(screen.getByTestId('select-project-empty-state')).toBeInTheDocument();
    expect(screen.getByText('Select a project to begin')).toBeInTheDocument();
  });

  it('should use the shared invalid-project recovery with a Data Registry destination', () => {
    renderPage('/ai-hub/data/browse?project=missing');

    expect(screen.getByText('Project not found')).toBeInTheDocument();
    expect(screen.getByText('Project missing was not found.')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector')).toHaveAttribute(
      'data-project-options',
      JSON.stringify(projects.map(({ name }) => ({ name, displayName: name }))),
    );
    expect(screen.getByTestId('project-selector')).not.toHaveAttribute('data-selection-href');
  });

  it.each([
    ['loading', 'Loading'],
    ['project-source-error', 'Projects unavailable'],
  ] as const)(
    'should not classify a deep link as invalid while the host is %s',
    (status, title) => {
      mockUseWorkingProject.mockReturnValue({
        status,
        projects: [],
        activeProject: null,
        selectProject: jest.fn(),
      });
      renderPage('/ai-hub/data/browse?project=project-b');
      expect(screen.queryByText('Project not found')).not.toBeInTheDocument();
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(screen.getByTestId('location')).toHaveTextContent('?project=project-b');
    },
  );

  it('should refresh connections after data registration completes', async () => {
    const user = userEvent.setup();

    renderPage('/ai-hub/data/browse?project=project-a');

    await user.click(screen.getByTestId('open-register'));
    await user.click(screen.getByTestId('complete-registration'));

    await waitFor(() => {
      expect(mockAssetsRefresh).toHaveBeenCalledTimes(1);
      expect(mockCollectionsRefresh).not.toHaveBeenCalled();
      expect(mockConnectionsRefresh).toHaveBeenCalledTimes(1);
      expect(mockLabelsRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it('should refresh collection details when retrying a table load failure', async () => {
    const user = userEvent.setup();

    renderPage('/ai-hub/data/browse?project=project-a');
    await user.click(screen.getByTestId('retry-registry'));

    await waitFor(() => {
      expect(mockAssetsRefresh).toHaveBeenCalledTimes(1);
      expect(mockCollectionsRefresh).toHaveBeenCalledTimes(1);
      expect(mockConnectionsRefresh).toHaveBeenCalledTimes(1);
      expect(mockLabelsRefresh).toHaveBeenCalledTimes(1);
    });
  });

  it('should finish the post-registration refresh when connection refresh fails', async () => {
    const user = userEvent.setup();
    mockConnectionsRefresh.mockRejectedValueOnce(new Error('Connection refresh failed'));
    renderPage('/ai-hub/data/browse?project=project-a');

    await user.click(screen.getByTestId('open-register'));
    await user.click(screen.getByTestId('complete-registration'));

    await waitFor(() => {
      expect(mockAssetsRefresh).toHaveBeenCalledTimes(1);
      expect(mockCollectionsRefresh).not.toHaveBeenCalled();
      expect(mockConnectionsRefresh).toHaveBeenCalledTimes(1);
      expect(mockLabelsRefresh).toHaveBeenCalledTimes(1);
    });
  });
});
