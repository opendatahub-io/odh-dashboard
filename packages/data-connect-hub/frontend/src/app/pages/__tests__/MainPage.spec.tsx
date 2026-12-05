import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { useNamespaceSelector } from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
  type WorkingProjectStatus,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { isWorkingProjectLoaded } from '~/app/pages/MainPage';
import AppRoutes from '~/app/AppRoutes';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    Loading: 'loading',
    ProjectSourceError: 'project-source-error',
    Listed: 'listed',
    EmptyList: 'empty-list',
    NoProjectSelected: 'no-project-selected',
    ListingUnavailable: 'listing-unavailable',
    RouteInvalid: 'route-invalid',
    ProviderAbsent: 'provider-absent',
  },
  requiresWorkingProjectSelection: jest.fn((status: string) =>
    ['loading', 'project-source-error', 'no-project-selected'].includes(status),
  ),
  useWorkingProject: jest.fn(),
}));

jest.mock('mod-arch-core', () => ({
  useNamespaceSelector: jest.fn(),
  asEnumMember: (value: string | undefined) => value,
  DeploymentMode: { Federated: 'federated' },
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ProjectObjectType: { connections: 'connections' },
  TitleWithIcon: ({ title }: { title: React.ReactNode }) => <>{title}</>,
}));

jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelector', () => {
  const ProjectSelector = ({
    namespace,
    onSelection,
  }: {
    namespace: string;
    onSelection: (projectName: string) => void;
  }) => (
    <>
      <span data-testid="selected-project">{namespace}</span>
      <button type="button" data-testid="select-project-2" onClick={() => onSelection('project-2')}>
        Select project 2
      </button>
    </>
  );

  return { __esModule: true, default: ProjectSelector };
});

jest.mock('~/app/components/ApplicationsPage', () => {
  const ApplicationsPage = ({
    title,
    headerContent,
    children,
    empty,
    emptyMessage,
    loadError,
    loaded,
  }: {
    title: React.ReactNode;
    headerContent: React.ReactNode;
    children: React.ReactNode;
    empty?: boolean;
    emptyMessage?: string;
    loadError?: Error;
    loaded: boolean;
  }) => (
    <div>
      <div data-testid="page-title">{title}</div>
      <div data-testid="page-header">{headerContent}</div>
      <div data-testid="page-state">
        {loadError
          ? `error:${loadError.message}`
          : !loaded
            ? 'loading'
            : empty
              ? `empty:${emptyMessage}`
              : 'content'}
      </div>
      {children}
    </div>
  );

  return { __esModule: true, default: ApplicationsPage };
});

const mockConnectionsTab = jest.fn(({ namespace }: { namespace: string }) => (
  <div data-testid="connections-tab">{namespace}</div>
));

jest.mock('~/app/pages/ConnectionsTab', () => ({
  __esModule: true,
  default: (props: { namespace: string; isActive?: boolean }) => mockConnectionsTab(props),
}));

const mockConnectionTypesTab = jest.fn(({ namespace }: { namespace: string }) => (
  <div data-testid="connection-types-tab">{namespace}</div>
));

jest.mock('~/app/pages/ConnectionTypesTab', () => ({
  __esModule: true,
  default: (props: { namespace: string }) => mockConnectionTypesTab(props),
}));

jest.mock('~/app/pages/ConnectionTypeDetails', () => ({
  __esModule: true,
  default: () => <div data-testid="connection-type-details" />,
}));

const mockUseNamespaceSelector = jest.mocked(useNamespaceSelector);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const projects = [
  { name: 'project-1', displayName: 'Project 1' },
  { name: 'project-2', displayName: 'Project 2' },
];

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
};

