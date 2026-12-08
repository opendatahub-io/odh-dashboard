import * as React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import DataConnectHubCoreLoader from '~/app/pages/DataConnectHubCoreLoader';

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseWorkingProjectRouteSync = jest.mocked(useWorkingProjectRouteSync);

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    Loading: 'loading',
    ProjectSourceError: 'project-source-error',
    NoProjectSelected: 'no-project-selected',
    RouteInvalid: 'route-invalid',
  },
  requiresWorkingProjectSelection: jest.fn((status: string) =>
    ['loading', 'project-source-error', 'no-project-selected'].includes(status),
  ),
  useWorkingProject: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  ...jest.requireActual<typeof import('@odh-dashboard/plugin-core/routing')>(
    '@odh-dashboard/plugin-core/routing',
  ),
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('~/app/components/ApplicationsPage', () => ({
  __esModule: true,
  default: (props: {
    loaded: boolean;
    empty: boolean;
    emptyMessage?: string;
    loadError?: Error;
    emptyStatePage?: React.ReactNode;
  }) => (
    <div data-testid="applications-page">
      {JSON.stringify({
        loaded: props.loaded,
        empty: props.empty,
        emptyMessage: props.emptyMessage,
        loadError: props.loadError?.message,
      })}
      {props.emptyStatePage}
    </div>
  ),
}));

jest.mock('~/app/pages/InvalidDataConnectHubProject', () => ({
  __esModule: true,
  default: () => <div data-testid="invalid-project" />,
}));

const projects = [{ name: 'project-1' }, { name: 'project-2' }];

const renderLoader = (
  initialEntry: string,
  route: string,
  child: React.ReactNode = <div data-testid="scoped-content" />,
) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route path={route} element={<DataConnectHubCoreLoader />}>
          <Route index element={child} />
        </Route>
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search + location.hash}</div>;
};

const getProjectLocation = (projectName: string) => {
  const options = mockUseWorkingProjectRouteSync.mock.calls.at(-1)?.[0];
  expect(options).toBeDefined();
  expect(options?.getProjectLocation).toBeDefined();
  const location = options?.getProjectLocation?.(projectName);
  expect(location).not.toBeNull();
  return location;
};

describe('DataConnectHubCoreLoader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: projects[0],
      projects,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: 'listed',
    });
  });

  it('should return from a connection detail route to the connections listing', () => {
    renderLoader(
      '/ai-hub/connections/connections/connection-1?project=project-1&tab=details#overview',
      '/ai-hub/connections/connections/:connectionId',
    );

    expect(getProjectLocation('project-2')).toEqual({
      pathname: '/ai-hub/connections/connections',
      search: '?project=project-2&tab=details',
    });
  });

  it('should return from a connection type detail route to the connection types listing', () => {
    renderLoader(
      '/ai-hub/connections/connection-types/type-1?project=project-1',
      '/ai-hub/connections/connection-types/:connectionTypeId',
    );

    expect(getProjectLocation('project-2')).toEqual({
      pathname: '/ai-hub/connections/connection-types',
      search: '?project=project-2',
    });
  });

  it('should preserve the connections listing route, query state, and hash', () => {
    renderLoader(
      '/ai-hub/connections/connections?project=project-1&tab=all#table',
      '/ai-hub/connections/connections',
    );

    expect(getProjectLocation('project-2')).toEqual({
      pathname: '/ai-hub/connections/connections',
      search: '?project=project-2&tab=all',
      hash: '#table',
    });
  });

  it('should preserve the connection types listing route when changing projects', () => {
    renderLoader(
      '/ai-hub/connections/connection-types?project=project-1&filter=s3#types',
      '/ai-hub/connections/connection-types',
    );

    expect(getProjectLocation('project-2')).toEqual({
      pathname: '/ai-hub/connections/connection-types',
      search: '?project=project-2&filter=s3',
      hash: '#types',
    });
  });

  it('should preserve unrelated query state when adding the active project to a route without one', () => {
    renderLoader(
      '/ai-hub/connections/connections?filter=available',
      '/ai-hub/connections/connections',
    );

    expect(getProjectLocation('project-1')).toEqual({
      pathname: '/ai-hub/connections/connections',
      search: '?filter=available&project=project-1',
      hash: '',
    });
  });

  it('should preserve the hash when adding the active project to a route without one', async () => {
    renderLoader(
      '/ai-hub/connections/connection-types?filter=s3#types',
      '/ai-hub/connections/connection-types',
    );

    await waitFor(() => {
      expect(screen.getByTestId('location').textContent).toBe(
        '/ai-hub/connections/connection-types?filter=s3&project=project-1#types',
      );
    });
  });

  it('should not mount project-scoped content for an invalid project route', () => {
    const scopedContent = jest.fn(() => <div data-testid="scoped-content" />);
    const ScopedContent: React.FC = () => scopedContent();
    mockUseWorkingProject.mockReturnValue({
      activeProject: projects[0],
      projects,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.RouteInvalid,
    });

    renderLoader(
      '/ai-hub/connections/connections?project=missing-project',
      '/ai-hub/connections/connections',
      <ScopedContent />,
    );

    expect(screen.getByTestId('invalid-project')).toBeTruthy();
    expect(screen.queryByTestId('scoped-content')).toBeNull();
    expect(scopedContent).not.toHaveBeenCalled();
  });

  it.each([
    [WorkingProjectStatusValue.Loading, { loaded: false, empty: false }],
    [
      WorkingProjectStatusValue.ProjectSourceError,
      { loaded: true, empty: false, loadError: 'Unable to load projects' },
    ],
    [
      WorkingProjectStatusValue.NoProjectSelected,
      { loaded: true, empty: true, emptyMessage: 'Select a project to continue' },
    ],
  ] as const)('should render the correct state for %s', (status, expected) => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status,
    });

    renderLoader('/ai-hub/connections/connections', '/ai-hub/connections/connections');

    expect(JSON.parse(screen.getByTestId('applications-page').textContent ?? '')).toEqual(expected);
  });
});
