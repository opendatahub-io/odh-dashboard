import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NoopAnalyticsTrackingProvider } from '@odh-dashboard/analytics/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useForm } from 'react-hook-form';
import {
  useWorkingProject,
  WorkingProjectContext,
  WorkingProjectProvider,
  type WorkingProjectProviderProps,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import AppRoutes from '~/app/AppRoutes';
import AutoragConfigureProjectChangeGuard from '~/app/components/AutoragConfigureProjectChangeGuard';

jest.unmock('mod-arch-shared');

jest.mock('~/app/pages/AutoragExperimentsPage', () => ({
  __esModule: true,
  default: () => <Page />,
}));
jest.mock('~/app/pages/AutoragConfigurePage', () => ({
  __esModule: true,
  default: () => <ConfigurePage />,
}));
jest.mock('~/app/pages/AutoragReconfigureLoader', () => ({
  __esModule: true,
  default: () => <ConfigurePage />,
}));
jest.mock('~/app/pages/AutoragResultsPage', () => ({ __esModule: true, default: () => <Page /> }));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));
jest.mock('~/app/components/common/AutoragHeader/AutoragHeader', () => ({
  __esModule: true,
  default: function MockHeader() {
    return <span>AutoRAG</span>;
  },
}));

const prefix = '/gen-ai-studio/autorag';
let location: ReturnType<typeof useLocation>;
let navigate: ReturnType<typeof useNavigate>;
const Observer = () => {
  location = useLocation();
  navigate = useNavigate();
  return null;
};
const Page = () => {
  const [selected, setSelected] = React.useState(false);
  return (
    <>
      <input aria-label="Draft name" />
      <button onClick={() => setSelected(true)}>{selected ? 'Selected' : 'Select run'}</button>
    </>
  );
};
const ConfigurePage = () => {
  const { register, formState } = useForm({ defaultValues: { name: '' } });
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  const [selected, setSelected] = React.useState(false);
  return (
    <>
      {enabled && formState.isDirty && <AutoragConfigureProjectChangeGuard />}
      <input aria-label="Draft name" {...register('name')} />
      <button onClick={() => setSelected(true)}>{selected ? 'Selected' : 'Select run'}</button>
    </>
  );
};
const tree = (path: string, selector = false) => (
  <MemoryRouter
    initialEntries={[
      {
        pathname: path.split('?')[0],
        search: path.includes('?') ? '?tab=runs' : '',
        hash: '#details',
        state: { run: 'old-run' },
      },
    ]}
  >
    <Observer />
    {selector && <WorkingProjectSelector emptyListContent="No projects" />}
    <Routes>
      <Route
        path={`${prefix}/*`}
        element={
          <NoopAnalyticsTrackingProvider>
            <AppRoutes />
          </NoopAnalyticsTrackingProvider>
        }
      />
      <Route path="/outside-autorag" element={<div>Outside AutoRAG</div>} />
      <Route path="/projects" element={<div>Projects page</div>} />
    </Routes>
  </MemoryRouter>
);

