import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import AppRoutes from '~/app/AppRoutes';
import MainPage from '~/app/pages/MainPage';

jest.mock('mod-arch-core', () => ({
  asEnumMember: (value: string | undefined) => value,
  DeploymentMode: { Federated: 'federated' },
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

jest.mock('@odh-dashboard/ui-core', () => ({
  ProjectObjectType: { connections: 'connections' },
  TitleWithIcon: ({ title }: { title: React.ReactNode }) => <>{title}</>,
}));

jest.mock('~/app/components/ApplicationsPage', () => {
  const ApplicationsPage = ({
    title,
    children,
    empty,
    emptyMessage,
    loaded,
  }: {
    title: React.ReactNode;
    children: React.ReactNode;
    empty?: boolean;
    emptyMessage?: string;
    loaded: boolean;
  }) => (
    <div>
      <div data-testid="page-title">{title}</div>
      <div data-testid="page-state">
        {!loaded ? 'loading' : empty ? `empty:${emptyMessage}` : 'content'}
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

const mockUseWorkingProject = jest.mocked(useWorkingProject);
const projects = [
  { name: 'project-1', displayName: 'Project 1' },
  { name: 'project-2', displayName: 'Project 2' },
];

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname + location.search}</span>;
};

const renderPage = (initialEntry: string, activeTabKey: 'connection-types' | 'connections') =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/ai-hub/connections/*" element={<MainPage activeTabKey={activeTabKey} />} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

const renderApp = (initialEntry: string) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path="/ai-hub/connections/*" element={<AppRoutes />} />
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

describe('MainPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseWorkingProject.mockReturnValue({
      activeProject: projects[0],
      projects,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.Listed,
    } as ReturnType<typeof useWorkingProject>);
  });

  it('should prefer the queried project over the active project for both tabs', () => {
    renderPage('/ai-hub/connections/connection-types?project=project-2', 'connection-types');

    expect(mockConnectionTypesTab).toHaveBeenCalledWith({ namespace: 'project-2' });
    expect(mockConnectionsTab).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'project-2', isActive: false }),
    );
    expect(mockConnectionTypesTab).not.toHaveBeenCalledWith({ namespace: 'project-1' });
  });

  it('should fall back to the active project when the route has no project', () => {
    renderPage('/ai-hub/connections/connections', 'connections');

    expect(mockConnectionsTab).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'project-1', isActive: true }),
    );
  });

  it('should ignore a queried project the host did not provide', () => {
    renderPage('/ai-hub/connections/connections?project=unknown', 'connections');

    expect(mockConnectionsTab).toHaveBeenCalledWith(
      expect.objectContaining({ namespace: 'project-1' }),
    );
  });

  it('should switch tabs while preserving the selected project', async () => {
    const user = userEvent.setup();
    renderPage('/ai-hub/connections/connection-types?project=project-1', 'connection-types');

    await user.click(screen.getByRole('tab', { name: /Connections/ }));

    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/connections/connections?project=project-1',
    );
  });

  it('should redirect the base route to the connection types tab', async () => {
    renderApp('/ai-hub/connections');

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/connections/connection-types?project=project-1',
      );
    });
  });

  it('should render connection type details from the detail route', async () => {
    renderApp('/ai-hub/connections/connection-types/s3?project=project-1');

    await waitFor(() => {
      expect(screen.getByTestId('connection-type-details')).toBeTruthy();
    });
  });

  it('should show the loading state while the project source is loading', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.Loading,
    } as ReturnType<typeof useWorkingProject>);

    renderPage('/ai-hub/connections/connection-types', 'connection-types');

    expect(screen.getByTestId('page-state').textContent).toBe('loading');
  });

  it('should show the empty state when no projects are available', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.EmptyList,
    } as ReturnType<typeof useWorkingProject>);

    renderPage('/ai-hub/connections/connection-types', 'connection-types');

    expect(screen.getByTestId('page-state').textContent).toBe('empty:No projects available');
  });
});
