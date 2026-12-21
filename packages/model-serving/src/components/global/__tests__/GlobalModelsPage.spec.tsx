import React from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ModelDeploymentsProvider } from '../../../concepts/ModelDeploymentsContext';
import GlobalModelsPage from '../GlobalModelsPage';

jest.mock('@odh-dashboard/plugin-core', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core'),
  useExtensions: () => [],
}));
jest.mock('../../../concepts/ModelDeploymentsContext', () => ({
  ModelDeploymentsProvider: jest.fn(() => null),
}));
jest.mock('../GlobalDeploymentsView', () => () => null);

it('should select a reserved notification project ahead of the preferred project', () => {
  const target = mockProjectK8sResource({ k8sName: 'internal' });
  const preferredProject = mockProjectK8sResource({ k8sName: 'preferred' });
  render(
    <ProjectsContext.Provider
      value={
        {
          projects: [target, preferredProject],
          preferredProject,
          loaded: true,
        } as React.ContextType<typeof ProjectsContext>
      }
    >
      <MemoryRouter
        initialEntries={['/ai-hub/models/deployments/internal/internal?modelUID=model-uid']}
      >
        <Routes>
          <Route
            path="/ai-hub/models/deployments/internal/:namespace"
            element={<GlobalModelsPage />}
          />
        </Routes>
      </MemoryRouter>
    </ProjectsContext.Provider>,
  );
  expect(ModelDeploymentsProvider).toHaveBeenLastCalledWith(
    expect.objectContaining({ projects: [target], projectsLoaded: true }),
    expect.anything(),
  );
});
