import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
  type WorkingProjectContextType,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ModelTrainingCoreLoader from '../ModelTrainingCoreLoader';

jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

jest.mock('../ModelTrainingContext', () => ({
  ModelTrainingContextProvider: ({
    namespace,
    children,
  }: {
    namespace?: string;
    children: React.ReactNode;
  }) => (
    <div data-testid="model-training-context" data-namespace={namespace ?? ''}>
      {children}
    </div>
  ),
}));

jest.mock('../../components/ModelTrainingNoProjects', () => ({
  __esModule: true,
  default: () => <div data-testid="model-training-no-projects" />,
}));

jest.mock('../../components/ModelTrainingProjectSelector', () => ({
  __esModule: true,
  default: () => null,
}));

const useWorkingProjectMock = jest.mocked(useWorkingProject);

const getRedirectPath = (namespace: string) => `/develop-train/training-jobs/${namespace}`;

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
};

const setWorkingProject = (
  activeProjectName: string | null,
  status: WorkingProjectContextType['status'] = activeProjectName
    ? WorkingProjectStatusValue.Listed
    : WorkingProjectStatusValue.NoProjectSelected,
) => {
  const value: WorkingProjectContextType = {
    status,
    projects: [{ name: 'project-a' }, { name: 'project-b' }],
    activeProject: activeProjectName ? { name: activeProjectName } : null,
    selectProject: jest.fn(),
  };
  useWorkingProjectMock.mockReturnValue(value);
};

const renderAt = (url: string) =>
  render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route
          path="/develop-train/training-jobs/:namespace?"
          element={<ModelTrainingCoreLoader getInvalidRedirectPath={getRedirectPath} />}
        >
          <Route index element={<div data-testid="jobs-page" />} />
        </Route>
      </Routes>
      <LocationDisplay />
    </MemoryRouter>,
  );

describe('ModelTrainingCoreLoader', () => {
  it('should redirect the base route to the active project', () => {
    setWorkingProject('project-a');
    renderAt('/develop-train/training-jobs');

    expect(screen.getByTestId('location')).toHaveTextContent(
      '/develop-train/training-jobs/project-a',
    );
    expect(screen.getByTestId('model-training-context')).toHaveAttribute(
      'data-namespace',
      'project-a',
    );
  });

  it('should redirect a legacy allProjects URL to the active project', () => {
    setWorkingProject('project-a');
    renderAt('/develop-train/training-jobs?allProjects=true');

    expect(screen.getByTestId('location')).toHaveTextContent(
      /^\/develop-train\/training-jobs\/project-a$/,
    );
    expect(screen.getByTestId('model-training-context')).toHaveAttribute(
      'data-namespace',
      'project-a',
    );
  });

  it('should ask for a project instead of listing all projects when none is active', () => {
    setWorkingProject(null);
    renderAt('/develop-train/training-jobs?allProjects=true');

    expect(screen.getByText('Select a project to begin')).toBeInTheDocument();
    expect(screen.queryByTestId('model-training-context')).not.toBeInTheDocument();
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/develop-train/training-jobs?allProjects=true',
    );
  });

  it('should ask for a project instead of listing all projects when the route is invalid', () => {
    setWorkingProject(null, WorkingProjectStatusValue.RouteInvalid);
    renderAt('/develop-train/training-jobs');

    expect(screen.getByText('Select a project to begin')).toBeInTheDocument();
    expect(screen.queryByTestId('model-training-context')).not.toBeInTheDocument();
    expect(screen.queryByTestId('jobs-page')).not.toBeInTheDocument();
  });

  it('should render the project route that matches a working project', () => {
    setWorkingProject('project-a');
    renderAt('/develop-train/training-jobs/project-b');

    expect(screen.getByTestId('model-training-context')).toHaveAttribute(
      'data-namespace',
      'project-b',
    );
  });
});
