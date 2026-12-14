import * as React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { getStoredPreferredProject } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
  type WorkingProjectContextType,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ModelTrainingCoreLoader from '../ModelTrainingCoreLoader';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/getStoredPreferredProject', () => ({
  getStoredPreferredProject: jest.fn(),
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

const useIsAreaAvailableMock = jest.mocked(useIsAreaAvailable);
const useWorkingProjectMock = jest.mocked(useWorkingProject);
const getStoredPreferredProjectMock = jest.mocked(getStoredPreferredProject);

const projectA = mockProjectK8sResource({ k8sName: 'project-a' });
const projectB = mockProjectK8sResource({ k8sName: 'project-b' });

const getRedirectPath = (namespace: string) => `/develop-train/training-jobs/${namespace}`;

const LocationDisplay: React.FC = () => {
  const location = useLocation();
  return <div data-testid="location">{`${location.pathname}${location.search}`}</div>;
};

const projectsContextValue: ProjectsContextType = {
  projects: [projectA, projectB],
  modelServingProjects: [],
  nonActiveProjects: [],
  preferredProject: projectB,
  updatePreferredProject: jest.fn(),
  loaded: true,
  loadError: undefined,
  listingUnavailable: false,
  waitForProject: () => Promise.resolve(),
};

const setUnifiedSelector = (enabled: boolean) => {
  useIsAreaAvailableMock.mockReturnValue({
    status: enabled,
    devFlags: {},
    featureFlags: {},
    reliantAreas: {},
    requiredComponents: {},
    requiredCapabilities: {},
  });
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

const renderAt = (url: string, projectsContext: ProjectsContextType = projectsContextValue) =>
  render(
    <ProjectsContext.Provider value={projectsContext}>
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
      </MemoryRouter>
    </ProjectsContext.Provider>,
  );

describe('ModelTrainingCoreLoader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    getStoredPreferredProjectMock.mockReturnValue(undefined);
  });

  describe('with the unified project selector enabled', () => {
    beforeEach(() => {
      setUnifiedSelector(true);
    });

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

  describe('with the unified project selector disabled', () => {
    beforeEach(() => {
      setUnifiedSelector(false);
      setWorkingProject(null);
    });

    it('should redirect the base route to the preferred project', () => {
      renderAt('/develop-train/training-jobs');

      expect(screen.getByTestId('location')).toHaveTextContent(
        '/develop-train/training-jobs/project-b',
      );
    });

    it('should keep the all projects view when no project is preferred', () => {
      renderAt('/develop-train/training-jobs', { ...projectsContextValue, preferredProject: null });

      expect(screen.getByTestId('location')).toHaveTextContent('/develop-train/training-jobs');
      expect(screen.getByTestId('model-training-context')).toHaveAttribute('data-namespace', '');
      expect(screen.getByTestId('jobs-page')).toBeInTheDocument();
    });
  });
});