const renderPage = (initialEntry: string) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/ai-hub/connections/*" element={<AppRoutes />} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

describe('MainPage', () => {
  const updatePreferredNamespace = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.ProviderAbsent,
    } as ReturnType<typeof useWorkingProject>);
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: projects,
      preferredNamespace: projects[0],
      updatePreferredNamespace,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });
  });

  it.each([
    [WorkingProjectStatusValue.Loading, false],
    [WorkingProjectStatusValue.ProjectSourceError, false],
    [WorkingProjectStatusValue.Listed, true],
    [WorkingProjectStatusValue.EmptyList, true],
    [WorkingProjectStatusValue.NoProjectSelected, true],
    [WorkingProjectStatusValue.ListingUnavailable, true],
    [WorkingProjectStatusValue.RouteInvalid, true],
    [WorkingProjectStatusValue.ProviderAbsent, true],
  ] as [WorkingProjectStatus, boolean][])('should mark %s as loaded=%s', (status, loaded) => {
    expect(isWorkingProjectLoaded(status)).toBe(loaded);
  });

  it('should not keep the page loading when the project list is empty', () => {
    expect(isWorkingProjectLoaded(WorkingProjectStatusValue.EmptyList)).toBe(true);
  });

  it('should not keep the page loading when project listing is unavailable', () => {
    expect(isWorkingProjectLoaded(WorkingProjectStatusValue.ListingUnavailable)).toBe(true);
  });

  it('should redirect the base route to the connection types tab', async () => {
    renderPage('/ai-hub/connections');

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/connections/connection-types?project=project-1',
      );
    });
  });

  it('should redirect before project-scoped content mounts from the base route', async () => {
    renderPage('/ai-hub/connections');

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/connections/connection-types?project=project-1',
      );
    });
  });

  it('should switch tabs while preserving the selected project', async () => {
    const user = userEvent.setup();
    renderPage('/ai-hub/connections/connection-types?project=project-1');

    await user.click(screen.getByTestId('tab-connections'));

    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/connections/connections?project=project-1',
    );
  });

  it('should render connection type details from the detail route', () => {
    renderPage('/ai-hub/connections/connection-types/s3?project=project-1');

    expect(screen.getByTestId('connection-type-details')).toBeTruthy();
  });

  it('should pass the query-selected project to ConnectionsTab', async () => {
    renderPage('/ai-hub/connections/connections?project=project-2');

    await waitFor(() => {
      expect(mockConnectionsTab).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'project-2', isActive: true }),
      );
    });
  });

  it('should prefer a valid URL project over the active UPS project for both tabs', async () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: projects[0],
      projects,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.Listed,
    } as ReturnType<typeof useWorkingProject>);

    renderPage('/ai-hub/connections/connection-types?project=project-2');

    await waitFor(() => {
      expect(mockConnectionTypesTab).toHaveBeenCalledWith({ namespace: 'project-2' });
      expect(mockConnectionsTab).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'project-2', isActive: false }),
      );
    });

    expect(mockConnectionTypesTab).not.toHaveBeenCalledWith({ namespace: 'project-1' });
    expect(mockConnectionsTab).not.toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'project-1' }),
    );
  });

  it('should pass the preferred project to ConnectionsTab when no project is queried', async () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: projects,
      preferredNamespace: projects[1],
      updatePreferredNamespace,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connections');

    await waitFor(() => {
      expect(mockConnectionsTab).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'project-2', isActive: true }),
      );
    });
  });

  it('should pass the first project to ConnectionsTab when no project is queried or preferred', async () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: projects,
      preferredNamespace: undefined,
      updatePreferredNamespace,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connections');

    await waitFor(() => {
      expect(mockConnectionsTab).toHaveBeenCalledWith(
        expect.objectContaining({ namespace: 'project-1', isActive: true }),
      );
    });
  });

  it('should update the project query parameter when a project is selected', async () => {
    const user = userEvent.setup();
    renderPage('/ai-hub/connections/connection-types?project=project-1');

    await user.click(screen.getByTestId('select-project-2'));

    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/connections/connection-types?project=project-2',
    );
    expect(updatePreferredNamespace).toHaveBeenCalledWith(projects[1]);
  });

  it('should fall back when the preferred project is no longer available', async () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: projects,
      preferredNamespace: { name: 'deleted-project', displayName: 'Deleted project' },
      updatePreferredNamespace,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connection-types');

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/connections/connection-types?project=project-1',
      );
    });
    expect(updatePreferredNamespace).toHaveBeenCalledWith(projects[0]);
  });

  it('should show the loading state while projects are loading', () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [],
      preferredNamespace: undefined,
      updatePreferredNamespace,
      namespacesLoaded: false,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connection-types');

    expect(screen.getByTestId('page-state').textContent).toBe('loading');
  });

  it('should show the error state when projects fail to load', () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [],
      preferredNamespace: undefined,
      updatePreferredNamespace,
      namespacesLoaded: false,
      namespacesLoadError: new Error('Unauthorized'),
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connection-types');

    expect(screen.getByTestId('page-state').textContent).toBe('error:Unauthorized');
  });

  it('should show the empty state when no projects are available', () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [],
      preferredNamespace: undefined,
      updatePreferredNamespace,
      namespacesLoaded: true,
      namespacesLoadError: undefined,
      initializationError: undefined,
      clearStoredNamespace: jest.fn(),
    });

    renderPage('/ai-hub/connections/connection-types');

    expect(screen.getByTestId('page-state').textContent).toBe('empty:No projects available');
  });
});
