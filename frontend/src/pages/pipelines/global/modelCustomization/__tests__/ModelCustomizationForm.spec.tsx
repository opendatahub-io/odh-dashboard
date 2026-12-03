/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes, useLocation, useParams } from 'react-router-dom';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import RhoaiWorkingProjectAdapter from '#~/concepts/projects/RhoaiWorkingProjectAdapter';
import useSyncPreferredProject from '#~/concepts/projects/useSyncPreferredProject';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { useIlabPipeline } from '#~/concepts/pipelines/content/modelCustomizationForm/useIlabPipeline';
import { useDefaultStorageClass } from '#~/pages/projects/screens/spawner/storage/useDefaultStorageClass';
import ModelCustomizationForm from '#~/pages/pipelines/global/modelCustomization/ModelCustomizationForm';
import {
  getModelCustomizationPath,
  modelCustomizationFineTunePath,
} from '#~/routes/pipelines/modelCustomization';
import { buildMockPipeline, buildMockPipelineVersion } from '#~/__mocks__';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/content/modelCustomizationForm/useIlabPipeline', () => ({
  useIlabPipeline: jest.fn(),
}));

jest.mock('#~/pages/projects/screens/spawner/storage/useDefaultStorageClass', () => ({
  useDefaultStorageClass: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/EnsureAPIAvailability', () => ({
  __esModule: true,
  default: ({ children }: { children: React.ReactNode }) => children,
}));

