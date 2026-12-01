import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProjectsContext, type ProjectsContextType } from '@odh-dashboard/ui-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ModelDeploymentsProvider } from '../../../concepts/ModelDeploymentsContext';
import GlobalModelsPage from '../GlobalModelsPage';

jest.mock('@odh-dashboard/plugin-core', () => ({
  useExtensions: () => [],
  useResolvedExtensions: () => [[], true, []],
  LazyCodeRefComponent: () => null,
}));
jest.mock('@odh-dashboard/plugin-core/extension-points', () => ({
  isDetailTabExtension: () => false,
}));
jest.mock('../../../concepts/ModelDeploymentsContext', () => ({
  ModelDeploymentsProvider: jest.fn(() => null),
}));

const project = mockProjectK8sResource({ k8sName: 'test-project' });

const projectsValue: ProjectsContextType = {
  projects: [project],
  modelServingProjects: [project],
  nonActiveProjects: [],
  preferredProject: project,
  updatePreferredProject: jest.fn(),
  waitForProject: jest.fn(),
  loaded: true,
  loadError: undefined,
  listingUnavailable: false,
};

const renderAtPath = (path: string, context = projectsValue) =>
  render(
    <ProjectsContext.Provider value={context}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/models/:namespace" element={<GlobalModelsPage />} />
          <Route path="/models" element={<GlobalModelsPage />} />
        </Routes>
      </MemoryRouter>
    </ProjectsContext.Provider>,
  );

describe('GlobalModelsPage', () => {
  it('should render the invalid-project state for a namespace matching no project', () => {
    renderAtPath('/models/unknown-project');

    expect(screen.getByText('Project unknown-project was not found.')).toBeInTheDocument();
  });

  it('should use the route project for deployments and update the preferred project', () => {
    const routeProject = mockProjectK8sResource({ k8sName: 'route-project' });
    const updatePreferredProject = jest.fn();
    renderAtPath('/models/route-project', {
      ...projectsValue,
      projects: [project, routeProject],
      updatePreferredProject,
    });

    expect(jest.mocked(ModelDeploymentsProvider).mock.lastCall?.[0].projects).toEqual([
      routeProject,
    ]);
    expect(updatePreferredProject).toHaveBeenCalledWith(routeProject);
  });

  it('should render the deployments view without a namespace', () => {
    renderAtPath('/models');

    expect(screen.queryByText(/was not found/)).not.toBeInTheDocument();
  });
});
