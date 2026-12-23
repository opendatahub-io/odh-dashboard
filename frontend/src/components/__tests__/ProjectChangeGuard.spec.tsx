import * as React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import {
  type ProjectIdentity,
  useWorkingProject,
  WorkingProjectProvider,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import ProjectChangeGuard from '#~/components/ProjectChangeGuard';

const projects: ProjectIdentity[] = [{ name: 'project-a' }, { name: 'project-b' }];

const Observer: React.FC = () => {
  const { activeProject, hasProjectChangeHandler } = useWorkingProject();
  const location = useLocation();

  return (
    <>
      <output data-testid="active-project">{activeProject?.name}</output>
      <output data-testid="location">
        {location.pathname}
        {location.search}
      </output>
      <output data-testid="has-handler">{String(hasProjectChangeHandler)}</output>
      <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
    </>
  );
};

const TestProvider: React.FC<React.PropsWithChildren> = ({ children }) => {
  const [activeProject, setActiveProject] = React.useState(projects[0]);

  return (
    <WorkingProjectProvider
      projects={projects}
      activeProject={activeProject}
      onProjectChange={async (project) => setActiveProject(project)}
    >
      {children}
    </WorkingProjectProvider>
  );
};

const DirtyCreateFormState: React.FC = () => {
  const { activeProject } = useWorkingProject();
  const [storageCount, setStorageCount] = React.useState(1);
  const isDirty = storageCount > 1;

  return (
    <>
      <output data-testid="form-project">{activeProject?.name}</output>
      <output data-testid="storage-count">{storageCount}</output>
      <button type="button" onClick={() => setStorageCount(2)}>
        Select storage
      </button>
      <ProjectChangeGuard
        enabled={isDirty}
        description="Switching projects will discard your workbench changes."
        reopenSelectorOnCancel={false}
        getRedirectPath={(project) => `/projects/${project.name}/spawner`}
      />
    </>
  );
};

const DirtyCreateForm: React.FC = () => {
  const { activeProject } = useWorkingProject();
  return <DirtyCreateFormState key={activeProject?.name} />;
};

const renderGuard = (props: React.ComponentProps<typeof ProjectChangeGuard>) => {
  render(
    <MemoryRouter initialEntries={['/projects/project-a/form']}>
      <TestProvider>
        <ProjectChangeGuard {...props} />
        <Observer />
      </TestProvider>
    </MemoryRouter>,
  );
};

const requestProjectSwitch = async (expectConfirmation = true) => {
  fireEvent.click(screen.getByTestId('working-project-selector'));
  fireEvent.click(await screen.findByTestId('working-project-option-project-b'));
  fireEvent.click(screen.getByRole('button', { name: 'Select' }));
  if (expectConfirmation) {
    await screen.findByTestId('switch-project-modal');
  }
};

describe('ProjectChangeGuard', () => {
  it('should select project and navigate to redirect path after confirmation', async () => {
    renderGuard({
      description: 'Discard changes.',
      getRedirectPath: (project) => `/projects/${project.name}?section=form`,
    });

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('active-project')).toHaveTextContent('project-b'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('/projects/project-b?section=form'),
    );
  });

  it('should run custom confirmation logic before redirecting', async () => {
    const onConfirm = jest.fn();
    renderGuard({
      description: 'Discard changes.',
      onConfirm,
      getRedirectPath: (project) => `/projects/${project.name}/done`,
    });

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(projects[1]));
    expect(screen.getByTestId('location')).toHaveTextContent('/projects/project-b/done');
  });

  it('should reopen selector by default after cancellation', async () => {
    renderGuard({ description: 'Discard changes.' });

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('cancel-project-switch'));

    expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
  });

  it('should keep selector closed when reopening is disabled', async () => {
    renderGuard({
      description: 'Discard changes.',
      reopenSelectorOnCancel: false,
    });

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('cancel-project-switch'));

    expect(screen.queryByRole('dialog', { name: 'Project selector' })).not.toBeInTheDocument();
  });

  it('should not register a project-change handler when disabled', async () => {
    renderGuard({ description: 'Discard changes.', enabled: false });

    expect(screen.getByTestId('has-handler')).toHaveTextContent('false');
    await requestProjectSwitch(false);

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('active-project')).toHaveTextContent('project-b');
  });

  it('should preserve dirty storage on cancel and reset it after confirmed same-tab switch', async () => {
    render(
      <MemoryRouter initialEntries={['/projects/project-a/spawner']}>
        <TestProvider>
          <DirtyCreateForm />
          <Observer />
        </TestProvider>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Select storage' }));
    expect(screen.getByTestId('storage-count')).toHaveTextContent('2');

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('cancel-project-switch'));

    expect(screen.getByTestId('form-project')).toHaveTextContent('project-a');
    expect(screen.getByTestId('storage-count')).toHaveTextContent('2');

    await requestProjectSwitch();
    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() => expect(screen.getByTestId('form-project')).toHaveTextContent('project-b'));
    expect(screen.getByTestId('storage-count')).toHaveTextContent('1');
  });
});
