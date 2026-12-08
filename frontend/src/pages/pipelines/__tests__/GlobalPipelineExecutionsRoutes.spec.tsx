import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import GlobalPipelineExecutionsRoutes from '#~/pages/pipelines/GlobalPipelineExecutionsRoutes';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

const LocationProbe: React.FC = () => {
  const { pathname, search } = useLocation();
  return <div data-testid="destination">{pathname + search}</div>;
};

const renderRedirect = (path: string, unified = false) => {
  jest
    .mocked(useIsAreaAvailable)
    .mockReturnValue({ status: unified } as ReturnType<typeof useIsAreaAvailable>);
  jest.mocked(useWorkingProject).mockReturnValue({
    status: WorkingProjectStatusValue.Listed,
    activeProject: null,
    selectProject: jest.fn(),
    projects: [{ name: 'test-project' }],
  } as ReturnType<typeof useWorkingProject>);

  return render(
    <ProjectsContext.Provider
      value={
        {
          loaded: true,
          projects: [mockProjectK8sResource({ k8sName: 'test-project' })],
        } as React.ContextType<typeof ProjectsContext>
      }
    >
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route
            path="/develop-train/pipelines/executions/*"
            element={<GlobalPipelineExecutionsRoutes />}
          />
          <Route path="/executions/*" element={<GlobalPipelineExecutionsRoutes />} />
          <Route path="/develop-train/pipelines/runs/*" element={<LocationProbe />} />
        </Routes>
      </MemoryRouter>
    </ProjectsContext.Provider>,
  );
};

describe('GlobalPipelineExecutionsRoutes', () => {
  beforeEach(() => jest.clearAllMocks());

  it.each([
    ['/develop-train/pipelines/executions', '/develop-train/pipelines/runs?executionRedirect=list'],
    ['/executions', '/develop-train/pipelines/runs?executionRedirect=list'],
    [
      '/develop-train/pipelines/executions/test-project',
      '/develop-train/pipelines/runs/test-project?executionRedirect=list',
    ],
    [
      '/executions/test-project',
      '/develop-train/pipelines/runs/test-project?executionRedirect=list',
    ],
    [
      '/develop-train/pipelines/executions/test-project/289',
      '/develop-train/pipelines/runs/test-project?executionRedirect=detail',
    ],
    [
      '/executions/test-project/289',
      '/develop-train/pipelines/runs/test-project?executionRedirect=detail',
    ],
    ['/executions/289', '/develop-train/pipelines/runs?executionRedirect=detail'],
    [
      '/develop-train/pipelines/executions/unknown/289',
      '/develop-train/pipelines/runs?executionRedirect=detail',
    ],
    ['/executions/unknown-project', '/develop-train/pipelines/runs?executionRedirect=list'],
    [
      '/develop-train/pipelines/executions/unknown-project',
      '/develop-train/pipelines/runs?executionRedirect=list',
    ],
  ])('should redirect %s to %s without treating an execution ID as a task', (from, to) => {
    renderRedirect(from);
    expect(screen.getByTestId('destination')).toHaveTextContent(to);
  });

  it('should recognize a working project when the unified selector is enabled', () => {
    renderRedirect('/executions/test-project/289', true);
    expect(screen.getByTestId('destination')).toHaveTextContent(
      '/develop-train/pipelines/runs/test-project?executionRedirect=detail',
    );
  });
});
