import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import AutomlCoreLoader from '~/app/components/AutomlCoreLoader';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  WorkingProjectStatusValue: {
    ProviderAbsent: 'provider-absent',
    Loading: 'loading',
    Listed: 'listed',
    EmptyList: 'empty-list',
    ProjectSourceError: 'project-source-error',
    ListingUnavailable: 'listing-unavailable',
  },
}));

jest.mock('mod-arch-shared', () => ({
  ApplicationsPage: ({
    children,
    empty,
    emptyStatePage,
    loaded,
  }: {
    children?: React.ReactNode;
    empty?: boolean;
    emptyStatePage?: React.ReactNode;
    loaded?: boolean;
  }) => (
    <div data-testid="applications-page" data-loaded={loaded}>
      {empty ? emptyStatePage : children}
    </div>
  ),
}));

jest.mock('~/app/components/common/AutomlHeader/AutomlHeader', () => ({
  __esModule: true,
  default: () => <span>AutoML</span>,
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseWorkingProjectRouteSync = jest.mocked(useWorkingProjectRouteSync);

const LocationCapture: React.FC = () => {
  const location = useLocation();
  return <span data-testid="location">{location.pathname}</span>;
};

const renderRoute = (initialEntry: string) =>
  render(
    <MemoryRouter initialEntries={[initialEntry]}>
      <Routes>
        <Route element={<AutomlCoreLoader />}>
          <Route
            path="/develop-train/automl/experiments/:namespace?"
            element={<div>experiments content</div>}
          />
          <Route
            path="/develop-train/automl/results/:namespace/:runId"
            element={<div>results content</div>}
          />
        </Route>
      </Routes>
      <LocationCapture />
    </MemoryRouter>,
  );

describe('AutomlCoreLoader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      activeProject: { name: 'project-a' },
      projects: [{ name: 'project-a' }, { name: 'project-b' }],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.Listed,
    });
  });

  it('should render project-scoped content and configure path synchronization', () => {
    renderRoute('/develop-train/automl/experiments/project-a');

    expect(screen.getByText('experiments content')).toBeInTheDocument();
    expect(mockUseWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({
        routeProjectName: 'project-a',
        preserveRouteState: false,
        enabled: true,
      }),
    );
  });

  it('should redirect a bare experiments route to the active project', () => {
    renderRoute('/develop-train/automl/experiments');

    expect(screen.getByText('experiments content')).toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/develop-train/automl/experiments/project-a',
    );
  });

  it('should configure project changes to reset to the experiments route', () => {
    renderRoute('/develop-train/automl/results/project-a/run-123');

    const routeSyncOptions = mockUseWorkingProjectRouteSync.mock.calls[0][0];

    expect(routeSyncOptions).toMatchObject({
      activeProjectName: 'project-a',
      routeProjectName: 'project-a',
      preserveRouteState: false,
    });
    expect(routeSyncOptions.getProjectPath).toEqual(expect.any(Function));
    expect(routeSyncOptions.getProjectPath?.('project-b')).toBe(
      '/develop-train/automl/experiments/project-b',
    );
  });

  it('should show an invalid project state without rendering project content', () => {
    renderRoute('/develop-train/automl/experiments/unknown-project');

    expect(screen.queryByText('experiments content')).not.toBeInTheDocument();
    expect(screen.getByText('Project not found')).toBeInTheDocument();
  });

  it('should preserve legacy routing when UPS is disabled', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);

    renderRoute('/develop-train/automl/experiments/project-a');

    expect(screen.getByText('experiments content')).toBeInTheDocument();
    expect(mockUseWorkingProjectRouteSync).not.toHaveBeenCalled();
  });

  it('should show a project loading error when the project source is unavailable', () => {
    mockUseWorkingProject.mockReturnValue({
      activeProject: null,
      projects: [],
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(),
      status: WorkingProjectStatusValue.ProjectSourceError,
    });

    renderRoute('/develop-train/automl/experiments/project-a');

    expect(screen.getByTestId('applications-page')).toHaveAttribute('data-loaded', 'true');
    expect(screen.queryByText('experiments content')).not.toBeInTheDocument();
  });
});
