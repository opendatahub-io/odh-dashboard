import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { useNamespaceSelector } from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import DataRegistryPage from '~/app/pages/DataRegistryPage';
import DataRegistryCoreLoader from '~/app/pages/DataRegistryCoreLoader';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useAssets } from '~/app/hooks/useAssets';
import { useCollections } from '~/app/hooks/useCollections';
import { useConnections } from '~/app/hooks/useConnections';
import { useLabels } from '~/app/hooks/useLabels';

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useNamespaceSelector: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    Listed: 'listed',
    RouteInvalid: 'route-invalid',
    ProjectSourceError: 'project-source-error',
    ListingUnavailable: 'listing-unavailable',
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
jest.mock('~/app/hooks/useGlobalProjectDiscovery', () => ({
  GlobalProjectDiscoveryProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  useGlobalProjectDiscovery: () => mockUseGlobalProjectDiscovery(),
}));
jest.mock('~/app/hooks/useDataRegistryTrackEvent', () => ({
  useDataRegistryTrackEvent: () => jest.fn(),
}));
jest.mock('~/app/hooks/useIsDataRegistryAdmin', () => ({
  __esModule: true,
  default: () => true,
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

const mockUseNamespaceSelector = jest.mocked(useNamespaceSelector);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseNamespaces = jest.mocked(useNamespaces);
const mockUseAssets = jest.mocked(useAssets);
const mockUseCollections = jest.mocked(useCollections);
const mockUseConnections = jest.mocked(useConnections);
const mockUseLabels = jest.mocked(useLabels);
const mockUseGlobalProjectDiscovery = jest.fn();
const mockAssetsRefresh = jest.fn().mockResolvedValue([]);
const mockCollectionsRefresh = jest.fn().mockResolvedValue([]);
const mockConnectionsRefresh = jest.fn().mockResolvedValue([]);
const mockLabelsRefresh = jest.fn().mockResolvedValue([]);

const projects = [{ name: 'project-a' }, { name: 'project-b' }];

const namespaceSelectorReturn = (
  overrides: Partial<ReturnType<typeof useNamespaceSelector>> = {},
): ReturnType<typeof useNamespaceSelector> => ({
  namespacesLoaded: true,
  namespaces: projects,
  preferredNamespace: undefined,
  updatePreferredNamespace: jest.fn(),
  clearStoredNamespace: jest.fn(),
  ...overrides,
});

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

describe('DataRegistryPage UPS project synchronization', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockAssetsRefresh.mockResolvedValue([]);
    mockCollectionsRefresh.mockResolvedValue([]);
    mockConnectionsRefresh.mockResolvedValue([]);
    mockLabelsRefresh.mockResolvedValue([]);
    mockUseNamespaceSelector.mockReturnValue(namespaceSelectorReturn());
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
    mockUseGlobalProjectDiscovery.mockReturnValue([undefined, true, undefined, jest.fn()]);
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      status: 'listed',
      projects,
      activeProject: { name: 'project-a' },
      selectProject: jest.fn(),
    });
  });

  it.each([
    { search: '?tab=assets', preferred: 'project-b', expected: 'project-b' },
    { search: '?project=missing&tab=assets', preferred: 'project-b', expected: 'project-b' },
    { search: '?tab=assets', preferred: undefined, expected: 'project-a' },
    { search: '?project=project-a&tab=assets', preferred: 'project-b', expected: 'project-a' },
  ])(
    'should normalize the legacy query $search with preference $preferred',
    async ({ search, preferred, expected }) => {
      mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
        typeof useIsAreaAvailable
      >);
      mockUseNamespaceSelector.mockReturnValue(
        namespaceSelectorReturn({
          preferredNamespace: preferred ? { name: preferred } : undefined,
        }),
      );

      renderPage(`/ai-hub/data/browse${search}`);

      await waitFor(() => {
        const query = new URLSearchParams(screen.getByTestId('location').textContent.split('?')[1]);
        expect(query.get('project')).toBe(expected);
        expect(query.get('tab')).toBe('assets');
      });
      expect(screen.getByTestId('registry-project')).toHaveTextContent(expected);
      expect(mockUseWorkingProject().selectProject).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('project-selector'));
      await waitFor(() =>
        expect(screen.getByTestId('location')).toHaveTextContent('project=project-b'),
      );
    },
  );

  it('should leave query normalization to the loader when UPS is enabled', () => {
    renderPage('/ai-hub/data/browse?tab=assets');
    expect(screen.getByTestId('location')).toHaveTextContent('/ai-hub/data/browse?tab=assets');
    expect(screen.getByTestId('location')).not.toHaveTextContent('project=');
  });

  it('should use the UPS project even when a nonempty BFF list does not contain it', () => {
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

  it('should retain the UPS selection and URL while BFF namespaces load and then arrive', () => {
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

  it('should ignore an empty BFF list when UPS provides the selected project', () => {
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

  it('should update the query when the legacy project selector changes', async () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      status: 'provider-absent',
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });
    const view = renderPage('/ai-hub/data/browse?project=project-a&tab=assets');
    fireEvent.click(screen.getByTestId('project-selector'));

    await waitFor(() => {
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/ai-hub/data/browse?project=project-b&tab=assets',
      );
    });
    view.unmount();
  });

  it.each(['project-a', 'project-b'])(
    'should persist only a changed legacy preference for %s',
    (projectName) => {
      const updatePreferredNamespace = jest.fn();
      mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
        typeof useIsAreaAvailable
      >);
      mockUseNamespaceSelector.mockReturnValue(
        namespaceSelectorReturn({
          preferredNamespace: { name: 'project-a' },
          updatePreferredNamespace,
        }),
      );
      mockUseWorkingProject.mockReturnValue({
        status: 'provider-absent',
        projects: [],
        activeProject: null,
        selectProject: jest.fn(),
      });

      renderPage(`/ai-hub/data/browse?project=${projectName}`);

      expect(screen.getByTestId('registry-project')).toHaveTextContent(projectName);
      if (projectName === 'project-a') {
        expect(updatePreferredNamespace).not.toHaveBeenCalled();
      } else {
        expect(updatePreferredNamespace).toHaveBeenCalledTimes(1);
        expect(updatePreferredNamespace).toHaveBeenCalledWith({
          name: 'project-b',
          displayName: 'project-b',
        });
      }
      expect(screen.getByTestId('project-selector')).toBeInTheDocument();
    },
  );

  it('should hide the local project selector when UPS is enabled', () => {
    renderPage('/ai-hub/data/browse?project=project-a');

    expect(screen.queryByTestId('project-selector')).not.toBeInTheDocument();
  });

  it('should not redirect to persisted state while UPS is loading or has no active project', () => {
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

  it('should show the selection state while UPS projects are loading', () => {
    mockUseWorkingProject.mockReturnValue({
      status: 'loading',
      projects,
      activeProject: null,
      selectProject: jest.fn(),
    });

    renderPage('/ai-hub/data/browse?tab=assets');

    expect(screen.getByText('Loading')).toBeInTheDocument();
  });

  it('should show the UPS selection state when no working project is selected', () => {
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
