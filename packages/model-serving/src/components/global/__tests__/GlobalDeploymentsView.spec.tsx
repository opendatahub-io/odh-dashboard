import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import GlobalDeploymentsView from '../GlobalDeploymentsView';
import { ModelDeploymentsContext } from '../../../concepts/ModelDeploymentsContext';

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  ApplicationsPage: ({
    empty,
    emptyStatePage,
    children,
  }: {
    empty: boolean;
    emptyStatePage: React.ReactNode;
    children: React.ReactNode;
  }) => <>{empty ? emptyStatePage : children}</>,
}));
jest.mock('../GlobalNoModelsView', () => ({
  __esModule: true,
  GlobalNoModelsView: ({ project }: { project?: ProjectKind }) => (
    <div data-testid="no-models-view">{project?.metadata.name ?? 'no project'}</div>
  ),
}));
jest.mock('../NoProjectsPage', () => ({
  __esModule: true,
  default: () => <div data-testid="no-projects-page" />,
}));
jest.mock('../ModelServingProjectSelection', () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock('../GlobalDeploymentsTable', () => ({
  __esModule: true,
  default: () => <div data-testid="deployments-table" />,
}));
jest.mock('../../deployments/DeploymentsBannerSlot', () => ({
  __esModule: true,
  default: () => null,
}));
let mockHasDeployMethods = true;
jest.mock('../../../concepts/useModelServingDeployMethods', () => ({
  useModelServingDeployMethods: () => ({ hasDeployMethods: mockHasDeployMethods }),
}));
jest.mock('../../projectDetails/EmptyModelServingPlatform', () => ({
  __esModule: true,
  default: () => <div data-testid="empty-model-serving-platform" />,
}));

const deployOnly = mockProjectK8sResource({ k8sName: 'deploy-only' });

const renderView = (
  context: Partial<ProjectsContextType>,
  viewedProjects: ProjectKind[],
  path = '/deployments',
) =>
  render(
    <ProjectsContext.Provider
      value={{
        projects: [],
        modelServingProjects: [],
        nonActiveProjects: [],
        preferredProject: null,
        updatePreferredProject: jest.fn(),
        waitForProject: jest.fn(),
        loaded: true,
        loadError: undefined,
        ...context,
      }}
    >
      <ModelDeploymentsContext.Provider
        value={{ deployments: [], loaded: true, projects: viewedProjects }}
      >
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route
              path="/deployments/:namespace?"
              element={<GlobalDeploymentsView projects={viewedProjects} projectsLoaded />}
            />
          </Routes>
        </MemoryRouter>
      </ModelDeploymentsContext.Provider>
    </ProjectsContext.Provider>,
  );

describe('GlobalDeploymentsView', () => {
  beforeEach(() => {
    mockHasDeployMethods = true;
  });

  it('should show the platform empty state when a deploy-only caller has no deploy method', () => {
    mockHasDeployMethods = false;
    renderView({ projects: [deployOnly], deploymentTargetProjects: [deployOnly] }, []);
    expect(screen.getByTestId('empty-model-serving-platform')).toBeInTheDocument();
    expect(screen.queryByTestId('no-models-view')).not.toBeInTheDocument();
  });

  it('should offer deploying to the working project when its deployments cannot be viewed', () => {
    renderView(
      {
        projects: [deployOnly],
        preferredProject: deployOnly,
        deploymentTargetProjects: [deployOnly],
      },
      [],
    );
    expect(screen.getByTestId('no-models-view')).toHaveTextContent('deploy-only');
    expect(screen.queryByTestId('no-projects-page')).not.toBeInTheDocument();
  });

  it('should offer deploying to the project in the route when its deployments cannot be viewed', () => {
    renderView({ projects: [deployOnly] }, [], '/deployments/deploy-only');
    expect(screen.getByTestId('no-models-view')).toHaveTextContent('deploy-only');
  });

  it('should offer deploying to the project in the route over the working project', () => {
    const working = mockProjectK8sResource({ k8sName: 'working' });
    renderView(
      { projects: [working, deployOnly], preferredProject: working },
      [],
      '/deployments/deploy-only',
    );
    expect(screen.getByTestId('no-models-view')).toHaveTextContent('deploy-only');
  });

  it('should offer deploying with no project selected when only deployment targets exist', () => {
    renderView({ projects: [deployOnly], deploymentTargetProjects: [deployOnly] }, []);
    expect(screen.getByTestId('no-models-view')).toHaveTextContent('no project');
  });

  it('should offer deploying to every project when the host omits the deployment targets', () => {
    renderView({ projects: [deployOnly] }, []);
    expect(screen.getByTestId('no-models-view')).toHaveTextContent('no project');
    expect(screen.queryByTestId('no-projects-page')).not.toBeInTheDocument();
  });

  it('should show the no-projects page when the host reports no deployment targets', () => {
    renderView({ projects: [deployOnly], deploymentTargetProjects: [] }, []);
    expect(screen.getByTestId('no-projects-page')).toBeInTheDocument();
  });

  it('should show the no-projects page when the caller has no project', () => {
    renderView({}, []);
    expect(screen.getByTestId('no-projects-page')).toBeInTheDocument();
  });
});
