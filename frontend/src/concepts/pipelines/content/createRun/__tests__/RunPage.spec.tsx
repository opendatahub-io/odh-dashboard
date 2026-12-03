/* eslint-disable camelcase */
import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  type ProjectIdentity,
  useWorkingProject,
  WorkingProjectProvider,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import useIsMlflowPipelinesAvailable from '#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import RunPage from '#~/concepts/pipelines/content/createRun/RunPage';
import { CreateRunPageSections } from '#~/concepts/pipelines/content/createRun/const';
import { RunTypeOption } from '#~/concepts/pipelines/content/createRun/types';
import { createRecurringRunRoute, createRunRoute } from '#~/routes/pipelines/runs';
import {
  buildMockExperimentKF,
  buildMockPipeline,
  buildMockPipelineVersion,
  buildMockRunKF,
  mockArgoWorkflowPipelineVersion,
} from '#~/__mocks__';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

jest.mock('#~/concepts/mlflow/hooks/useIsMlflowPipelinesAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);
const mockUseIsMlflowPipelinesAvailable = jest.mocked(useIsMlflowPipelinesAvailable);

const projectA = mockProjectK8sResource({ k8sName: 'project-a', displayName: 'Project A' });
const projectB = mockProjectK8sResource({ k8sName: 'project-b', displayName: 'Project B' });
const workingProjects: ProjectIdentity[] = [
  { name: projectA.metadata.name, displayName: 'Project A' },
  { name: projectB.metadata.name, displayName: 'Project B' },
];

const pipeline = buildMockPipeline({ display_name: 'Test pipeline' });
const latestVersion = buildMockPipelineVersion({
  pipeline_id: pipeline.pipeline_id,
  display_name: 'Latest version',
});
const experiment = buildMockExperimentKF({ display_name: 'Default' });

const mockApi = {
  listPipelines: jest.fn().mockResolvedValue({ pipelines: [pipeline], total_size: 1 }),
  listExperiments: jest.fn().mockResolvedValue({ experiments: [experiment], total_size: 1 }),
  listPipelineVersions: jest
    .fn()
    .mockResolvedValue({ pipeline_versions: [latestVersion], total_size: 1 }),
  listPipelineActiveRuns: jest.fn().mockResolvedValue({ runs: [], total_size: 0 }),
  listPipelineRecurringRuns: jest.fn().mockResolvedValue({ recurring_runs: [], total_size: 0 }),
  getPipeline: jest.fn().mockResolvedValue(pipeline),
  getPipelineVersion: jest.fn().mockResolvedValue(latestVersion),
  getExperiment: jest.fn().mockResolvedValue(experiment),
};

let workingProject: ReturnType<typeof useWorkingProject>;

const WorkingProjectObserver: React.FC = () => {
  workingProject = useWorkingProject();
  return null;
};

type TestAppProps = {
  activeProject?: typeof projectA;
  entry?: string;
  locationState?: unknown;
  duplicateRun?: ReturnType<typeof buildMockRunKF> | null;
  onProjectChange?: (project: ProjectIdentity) => void;
};

/**
 * Mirrors the real page shell: the working project comes from the host, the pipelines context is
 * keyed by its namespace, and the run page remounts for a new namespace like the loader does.
 */
const TestApp: React.FC<TestAppProps> = ({
  activeProject = projectA,
  entry,
  locationState,
  duplicateRun = null,
  onProjectChange,
}) => {
  const [active, setActive] = React.useState(activeProject);

  const selectProject = React.useCallback(
    (project: ProjectIdentity) => {
      onProjectChange?.(project);
      setActive(project.name === projectB.metadata.name ? projectB : projectA);
    },
    [onProjectChange],
  );

  const namespace = active.metadata.name;
  const apiValue = React.useMemo(
    () => ({ namespace, project: active, api: mockApi, refreshAllAPI: jest.fn() }),
    [namespace, active],
  );
  mockUsePipelinesAPI.mockReturnValue(apiValue as unknown as ReturnType<typeof usePipelinesAPI>);

  return (
    <MemoryRouter
      initialEntries={[
        { pathname: entry ?? createRunRoute(namespace), state: locationState as never },
      ]}
    >
      <WorkingProjectProvider
        projects={workingProjects}
        activeProject={{ name: active.metadata.name, displayName: active.metadata.name }}
        onProjectChange={selectProject}
      >
        <WorkingProjectObserver />
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
        <Routes>
          <Route
            path={createRunRoute(namespace)}
            element={
              <RunPage
                key={`run-${namespace}`}
                pageProps={{ title: 'Create run', loaded: true, empty: false }}
                contextPath={`/pipelines/${namespace}/runs`}
                testId="create-run-page"
                runType={RunTypeOption.ONE_TRIGGER}
                duplicateRun={duplicateRun}
              />
            }
          />
          <Route
            path={createRecurringRunRoute(namespace)}
            element={
              <RunPage
                key={`schedule-${namespace}`}
                pageProps={{ title: 'Create schedule', loaded: true, empty: false }}
                contextPath={`/pipelines/${namespace}/schedules`}
                testId="create-schedule-page"
                runType={RunTypeOption.SCHEDULED}
              />
            }
          />
        </Routes>
      </WorkingProjectProvider>
    </MemoryRouter>
  );
};

const renderPage = (props: TestAppProps = {}) => render(<TestApp {...props} />);

/** Selects project B through the shared selector, which is what triggers the guard. */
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

const typeRunName = (value: string): void => {
  fireEvent.change(screen.getByTestId('run-name'), { target: { value } });
};

describe('RunPage project change guard', () => {
  beforeEach(() => {
    mockUseIsAreaAvailable.mockImplementation(
      (area) =>
        ({
          status: area === SupportedArea.UNIFIED_PROJECT_SELECTOR,
        } as ReturnType<typeof useIsAreaAvailable>),
    );
    mockUseIsMlflowPipelinesAvailable.mockReturnValue({
      available: false,
      loaded: true,
      error: false,
    });
  });

  it('should not dirty the form when the latest pipeline version fills itself in', async () => {
    renderPage({ locationState: { contextData: { pipeline } } });

    // The automatic write lands on the form (the version select shows it) without user input.
    await waitFor(() => expect(screen.getByTestId('run-name')).toHaveValue(''));
    await waitFor(() =>
      expect(mockApi.listPipelineVersions).toHaveBeenCalledWith(
        {},
        pipeline.pipeline_id,
        expect.objectContaining({ sortField: 'created_at' }),
      ),
    );
    await waitFor(() =>
      expect(screen.getByTestId('pipeline-version-selector-toggle')).toHaveTextContent(
        'Latest version',
      ),
    );
    expect(workingProject.hasProjectChangeHandler).toBe(false);

    await requestProjectB();

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
  });

  it('should not dirty the form when a duplicate run carries an Argo workflow version', async () => {
    const argoVersion = mockArgoWorkflowPipelineVersion({
      pipelineId: pipeline.pipeline_id,
      pipelineVersionId: 'argo-version',
    });
    mockApi.getPipelineVersion.mockResolvedValueOnce(argoVersion);

    renderPage({
      duplicateRun: buildMockRunKF({
        display_name: 'Argo run',
        pipeline_version_reference: {
          pipeline_id: pipeline.pipeline_id,
          pipeline_version_id: 'argo-version',
        },
        experiment_id: experiment.experiment_id,
      }),
    });

    await waitFor(() => expect(mockApi.getPipelineVersion).toHaveBeenCalled());
    expect(screen.getByTestId('run-name')).toHaveValue('Duplicate of Argo run');
    expect(workingProject.hasProjectChangeHandler).toBe(false);

    await requestProjectB();

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
  });

  it('should keep the duplicate run edits when the project change is cancelled', async () => {
    const onProjectChange = jest.fn();
    renderPage({
      onProjectChange,
      duplicateRun: buildMockRunKF({
        display_name: 'Copied run',
        description: 'Copied description',
        experiment_id: experiment.experiment_id,
      }),
    });

    await waitFor(() =>
      expect(screen.getByTestId('run-name')).toHaveValue('Duplicate of Copied run'),
    );
    // The duplicate starts clean, so only the edit below opens the guard.
    expect(workingProject.hasProjectChangeHandler).toBe(false);

    typeRunName('Duplicate edited');
    await waitFor(() => expect(workingProject.hasProjectChangeHandler).toBe(true));

    await requestProjectB();
    fireEvent.click(await screen.findByTestId('cancel-project-switch'));

    await waitFor(() =>
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('run-name')).toHaveValue('Duplicate edited');
    expect(screen.getByTestId('run-description')).toHaveValue('Copied description');
    expect(onProjectChange).not.toHaveBeenCalled();
    expect(workingProject.activeProject?.name).toBe(projectA.metadata.name);
  });

  it('should change projects without asking when the form is clean', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByTestId('run-name')).toHaveValue(''));

    // The project only changes from the masthead: the page shows it as text.
    const projectSection = document.getElementById(CreateRunPageSections.PROJECT);
    expect(projectSection).toHaveTextContent('Project A');
    expect(projectSection?.querySelectorAll('input, select, textarea, button')).toHaveLength(0);

    expect(workingProject.hasProjectChangeHandler).toBe(false);

    await requestProjectB();

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    expect(workingProject.activeProject?.name).toBe(projectB.metadata.name);
  });

  it('should not ask before switching projects when the unified project selector is off', async () => {
    mockUseIsAreaAvailable.mockImplementation(
      () => ({ status: false } as ReturnType<typeof useIsAreaAvailable>),
    );
    renderPage();

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    typeRunName('Typed without the feature');

    // Without the gate the guard never mounts, so the edit cannot hold the switch back.
    expect(workingProject.hasProjectChangeHandler).toBe(false);

    await requestProjectB();

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('confirm-project-switch')).not.toBeInTheDocument();
    expect(workingProject.activeProject?.name).toBe(projectB.metadata.name);
  });

  it('should ask before discarding a run name the user typed', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    typeRunName('My run');

    await waitFor(() => expect(workingProject.hasProjectChangeHandler).toBe(true));

    await requestProjectB();

    const modal = await screen.findByTestId('switch-project-modal');
    expect(modal).toHaveTextContent('Switch projects?');
    expect(modal).toHaveTextContent('Your unsaved changes to this run will be discarded.');
  });

  it('should ask after switching to a schedule when the name was carried over', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    typeRunName('Carried run');

    fireEvent.click(screen.getByTestId('run-type-section-alert-link'));

    const schedulePage = await screen.findByTestId('create-schedule-page');
    expect(schedulePage).toBeInTheDocument();
    expect(screen.getByTestId('run-name')).toHaveValue('Carried run');
    // Nothing was typed on this page: only the carried form data can mark it dirty.
    await waitFor(() => expect(workingProject.hasProjectChangeHandler).toBe(true));

    await requestProjectB();

    expect(await screen.findByTestId('switch-project-modal')).toBeInTheDocument();
  });

  it('should stay clean after switching to a schedule when nothing was typed', async () => {
    renderPage();

    await waitFor(() => expect(screen.getByTestId('run-name')).toHaveValue(''));

    fireEvent.click(screen.getByTestId('run-type-section-alert-link'));

    expect(await screen.findByTestId('create-schedule-page')).toBeInTheDocument();
    expect(workingProject.hasProjectChangeHandler).toBe(false);

    await requestProjectB();

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
  });

  it('should keep the edits and the project when the change is cancelled', async () => {
    const onProjectChange = jest.fn();
    renderPage({ onProjectChange });

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    typeRunName('Keep me');

    await requestProjectB();
    fireEvent.click(await screen.findByTestId('cancel-project-switch'));

    await waitFor(() =>
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('run-name')).toHaveValue('Keep me');
    expect(onProjectChange).not.toHaveBeenCalled();
    expect(workingProject.activeProject?.name).toBe(projectA.metadata.name);
  });

  it('should select the new project and drop the edits when the change is confirmed', async () => {
    const onProjectChange = jest.fn();
    renderPage({ onProjectChange });

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    typeRunName('Discard me');

    await requestProjectB();
    fireEvent.click(await screen.findByTestId('confirm-project-switch'));

    await waitFor(() => expect(workingProject.activeProject?.name).toBe(projectB.metadata.name));
    expect(onProjectChange).toHaveBeenCalledTimes(1);
    expect(onProjectChange).toHaveBeenCalledWith(
      expect.objectContaining({ name: projectB.metadata.name }),
    );
    expect(workingProject.pendingProjectChange).toBeUndefined();
    expect(workingProject.hasProjectChangeHandler).toBe(false);
    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    // The page is rebuilt for the new project, so the discarded name is gone with it.
    expect(screen.queryByDisplayValue('Discard me')).not.toBeInTheDocument();
    expect(screen.queryByTestId('create-run-page')).not.toBeInTheDocument();
  });

  it('should keep the carried values when the data belongs to the current project', async () => {
    renderPage({
      activeProject: projectB,
      entry: createRunRoute(projectB.metadata.name),
      locationState: {
        locationData: {
          project: projectB,
          nameDesc: { name: 'Carried run', description: 'Carried description' },
        },
      },
    });

    await waitFor(() => expect(screen.getByTestId('run-name')).toHaveValue('Carried run'));
    expect(screen.getByTestId('run-description')).toHaveValue('Carried description');
  });

  it('should drop carried values that belong to another project', async () => {
    renderPage({
      activeProject: projectB,
      entry: createRunRoute(projectB.metadata.name),
      locationState: {
        locationData: {
          project: projectA,
          nameDesc: { name: 'Stale run', description: 'Stale description' },
        },
      },
    });

    await waitFor(() => expect(screen.getByTestId('run-name')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('run-name')).toHaveValue(''));
    expect(screen.getByTestId('run-description')).toHaveValue('');
  });
});