// The guard and its navigation are what this spec covers; the sections below it are not. The probe
// stands in for an edited base model field so the spec can tell a remount from a stale value.
jest.mock('#~/pages/pipelines/global/modelCustomization/FineTunePage', () => ({
  __esModule: true,
  default: ({
    data,
    setData,
  }: {
    data: { baseModel: { sdgBaseModel: string } };
    setData: (key: 'baseModel', value: { sdgBaseModel: string }) => void;
  }) => (
    <input
      data-testid="base-model-input"
      value={data.baseModel.sdgBaseModel}
      onChange={(event) => setData('baseModel', { sdgBaseModel: event.target.value })}
    />
  ),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);
const mockUseIlabPipeline = jest.mocked(useIlabPipeline);
const mockUseDefaultStorageClass = jest.mocked(useDefaultStorageClass);

const projectA = mockProjectK8sResource({ k8sName: 'project-a', displayName: 'Project A' });
const projectB = mockProjectK8sResource({ k8sName: 'project-b', displayName: 'Project B' });
const sourceProjects: ProjectKind[] = [projectA, projectB];

let workingProject: ReturnType<typeof useWorkingProject>;

const WorkingProjectProbe: React.FC = () => {
  workingProject = useWorkingProject();
  return <span data-testid="active-project">{workingProject.activeProject?.name ?? 'none'}</span>;
};

const LocationProbe: React.FC = () => {
  const location = useLocation();
  return <span data-testid="current-path">{location.pathname}</span>;
};

/**
 * Stands in for `GlobalPipelineCoreLoader` on a strict route: it reads the namespace from the URL
 * and lets the preferred project follow it, which is how the working project becomes B.
 */
const LoaderSurface: React.FC = () => {
  const { namespace } = useParams<{ namespace: string }>();
  const project = sourceProjects.find(({ metadata }) => metadata.name === namespace) ?? null;
  useSyncPreferredProject(project, false);

  // The key mirrors `PipelineContextProvider key={namespace}` in GlobalPipelineCoreLoader: a
  // namespace change remounts the subtree, which is what resets the form's local state.
  return <ModelCustomizationForm key={namespace} />;
};

const Harness: React.FC<{ initialEntry: string }> = ({ initialEntry }) => {
  const [preferred, setPreferred] = React.useState<ProjectKind | null>(projectA);
  const updatePreferredProject = React.useCallback((next: ProjectKind | null) => {
    setPreferred(next);
  }, []);
  const projectsContext: ProjectsContextType = React.useMemo(
    () => ({
      projects: sourceProjects,
      modelServingProjects: sourceProjects,
      nonActiveProjects: [],
      preferredProject: preferred,
      updatePreferredProject,
      loaded: true,
      loadError: undefined as unknown as Error,
      waitForProject: () => Promise.resolve(),
    }),
    [preferred, updatePreferredProject],
  );

  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProjectsContext.Provider value={projectsContext}>
        <RhoaiWorkingProjectAdapter>
          <LocationProbe />
          <WorkingProjectProbe />
          <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
          <Routes>
            <Route
              path={`${modelCustomizationFineTunePath}/:namespace`}
              element={<LoaderSurface />}
            />
          </Routes>
        </RhoaiWorkingProjectAdapter>
      </ProjectsContext.Provider>
    </MemoryRouter>
  );
};

const requestProjectB = async (): Promise<void> => {
  fireEvent.click(screen.getByTestId('working-project-selector'));
  const option = await screen.findByTestId(`working-project-option-${projectB.metadata.name}`);
  fireEvent.click(option);
  const submit = await screen.findByTestId('modal-submit-button');
  await waitFor(() => expect(submit).toBeEnabled());
  await act(async () => {
    fireEvent.click(submit);
  });
};

describe('ModelCustomizationForm project change guard', () => {
  beforeEach(() => {
    localStorage.clear();
    mockUseIsAreaAvailable.mockImplementation(
      (area) =>
        ({
          status: area === SupportedArea.UNIFIED_PROJECT_SELECTOR,
        } as ReturnType<typeof useIsAreaAvailable>),
    );
    mockUsePipelinesAPI.mockReturnValue({
      api: {},
      namespace: projectA.metadata.name,
      apiAvailable: true,
      pipelinesServer: { installed: true, compatible: true, initializing: false },
    } as unknown as ReturnType<typeof usePipelinesAPI>);
    mockUseIlabPipeline.mockReturnValue({
      ilabPipeline: buildMockPipeline({ display_name: 'ilab' }),
      ilabPipelineVersion: buildMockPipelineVersion({ display_name: 'ilab version' }),
      loaded: true,
      loadError: undefined,
      refresh: jest.fn(),
    });
    mockUseDefaultStorageClass.mockReturnValue([null, true, undefined, jest.fn()]);
  });

  it('should register the project change handler even when the form is clean', async () => {
    render(<Harness initialEntry={getModelCustomizationPath(projectA.metadata.name)} />);

    await waitFor(() => expect(screen.getByTestId('base-model-input')).toBeInTheDocument());
    expect(workingProject.hasProjectChangeHandler).toBe(true);
  });

  it('should navigate to the new project and let the working project follow it', async () => {
    render(<Harness initialEntry={getModelCustomizationPath(projectA.metadata.name)} />);

    await waitFor(() =>
      expect(screen.getByTestId('active-project')).toHaveTextContent('project-a'),
    );
    await requestProjectB();

    const modal = await screen.findByTestId('switch-project-modal');
    expect(modal).toHaveTextContent('This form will be reset for the new project.');

    fireEvent.click(await screen.findByTestId('confirm-project-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('current-path')).toHaveTextContent(
        getModelCustomizationPath(projectB.metadata.name),
      ),
    );
    // The loader syncs the preferred project from the route, so the masthead follows the page.
    await waitFor(() =>
      expect(screen.getByTestId('active-project')).toHaveTextContent(projectB.metadata.name),
    );
    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
  });

  it('should reset the edited form when the project switch is confirmed', async () => {
    render(<Harness initialEntry={getModelCustomizationPath(projectA.metadata.name)} />);

    const input = await screen.findByTestId('base-model-input');
    fireEvent.change(input, { target: { value: 'hf://org/edited-base-model' } });
    expect(input).toHaveValue('hf://org/edited-base-model');

    await requestProjectB();
    fireEvent.click(await screen.findByTestId('confirm-project-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('current-path')).toHaveTextContent(
        getModelCustomizationPath(projectB.metadata.name),
      ),
    );
    // The route change remounts the form, so the value edited for project A does not carry over.
    expect(screen.getByTestId('base-model-input')).toHaveValue('');
  });

  it('should stay on the project when the change is cancelled', async () => {
    render(<Harness initialEntry={getModelCustomizationPath(projectA.metadata.name)} />);

    await waitFor(() =>
      expect(screen.getByTestId('active-project')).toHaveTextContent('project-a'),
    );
    await requestProjectB();
    fireEvent.click(await screen.findByTestId('cancel-project-switch'));

    await waitFor(() =>
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('current-path')).toHaveTextContent(
      getModelCustomizationPath(projectA.metadata.name),
    );
    expect(screen.getByTestId('active-project')).toHaveTextContent(projectA.metadata.name);
  });
});