describe('AutoragProjectRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.Listed,
      projects: [{ name: 'project-a' }, { name: 'project-b' }],
      activeProject: { name: 'project-a' },
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(() => jest.fn()),
    });
  });

  it('should honor a valid deep link and select its project once', () => {
    const path = `${prefix}/results/project-b/run-b?tab=runs`;
    const view = render(tree(path));
    view.rerender(tree(path));
    expect(location.pathname).toBe(`${prefix}/results/project-b/run-b`);
    expect(location.search).toBe('?tab=runs');
    expect(location.hash).toBe('#details');
    expect(useWorkingProject().selectProject).toHaveBeenCalledTimes(1);
    expect(useWorkingProject().selectProject).toHaveBeenCalledWith({ name: 'project-b' });
  });

  it.each([
    'experiments/project-a',
    'configure/project-a',
    'reconfigure/project-a/run-a',
    'results/project-a/run-a',
  ])('should clear project-scoped location and page state when switching from %s', (route) => {
    const path = `${prefix}/${route}?tab=runs`;
    const view = render(tree(path));
    fireEvent.click(screen.getByRole('button', { name: 'Select run' }));
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), activeProject: { name: 'project-b' } });
    view.rerender(tree(path));
    expect(location.pathname).toBe(`${prefix}/experiments/project-b`);
    expect(location.search).toBe('');
    expect(location.hash).toBe('');
    expect(location.state).toBeNull();
    expect(screen.getByRole('button', { name: 'Select run' })).toBeInTheDocument();
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
  });

  it('should restore the active project on a bare experiments route', () => {
    render(tree(`${prefix}/experiments`));
    expect(location.pathname).toBe(`${prefix}/experiments/project-a`);
  });

  it.each([
    [WorkingProjectStatusValue.Loading, 'Loading'],
    [WorkingProjectStatusValue.ProjectSourceError, 'Error loading components'],
    [WorkingProjectStatusValue.NoProjectSelected, 'Select a project to begin'],
    [WorkingProjectStatusValue.ListingUnavailable, 'Error loading components'],
  ])('should not choose a fallback project when status is %s', (status, text) => {
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), status, activeProject: null, projects: [] });
    render(tree(`${prefix}/experiments`));
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(location.pathname).toBe(`${prefix}/experiments`);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('should reject a project not supplied by the host', () => {
    render(tree(`${prefix}/results/inaccessible/run-a`));
    expect(screen.getByRole('heading', { name: 'Project not found' })).toBeInTheDocument();
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
    expect(screen.getByText('Project inaccessible was not found.')).toBeInTheDocument();
    expect(screen.getByTestId('project-selector-toggle')).toBeInTheDocument();
  });

  it('should recover an invalid URL using the host working-project picker', async () => {
    const user = userEvent.setup();
    render(tree(`${prefix}/results/inaccessible/run-a`));

    await user.click(screen.getByTestId('project-selector-toggle'));
    const projectLink = screen.getByRole('menuitem', { name: 'project-b' });
    expect(projectLink).toHaveAttribute('href', `${prefix}/experiments/project-b`);
    await user.click(projectLink);

    expect(location.pathname).toBe(`${prefix}/experiments/project-b`);
    expect(useWorkingProject().selectProject).toHaveBeenCalledWith({ name: 'project-b' });
    expect(screen.getByRole('button', { name: 'Select run' })).toBeInTheDocument();
  });

  it('should show the shared no-projects state and navigate to Projects when the list is empty', async () => {
    const user = userEvent.setup();
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      status: WorkingProjectStatusValue.EmptyList,
      activeProject: null,
      projects: [],
    });
    render(tree(`${prefix}/experiments`));

    expect(screen.getByRole('heading', { name: 'No projects' })).toBeInTheDocument();
    expect(
      screen.getByText('To create an AutoRAG experiment, first create a project.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('img', { name: 'AutoRAG Infrastructure' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Draft name' })).not.toBeInTheDocument();
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Go to Projects page' }));

    expect(location.pathname).toBe('/projects');
    expect(screen.getByText('Projects page')).toBeInTheDocument();
  });

  it.each([
    'experiments/missing-project',
    'configure/missing-project',
    'reconfigure/missing-project/run-a',
    'results/missing-project/run-a',
  ])('should show no projects before validating the URL project at %s', (route) => {
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      status: WorkingProjectStatusValue.EmptyList,
      activeProject: null,
      projects: [],
    });
    const path = `${prefix}/${route}`;
    render(tree(path));

    expect(screen.getByRole('heading', { name: 'No projects' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Go to Projects page' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Project not found' })).not.toBeInTheDocument();
    expect(location.pathname).toBe(path);
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
  });

  it('should recover from an empty list when a working project becomes available', () => {
    const ready = useWorkingProject();
    jest.mocked(useWorkingProject).mockReturnValue({
      ...ready,
      status: WorkingProjectStatusValue.EmptyList,
      activeProject: null,
      projects: [],
    });
    const path = `${prefix}/experiments`;
    const view = render(tree(path));
    expect(screen.getByRole('heading', { name: 'No projects' })).toBeInTheDocument();

    jest.mocked(useWorkingProject).mockReturnValue(ready);
    view.rerender(tree(path));

    expect(location.pathname).toBe(`${prefix}/experiments/project-a`);
    expect(screen.queryByRole('heading', { name: 'No projects' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select run' })).toBeInTheDocument();
  });

  it('should wait for delayed projects before resolving a deep link', () => {
    const ready = useWorkingProject();
    jest.mocked(useWorkingProject).mockReturnValue({
      ...ready,
      status: WorkingProjectStatusValue.Loading,
      projects: [],
      activeProject: null,
    });
    const path = `${prefix}/results/project-b/run-b`;
    const view = render(tree(path));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    jest.mocked(useWorkingProject).mockReturnValue(ready);
    view.rerender(tree(path));
    expect(location.pathname).toBe(path);
    expect(ready.selectProject).toHaveBeenCalledWith({ name: 'project-b' });
    expect(screen.getByRole('button')).toBeInTheDocument();
  });

  it('should synchronize a project reached by browser navigation', () => {
    const path = `${prefix}/experiments/project-a`;
    const view = render(tree(path));
    act(() => navigate(`${prefix}/results/project-b/run-b`));
    expect(useWorkingProject().selectProject).toHaveBeenCalledWith({ name: 'project-b' });
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), activeProject: { name: 'project-b' } });
    view.rerender(tree(path));
    act(() => navigate(-1));
    expect(location.pathname).toBe(`${prefix}/experiments/project-a`);
    expect(useWorkingProject().selectProject).toHaveBeenLastCalledWith({ name: 'project-a' });
    expect(useWorkingProject().selectProject).toHaveBeenCalledTimes(2);
  });

  it('should keep synchronization mounted across list, configure, and results navigation', () => {
    const path = `${prefix}/experiments/project-a`;
    const view = render(tree(path));
    act(() => navigate(`${prefix}/configure/project-a`));
    act(() => navigate(`${prefix}/results/project-a/run-a`));
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), activeProject: { name: 'project-b' } });
    view.rerender(tree(path));
    expect(location.pathname).toBe(`${prefix}/experiments/project-b`);
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), activeProject: { name: 'project-a' } });
    view.rerender(tree(path));
    expect(location.pathname).toBe(`${prefix}/experiments/project-a`);
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
  });

  it('should render a host-validated deep link when project listing is restricted', () => {
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      status: WorkingProjectStatusValue.ListingUnavailable,
      projects: [{ name: 'project-b' }],
      activeProject: null,
    });
    render(tree(`${prefix}/results/project-b/run-b`));
    expect(screen.getByRole('button', { name: 'Select run' })).toBeInTheDocument();
    expect(useWorkingProject().selectProject).toHaveBeenCalledWith({ name: 'project-b' });
  });

  it.each([
    WorkingProjectStatusValue.ListingUnavailable,
    WorkingProjectStatusValue.ProjectSourceError,
    WorkingProjectStatusValue.ProviderAbsent,
  ])('should show a loading error instead of not found when projects are %s', (status) => {
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      status,
      projects: [],
      activeProject: null,
    });
    const path = `${prefix}/results/unverified-project/run-a`;
    render(tree(path));

    expect(screen.getByRole('heading', { name: 'Error loading components' })).toBeInTheDocument();
    expect(
      screen.getByText('Unable to load the project list. Please try again later.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Project not found' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select run' })).not.toBeInTheDocument();
    expect(location.pathname).toBe(path);
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
  });

  it('should render a restricted-list project after the host validates it', () => {
    const ready = useWorkingProject();
    jest.mocked(useWorkingProject).mockReturnValue({
      ...ready,
      status: WorkingProjectStatusValue.ListingUnavailable,
      projects: [{ name: 'project-a' }],
      activeProject: null,
    });
    const path = `${prefix}/results/project-b/run-b`;
    const view = render(tree(path));
    expect(screen.getByRole('heading', { name: 'Error loading components' })).toBeInTheDocument();

    jest.mocked(useWorkingProject).mockReturnValue({
      ...ready,
      status: WorkingProjectStatusValue.ListingUnavailable,
    });
    view.rerender(tree(path));

    expect(
      screen.queryByRole('heading', { name: 'Error loading components' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Select run' })).toBeInTheDocument();
    expect(location.pathname).toBe(path);
    expect(ready.selectProject).toHaveBeenCalledWith({ name: 'project-b' });
  });

  it('should preserve legacy routes when UPS is disabled', () => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
    const path = `${prefix}/results/project-a/run-a?tab=runs`;
    const view = render(tree(path));
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...useWorkingProject(), activeProject: { name: 'project-b' } });
    view.rerender(tree(path));
    expect(location.pathname).toBe(`${prefix}/results/project-a/run-a`);
    expect(location.search).toBe('?tab=runs');
    expect(location.hash).toBe('#details');
    expect(location.state).toEqual({ run: 'old-run' });
    expect(useWorkingProject().selectProject).not.toHaveBeenCalled();
    expect(useWorkingProject().registerProjectRouteSync).not.toHaveBeenCalled();
  });

  describe('shared project-switch confirmation', () => {
    const onProjectChange = jest.fn();
    const renderProjectRoute = (route: string) => {
      const Host: React.FC<Pick<WorkingProjectProviderProps, 'projects'>> = ({ projects }) => {
        const [activeProject, setActiveProject] = React.useState({ name: 'project-a' });
        const routeSync =
          React.useRef<
            Parameters<NonNullable<WorkingProjectProviderProps['registerProjectRouteSync']>>[0]
          >();
        const registerProjectRouteSync = React.useCallback<
          NonNullable<WorkingProjectProviderProps['registerProjectRouteSync']>
        >((projectRoute) => {
          routeSync.current = projectRoute;
          return () => {
            routeSync.current = undefined;
          };
        }, []);
        return (
          <WorkingProjectProvider
            projects={projects}
            activeProject={activeProject}
            registerProjectRouteSync={registerProjectRouteSync}
            onProjectChange={async (project) => {
              await onProjectChange(project);
              setActiveProject(project);
              if (routeSync.current?.kind === 'invalid') {
                routeSync.current.recover?.(project.name);
              }
            }}
          >
            {tree(`${prefix}/${route}?tab=runs`, true)}
          </WorkingProjectProvider>
        );
      };
      const view = render(<Host projects={[{ name: 'project-a' }, { name: 'project-b' }]} />);
      return {
        updateProjects: (projects: WorkingProjectProviderProps['projects']) =>
          view.rerender(<Host projects={projects} />),
      };
    };
    const requestSwitch = async () => {
      const user = userEvent.setup();
      await user.click(screen.getByTestId('working-project-selector'));
      await user.click(screen.getByTestId('working-project-option-project-b'));
      await user.click(screen.getByRole('button', { name: 'Select' }));
      return user;
    };

    beforeEach(() => {
      onProjectChange.mockReset();
      jest
        .mocked(useWorkingProject)
        .mockImplementation(() => React.useContext(WorkingProjectContext));
    });

    it.each(['configure/project-a', 'reconfigure/project-a/run-a'])(
      'should preserve the draft and location when cancelling a switch from %s',
      async (route) => {
        renderProjectRoute(route);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Draft name' }), 'My configuration');
        const previousLocation = location;

        await requestSwitch();

        expect(screen.getByTestId('switch-project-modal')).toHaveTextContent(
          'Switching projects will discard your current AutoRAG configuration.',
        );
        expect(onProjectChange).not.toHaveBeenCalled();
        expect(location).toEqual(previousLocation);

        await user.click(screen.getByTestId('cancel-project-switch'));

        expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
        expect(location).toEqual(previousLocation);
        expect(screen.getByRole('textbox', { name: 'Draft name', hidden: true })).toHaveValue(
          'My configuration',
        );
        expect(onProjectChange).not.toHaveBeenCalled();
      },
    );

    it.each(['configure/project-a', 'reconfigure/project-a/run-a'])(
      'should select the destination and clear project-scoped state after confirming from %s',
      async (route) => {
        renderProjectRoute(route);
        const user = userEvent.setup();
        await user.type(screen.getByRole('textbox', { name: 'Draft name' }), 'My configuration');
        await requestSwitch();
        await user.click(screen.getByTestId('confirm-project-switch'));

        await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
        expect(onProjectChange).toHaveBeenCalledTimes(1);
        expect(onProjectChange).toHaveBeenCalledWith({ name: 'project-b' });
        expect(location.search).toBe('');
        expect(location.hash).toBe('');
        expect(location.state).toBeNull();
        expect(screen.getByRole('textbox', { name: 'Draft name' })).toHaveValue('');
        expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
      },
    );

    it('should preserve the draft after a failed selection and allow retrying', async () => {
      onProjectChange.mockRejectedValueOnce(new Error('Project selection failed'));
      renderProjectRoute('configure/project-a');
      const user = userEvent.setup();
      await user.type(screen.getByRole('textbox', { name: 'Draft name' }), 'Keep this draft');
      const previousLocation = location;
      await requestSwitch();
      await user.click(screen.getByTestId('confirm-project-switch'));

      expect(await screen.findByText('Project selection failed')).toBeInTheDocument();
      expect(location).toEqual(previousLocation);
      expect(screen.getByRole('textbox', { name: 'Draft name', hidden: true })).toHaveValue(
        'Keep this draft',
      );

      await user.click(screen.getByTestId('confirm-project-switch'));

      await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
      expect(onProjectChange).toHaveBeenCalledTimes(2);
    });

    it('should preserve the draft when the destination becomes unavailable before confirmation', async () => {
      const { updateProjects } = renderProjectRoute('configure/project-a');
      const user = userEvent.setup();
      await user.type(screen.getByRole('textbox', { name: 'Draft name' }), 'Keep this draft');
      const previousLocation = location;
      await requestSwitch();

      updateProjects([{ name: 'project-a' }]);
      await user.click(screen.getByTestId('confirm-project-switch'));

      expect(
        await screen.findByText(
          'This project is no longer available. Cancel and choose another project.',
        ),
      ).toBeInTheDocument();
      expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument();
      expect(location).toEqual(previousLocation);
      expect(screen.getByRole('textbox', { name: 'Draft name', hidden: true })).toHaveValue(
        'Keep this draft',
      );
      expect(onProjectChange).not.toHaveBeenCalled();
    });

    it('should wait for asynchronous selection before leaving the configuration flow', async () => {
      let completeSelection: () => void = () => undefined;
      onProjectChange.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          completeSelection = resolve;
        }),
      );
      renderProjectRoute('configure/project-a');
      await userEvent.type(screen.getByRole('textbox', { name: 'Draft name' }), 'My draft');
      const previousLocation = location;
      const user = await requestSwitch();
      await user.click(screen.getByTestId('confirm-project-switch'));

      expect(location).toEqual(previousLocation);
      expect(screen.getByTestId('confirm-project-switch')).toBeDisabled();
      expect(screen.getByTestId('cancel-project-switch')).toBeDisabled();

      await act(async () => completeSelection());

      await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
      expect(onProjectChange).toHaveBeenCalledTimes(1);
    });

    it.each(['configure/project-a', 'reconfigure/project-a/run-a'])(
      'should not redirect after leaving %s while project selection is pending',
      async (route) => {
        let completeSelection: () => void = () => undefined;
        onProjectChange.mockReturnValueOnce(
          new Promise<void>((resolve) => {
            completeSelection = resolve;
          }),
        );
        renderProjectRoute(route);
        await userEvent.type(screen.getByRole('textbox', { name: 'Draft name' }), 'My draft');
        const user = await requestSwitch();
        await user.click(screen.getByTestId('confirm-project-switch'));

        expect(onProjectChange).toHaveBeenCalledTimes(1);
        act(() => navigate('/outside-autorag'));
        expect(screen.getByText('Outside AutoRAG')).toBeInTheDocument();

        await act(async () => completeSelection());

        expect(location.pathname).toBe('/outside-autorag');
        expect(screen.getByText('Outside AutoRAG')).toBeInTheDocument();
      },
    );

    it.each([
      'experiments/project-a',
      'results/project-a/run-a',
      'configure/missing-project',
      'configure/project-a',
      'reconfigure/project-a/run-a',
    ])('should switch immediately without confirmation from %s', async (route) => {
      renderProjectRoute(route);
      await requestSwitch();

      await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
      expect(onProjectChange).toHaveBeenCalledWith({ name: 'project-b' });
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    });

    it('should switch without confirmation after reverting all edits', async () => {
      renderProjectRoute('configure/project-a');
      const user = userEvent.setup();
      const name = screen.getByRole('textbox', { name: 'Draft name' });
      await user.type(name, 'Temporary draft');
      await user.clear(name);

      await requestSwitch();

      await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    });

    it('should unregister the handler when leaving the configuration flow', async () => {
      renderProjectRoute('configure/project-a');
      act(() => navigate(`${prefix}/results/project-a/run-a`));
      await requestSwitch();

      await waitFor(() => expect(location.pathname).toBe(`${prefix}/experiments/project-b`));
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    });

    it('should not register a confirmation handler when UPS is disabled', async () => {
      jest
        .mocked(useIsAreaAvailable)
        .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
      renderProjectRoute('configure/project-a');
      await requestSwitch();

      expect(onProjectChange).toHaveBeenCalledWith({ name: 'project-b' });
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
      expect(location.pathname).toBe(`${prefix}/configure/project-a`);
    });
  });
});
