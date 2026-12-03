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
import GlobalModelsPage from '../GlobalModelsPage';

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useExtensions: () => [],
}));
jest.mock('../../../concepts/ModelDeploymentsContext', () => ({
  ModelDeploymentsProvider: ({
    projects,
    children,
  }: {
    projects: ProjectKind[];
    children: React.ReactNode;
  }) => (
    <>
      <div data-testid="watched-projects">
        {projects.map((project) => project.metadata.name).join(',')}
      </div>
      {children}
    </>
  ),
}));
jest.mock('../GlobalDeploymentsView', () => ({
  __esModule: true,
  default: () => null,
}));

const viewable = mockProjectK8sResource({ k8sName: 'viewable' });
const deployOnly = mockProjectK8sResource({ k8sName: 'deploy-only' });

const renderPage = (context: Partial<ProjectsContextType>, path = '/deployments') =>
  render(
    <ProjectsContext.Provider
      value={{
        projects: [viewable, deployOnly],
        modelServingProjects: [viewable],
        nonActiveProjects: [],
        preferredProject: null,
        updatePreferredProject: jest.fn(),
        waitForProject: jest.fn(),
        loaded: true,
        loadError: undefined,
        getProjectDeploymentActions: (name) => ({ canView: name === 'viewable' }),
        ...context,
      }}
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/deployments/:namespace?" element={<GlobalModelsPage />} />
        </Routes>
      </MemoryRouter>
    </ProjectsContext.Provider>,
  );

describe('GlobalModelsPage', () => {
  it('should watch only the projects whose deployments the caller may view', () => {
    renderPage({});
    expect(screen.getByTestId('watched-projects')).toHaveTextContent(/^viewable$/);
  });

  it('should not watch a selected project whose deployments the caller cannot view', () => {
    renderPage({ preferredProject: deployOnly }, '/deployments/deploy-only');
    expect(screen.getByTestId('watched-projects')).toBeEmptyDOMElement();
  });

  it('should watch every project on a host that does not report actions', () => {
    renderPage({ getProjectDeploymentActions: undefined });
    expect(screen.getByTestId('watched-projects')).toHaveTextContent('viewable,deploy-only');
  });
});
