import * as React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import userEvent from '@testing-library/user-event';
import {
  type ProjectIdentity,
  WorkingProjectContext,
  WorkingProjectProvider,
  WorkingProjectStatusValue,
} from '../../../context/WorkingProjectContext';
import WorkingProjectSelector from '../WorkingProjectSelector';

describe('WorkingProjectSelector', () => {
  const project: ProjectIdentity = { name: 'project-x', displayName: 'Project X' };
  const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  );

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
      writable: true,
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
    } else {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it('should keep Select disabled while the active project is selected during a normal open', () => {
    const otherProject = { name: 'project-y', displayName: 'Project Y' };
    render(
      <WorkingProjectProvider
        projects={[project, otherProject]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    const dialog = screen.getByRole('dialog');
    expect(dialog).not.toHaveAttribute('aria-describedby');
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();

    fireEvent.click(screen.getByTestId(`working-project-option-${otherProject.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
  });

  it('should close an automatically opened review when the review is cleared', () => {
    const { rerender } = render(
      <WorkingProjectProvider projects={[project]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    rerender(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should keep a manually opened selector open when review is cleared', () => {
    const { rerender } = render(
      <WorkingProjectProvider projects={[project]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    rerender(
      <WorkingProjectProvider projects={[project]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );
    rerender(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('should render the loading state without showing the project list', () => {
    const { rerender } = render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.Loading}
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );

    expect(screen.getByText('Loading projects…')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText('Available projects')).not.toBeInTheDocument();

    rerender(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.Loading}
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );

    expect(screen.getByText('Loading projects…')).toBeInTheDocument();
  });

  it('should render the project-source-error state without showing the project list', () => {
    render(
      <WorkingProjectProvider
        projects={[]}
        activeProject={null}
        status={WorkingProjectStatusValue.ProjectSourceError}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    expect(screen.getByText('Unable to load projects. Try again later.')).toBeInTheDocument();
    expect(screen.getByRole('dialog')).not.toHaveAttribute('aria-describedby');
    expect(screen.queryByText('Available projects')).not.toBeInTheDocument();
  });

  it('should enable Select for a project being reviewed after creation', () => {
    render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
  });

  it('should show the Create project action in the selector footer', () => {
    const onCreateProject = jest.fn();

    render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          onCreateProject={onCreateProject}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    const createProjectButton = screen.getByRole('button', { name: 'Create project' });
    expect(createProjectButton).toBeInTheDocument();
    expect(screen.queryByText('onCreateProject();')).not.toBeInTheDocument();

    fireEvent.click(createProjectButton);

    expect(onCreateProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should provide a Close action for a plain-text empty list', () => {
    const onProjectChange = jest.fn();
    render(
      <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={onProjectChange}>
        <WorkingProjectSelector
          manualProjectMode
          emptyListContent="There are no projects in the namespace list."
        />
      </WorkingProjectProvider>,
    );
    const trigger = screen.getByTestId('working-project-selector');
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByText('There are no projects in the namespace list.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Close'));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(onProjectChange).not.toHaveBeenCalled();
    fireEvent.click(trigger);
    expect(screen.getByText('Close')).toBeInTheDocument();
  });

  it('should leave function-provided empty-list actions unchanged', () => {
    render(
      <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={(onClose) => <button onClick={onClose}>Cancel</button>}
        />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.queryByText('Close')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should show the Create project action when the current route is invalid', () => {
    const onCreateProject = jest.fn();

    render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.RouteInvalid}
        projects={[project]}
        activeProject={null}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          onCreateProject={onCreateProject}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    const createProjectButton = screen.getByRole('button', { name: 'Create project' });
    expect(createProjectButton).toBeInTheDocument();

    fireEvent.click(createProjectButton);

    expect(onCreateProject).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should show the empty project creation view when the current route is invalid and no projects exist', () => {
    const onCreateProject = jest.fn();

    render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.RouteInvalid}
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={(onClose) => (
            <>
              <p>No projects are available.</p>
              <button type="button" onClick={onCreateProject}>
                Create project
              </button>
              <button type="button" onClick={onClose}>
                Cancel
              </button>
            </>
          )}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    expect(screen.getByText('No projects are available.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create project' })).toBeInTheDocument();
    expect(screen.queryByText('Available projects')).not.toBeInTheDocument();
    expect(screen.queryByTestId('working-project-no-results')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Create project' }));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });

  it('should not duplicate actions supplied by the empty-list content', () => {
    render(
      <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={
            <>
              <button type="button">Create project</button>
              <button type="button">Cancel</button>
            </>
          }
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    expect(screen.getAllByRole('button', { name: 'Create project' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(1);
  });

  it('should not reset a user selection when the project list refreshes', async () => {
    const reviewedProject = { name: 'reviewed-project' };
    const selectedProject = { name: 'selected-project' };
    const refreshedProject = { name: 'refreshed-project' };
    const { rerender } = render(
      <WorkingProjectProvider
        projects={[reviewedProject, selectedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${selectedProject.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

    rerender(
      <WorkingProjectProvider
        projects={[reviewedProject, selectedProject, refreshedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    expect(
      within(screen.getByTestId(`working-project-option-${selectedProject.name}`)).getByLabelText(
        'Selected project',
      ),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId(`working-project-option-${reviewedProject.name}`)).queryByLabelText(
        'Selected project',
      ),
    ).not.toBeInTheDocument();
  });

  it('should scroll to a project under review only once until the reviewed project changes', async () => {
    const reviewedProject = { name: 'reviewed-project' };
    const refreshedProject = { name: 'refreshed-project' };
    const { rerender } = render(
      <WorkingProjectProvider
        projects={[reviewedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));

    const scrollIntoView = jest.mocked(HTMLElement.prototype.scrollIntoView);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

    rerender(
      <WorkingProjectProvider
        projects={[reviewedProject, refreshedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    rerender(
      <WorkingProjectProvider
        projects={[reviewedProject, refreshedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={refreshedProject.name}
        />
      </WorkingProjectProvider>,
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
  });

  it('should scroll to a reviewed project when it arrives after the selector opens', async () => {
    const reviewedProject = { name: 'reviewed-project' };
    const { rerender } = render(
      <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    const scrollIntoView = jest.mocked(HTMLElement.prototype.scrollIntoView);
    expect(scrollIntoView).not.toHaveBeenCalled();

    rerender(
      <WorkingProjectProvider
        projects={[reviewedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));
  });

  it('should scroll again when the reviewed project row remounts', async () => {
    const reviewedProject = { name: 'reviewed-project' };
    const { rerender } = render(
      <WorkingProjectProvider
        projects={[reviewedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    const scrollIntoView = jest.mocked(HTMLElement.prototype.scrollIntoView);
    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(1));

    rerender(
      <WorkingProjectProvider projects={[]} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );
    expect(
      screen.queryByTestId(`working-project-option-${reviewedProject.name}`),
    ).not.toBeInTheDocument();

    rerender(
      <WorkingProjectProvider
        projects={[reviewedProject]}
        activeProject={reviewedProject}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={reviewedProject.name}
        />
      </WorkingProjectProvider>,
    );

    await waitFor(() => expect(scrollIntoView).toHaveBeenCalledTimes(2));
  });

  it('should return to the disabled initial state after closing a creation review', () => {
    const { rerender } = render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
          onProjectReviewClosed={jest.fn()}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
    fireEvent.click(screen.getByTestId('modal-cancel-button'));

    rerender(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
  });

  it('should treat reselecting the active project as a no-op', async () => {
    const onProjectChange = jest.fn();
    const onProjectSelected = jest.fn();

    render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));

    expect(onProjectChange).not.toHaveBeenCalled();
    expect(onProjectSelected).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('should disable Select when returning to a reviewed active project after selecting another', () => {
    const otherProject = { name: 'project-y', displayName: 'Project Y' };
    render(
      <WorkingProjectProvider
        projects={[project, otherProject]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          projectToReview={project.name}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

    fireEvent.click(screen.getByTestId(`working-project-option-${otherProject.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
  });

  it.each(['success', 'failure'])(
    'should use the direct selection path for a reviewed active project when a change handler is registered (%s)',
    async (outcome) => {
      let resolveChange: (() => void) | undefined;
      let rejectChange: ((error: Error) => void) | undefined;
      const onProjectChange = jest.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            resolveChange = resolve;
            rejectChange = reject;
          }),
      );
      const onProjectSelected = jest.fn();
      const onConfirm = jest.fn();
      const Handler: React.FC = () => {
        const context = React.useContext(WorkingProjectContext);
        const register = context.registerProjectChangeHandler;
        React.useLayoutEffect(
          () =>
            register?.(() => ({
              description: 'Switching projects will discard your progress.',
              onConfirm,
            })),
          [register],
        );
        return null;
      };

      render(
        <WorkingProjectProvider
          projects={[project]}
          activeProject={project}
          onProjectChange={onProjectChange}
        >
          <Handler />
          <WorkingProjectSelector
            emptyListContent={<div>No projects</div>}
            projectToReview={project.name}
            onProjectSelected={onProjectSelected}
          />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
      expect(screen.getByTestId('modal-submit-button')).toBeEnabled();

      await act(async () => {
        fireEvent.click(screen.getByTestId('modal-submit-button'));
      });

      expect(onProjectChange).toHaveBeenCalledWith(project);
      expect(onConfirm).not.toHaveBeenCalled();
      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
      expect(onProjectSelected).not.toHaveBeenCalled();
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();

      await act(async () => {
        if (outcome === 'failure') {
          rejectChange?.(new Error('Unable to change project.'));
        } else {
          resolveChange?.();
        }
      });

      if (outcome === 'failure') {
        expect(screen.getByTestId('error-message-alert')).toHaveTextContent(
          'Unable to change project.',
        );
        expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
        expect(onProjectSelected).not.toHaveBeenCalled();
      } else {
        expect(onProjectSelected).toHaveBeenCalledWith(project);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      }
    },
  );

  describe('custom project-change request options', () => {
    it('should render custom confirmation title and action label', () => {
      const nextProject = { name: 'project-y', displayName: 'Project Y' };
      const Handler: React.FC = () => {
        const { registerProjectChangeHandler } = React.useContext(WorkingProjectContext);
        React.useLayoutEffect(
          () =>
            registerProjectChangeHandler?.(() => ({
              title: 'Switch working project?',
              confirmLabel: 'Switch',
              description: 'Switch to the selected project.',
              onConfirm: jest.fn(),
            })),
          [registerProjectChangeHandler],
        );
        return null;
      };

      render(
        <WorkingProjectProvider
          projects={[project, nextProject]}
          activeProject={project}
          onProjectChange={jest.fn()}
        >
          <Handler />
          <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId(`working-project-option-${nextProject.name}`));
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));

      expect(screen.getByTestId('switch-project-modal')).toHaveTextContent(
        'Switch working project?',
      );
      expect(screen.getByTestId('confirm-project-switch')).toHaveTextContent('Switch');
    });

    it('should call onCancel and keep selector closed when reopening is disabled', async () => {
      const onCancel = jest.fn();
      const Handler: React.FC = () => {
        const { registerProjectChangeHandler } = React.useContext(WorkingProjectContext);
        React.useLayoutEffect(
          () =>
            registerProjectChangeHandler?.(() => ({
              description: 'Switch to the selected project.',
              reopenSelectorOnCancel: false,
              onCancel,
              onConfirm: jest.fn(),
            })),
          [registerProjectChangeHandler],
        );
        return null;
      };

      render(
        <WorkingProjectProvider
          projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
          activeProject={project}
          onProjectChange={jest.fn()}
        >
          <Handler />
          <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-project-y'));
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));
      await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

      fireEvent.click(screen.getByTestId('cancel-project-switch'));

      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
      expect(screen.queryByRole('dialog', { name: 'Project selector' })).not.toBeInTheDocument();
    });

    it('should preserve default selector reopening when custom cancel behavior is omitted', async () => {
      const Handler: React.FC = () => {
        const { registerProjectChangeHandler } = React.useContext(WorkingProjectContext);
        React.useLayoutEffect(
          () =>
            registerProjectChangeHandler?.(() => ({
              description: 'Switch to the selected project.',
              onConfirm: jest.fn(),
            })),
          [registerProjectChangeHandler],
        );
        return null;
      };

      render(
        <WorkingProjectProvider
          projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
          activeProject={project}
          onProjectChange={jest.fn()}
        >
          <Handler />
          <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-project-y'));
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));
      await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

      fireEvent.click(screen.getByTestId('cancel-project-switch'));

      expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    });
  });

  it.each(['success', 'failure'])(
    'should await an immediate asynchronous project change and handle %s',
    async (outcome) => {
      let resolveChange: (() => void) | undefined;
      let rejectChange: ((error: Error) => void) | undefined;
      const nextProject = { name: 'project-y', displayName: 'Project Y' };
      const onProjectChange = jest.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            resolveChange = resolve;
            rejectChange = reject;
          }),
      );
      const onProjectSelected = jest.fn();

      render(
        <WorkingProjectProvider
          projects={[project, nextProject]}
          activeProject={project}
          onProjectChange={onProjectChange}
        >
          <WorkingProjectSelector
            emptyListContent={<div>No projects</div>}
            onProjectSelected={onProjectSelected}
          />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-project-y'));
      const selection = screen.getByRole('button', { name: 'Select' });

      await act(async () => {
        fireEvent.click(selection);
      });

      expect(onProjectChange).toHaveBeenCalledWith(nextProject);
      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
      expect(onProjectSelected).not.toHaveBeenCalled();

      await act(async () => {
        if (outcome === 'failure') {
          rejectChange?.(new Error('Unable to change project.'));
        } else {
          resolveChange?.();
        }
      });

      if (outcome === 'failure') {
        expect(screen.getByTestId('error-message-alert')).toHaveTextContent(
          'Unable to change project.',
        );
        expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
        expect(onProjectSelected).not.toHaveBeenCalled();
      } else {
        expect(onProjectSelected).toHaveBeenCalledTimes(1);
        expect(onProjectSelected).toHaveBeenCalledWith(nextProject);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      }
    },
  );

  it('should close the selector and show the shared project-change confirmation', async () => {
    const onProjectChange = jest.fn();
    const onProjectSelected = jest.fn();
    const onConfirm = jest.fn();
    const nextProject = { name: 'project-y', displayName: 'Project Y' };
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => ({
            description: 'Switching projects will discard your progress.',
            onConfirm,
          })),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        projects={[project, nextProject]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <Handler />
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-project-y'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));

    await waitFor(() =>
      expect(screen.queryByText('Choose the project you want to work in.')).not.toBeInTheDocument(),
    );
    expect(screen.getByText('Switching projects will discard your progress.')).toBeInTheDocument();
    expect(onProjectChange).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-project-switch'));
    });
    expect(onConfirm).toHaveBeenCalledWith();
    expect(onProjectSelected).toHaveBeenCalledTimes(1);
    expect(onProjectSelected).toHaveBeenCalledWith(nextProject);
  });

  it('should show the manual-fallback update notification after a confirmed project change', async () => {
    const nextProject = { name: 'project-y', displayName: 'Project Y' };
    const onProjectSelected = jest.fn();
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => ({
            description: 'Switching projects will discard your progress.',
            onConfirm: jest.fn(),
          })),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.ListingUnavailable}
        projects={[project, nextProject]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector
          manualProjectMode
          emptyListContent="No projects"
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${nextProject.name}`));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));

    await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('working-project-updated-notification')).toBeInTheDocument(),
    );
    expect(onProjectSelected).toHaveBeenCalledWith(nextProject);
  });

  it('should not show the manual-fallback update notification when confirmation fails', async () => {
    const nextProject = { name: 'project-y', displayName: 'Project Y' };
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => ({
            description: 'Switching projects will discard your progress.',
            onConfirm: jest.fn().mockRejectedValue(new Error('Unable to switch projects.')),
          })),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.ListingUnavailable}
        projects={[project, nextProject]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${nextProject.name}`));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() =>
      expect(screen.getByTestId('error-message-alert')).toHaveTextContent(
        'Unable to switch projects.',
      ),
    );
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  it('should not show the manual-fallback update notification when selecting the active project', async () => {
    const onProjectSelected = jest.fn();

    render(
      <WorkingProjectProvider
        status={WorkingProjectStatusValue.ListingUnavailable}
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          manualProjectMode
          emptyListContent="No projects"
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));

    expect(onProjectSelected).not.toHaveBeenCalled();
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  it('should prevent cancelling the project-change confirmation while it is processing', async () => {
    let complete: () => void = () => undefined;
    const onConfirm = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => ({
            description: 'Switching projects will discard your progress.',
            onConfirm,
          })),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-project-y'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    expect(screen.getByTestId('confirm-project-switch')).toBeDisabled();
    expect(screen.getByTestId('cancel-project-switch')).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument();

    await act(async () => complete());
    await waitFor(() =>
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument(),
    );
  });

  it('should close confirmation without reopening selector when requested', async () => {
    const Handler: React.FC = () => {
      const { registerProjectChangeHandler } = React.useContext(WorkingProjectContext);
      React.useLayoutEffect(
        () =>
          registerProjectChangeHandler?.(() => ({
            description: 'Switching projects will discard your progress.',
            reopenSelectorOnCancel: false,
            onConfirm: jest.fn(),
          })),
        [registerProjectChangeHandler],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-project-y'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('cancel-project-switch'));

    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    expect(screen.queryByRole('dialog', { name: 'Project selector' })).not.toBeInTheDocument();
  });

  it('should show a confirmation error and allow retrying the project change', async () => {
    const nextProject = { name: 'project-y', displayName: 'Project Y' };
    const onProjectSelected = jest.fn();
    const onConfirm = jest
      .fn()
      .mockRejectedValueOnce(new Error('Unable to save the current work.'))
      .mockResolvedValueOnce(undefined);
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => ({
            description: 'Switching projects will discard your progress.',
            onConfirm,
          })),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        projects={[project, nextProject]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector
          emptyListContent={<div>No projects</div>}
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-project-y'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-project-switch'));
    });

    expect(screen.getByTestId('error-message-alert')).toHaveTextContent(
      'Unable to save the current work.',
    );
    expect(screen.getByTestId('confirm-project-switch')).toBeEnabled();
    expect(screen.getByTestId('cancel-project-switch')).toBeEnabled();
    expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('confirm-project-switch'));
    });

    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onProjectSelected).toHaveBeenCalledTimes(1);
    expect(onProjectSelected).toHaveBeenCalledWith(nextProject);
    await waitFor(() =>
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument(),
    );
  });

  it.each(['cancel-project-switch', 'modal-close'])(
    'should reopen the project selector when project switching is cancelled through %s',
    async (cancelAction) => {
      const onProjectChange = jest.fn();
      const onProjectSelected = jest.fn();
      const onConfirm = jest.fn();
      const Handler: React.FC = () => {
        const context = React.useContext(WorkingProjectContext);
        const register = context.registerProjectChangeHandler;
        React.useLayoutEffect(
          () =>
            register?.(() => ({
              description: 'Switching projects will discard your progress.',
              onConfirm,
            })),
          [register],
        );
        return null;
      };

      render(
        <WorkingProjectProvider
          projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
          activeProject={project}
          onProjectChange={onProjectChange}
        >
          <Handler />
          <WorkingProjectSelector
            emptyListContent={<div>No projects</div>}
            onProjectSelected={onProjectSelected}
          />
        </WorkingProjectProvider>,
      );

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-project-y'));
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));

      await waitFor(() => expect(screen.getByTestId('switch-project-modal')).toBeInTheDocument());

      if (cancelAction === 'cancel-project-switch') {
        fireEvent.click(screen.getByTestId('cancel-project-switch'));
      } else {
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      }

      await waitFor(() =>
        expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument(),
      );
      expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('working-project-option-project-x')).toBeInTheDocument();
      expect(onProjectChange).not.toHaveBeenCalled();
      expect(onProjectSelected).not.toHaveBeenCalled();
    },
  );

  describe.each([false, true])('initial project filter (manual fallback: %s)', (manualFallback) => {
    it.each([
      { activeName: 'standard-project', expectedFilter: 'All projects' },
      { activeName: 'ai-project', expectedFilter: 'AI projects only' },
      { activeName: undefined, expectedFilter: 'AI projects only' },
    ])(
      'should open with $expectedFilter when the active project is $activeName',
      ({ activeName, expectedFilter }) => {
        const projects = [{ name: 'ai-project' }, { name: 'standard-project' }];
        render(
          <WorkingProjectProvider
            status={manualFallback ? 'listing-unavailable' : 'listed'}
            projects={projects}
            activeProject={projects.find(({ name }) => name === activeName) ?? null}
            onProjectChange={jest.fn()}
          >
            <WorkingProjectSelector
              manualProjectMode={manualFallback}
              isAiProject={(name) => name === 'ai-project'}
              emptyListContent="No projects"
            />
          </WorkingProjectProvider>,
        );

        fireEvent.click(screen.getByTestId('working-project-selector'));
        expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
          expectedFilter,
        );
        expect(screen.getByTestId('working-project-option-ai-project')).toBeInTheDocument();
        if (activeName === 'standard-project') {
          expect(screen.getByTestId('working-project-option-standard-project')).toBeInTheDocument();
          expect(screen.getByRole('radio', { name: /standard-project/ })).toBeChecked();
        } else {
          expect(
            screen.queryByTestId('working-project-option-standard-project'),
          ).not.toBeInTheDocument();
        }
      },
    );

    it('should preserve an explicitly selected All projects filter when the active project is restored', async () => {
      const user = userEvent.setup();
      const projects = [{ name: 'ai-project' }, { name: 'standard-project' }];
      const tree = (activeProject: ProjectIdentity | null) => (
        <WorkingProjectProvider
          status={manualFallback ? 'listing-unavailable' : 'listed'}
          projects={projects}
          activeProject={activeProject}
          onProjectChange={jest.fn()}
        >
          <WorkingProjectSelector
            manualProjectMode={manualFallback}
            isAiProject={(name) => name === 'ai-project'}
            emptyListContent="No projects"
          />
        </WorkingProjectProvider>
      );

      const { rerender } = render(tree(null));
      fireEvent.click(screen.getByTestId('working-project-selector'));
      await act(async () => {
        await user.click(screen.getByRole('button', { name: 'Project type' }));
      });
      const option = await screen.findByTestId('working-project-filter-all');
      await user.click(option);

      rerender(tree(projects[1]));
      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        'All projects',
      );
      expect(screen.getByTestId('working-project-option-standard-project')).toBeInTheDocument();
    });
  });
  it.each([
    {
      projectToReview: 'standard-project',
      expectedFilter: 'All projects',
      visibleProject: 'standard-project',
    },
    {
      projectToReview: 'ai-project',
      expectedFilter: 'AI projects only',
      visibleProject: 'ai-project',
      hiddenProject: 'standard-project',
    },
  ])(
    'should choose the $expectedFilter filter when reviewing $projectToReview without an active project',
    ({ projectToReview, expectedFilter, visibleProject, hiddenProject }) => {
      const projects = [{ name: 'ai-project' }, { name: 'standard-project' }];

      render(
        <WorkingProjectProvider
          projects={projects}
          activeProject={null}
          onProjectChange={jest.fn()}
        >
          <WorkingProjectSelector
            emptyListContent="No projects"
            projectToReview={projectToReview}
            isAiProject={(name) => name === 'ai-project'}
          />
        </WorkingProjectProvider>,
      );

      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        expectedFilter,
      );
      expect(screen.getByTestId(`working-project-option-${visibleProject}`)).toBeInTheDocument();
      if (hiddenProject) {
        expect(
          screen.queryByTestId(`working-project-option-${hiddenProject}`),
        ).not.toBeInTheDocument();
      }
    },
  );

  it('should keep projects the host puts in the AI filter without the AI badge', () => {
    const projects = [
      { name: 'ai-project' },
      { name: 'unknown-project' },
      { name: 'standard-project' },
    ];
    render(
      <WorkingProjectProvider projects={projects} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          isAiProject={(name) => name === 'ai-project'}
          isInAiFilter={(name) => name !== 'standard-project'}
          aiLabel={<span data-testid="ai-badge">AI</span>}
          emptyListContent="No projects"
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
      'AI projects only',
    );
    expect(
      within(screen.getByTestId('working-project-option-ai-project')).getByTestId('ai-badge'),
    ).toBeInTheDocument();
    expect(
      within(screen.getByTestId('working-project-option-unknown-project')).queryByTestId(
        'ai-badge',
      ),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId('working-project-option-standard-project')).not.toBeInTheDocument();
  });

  it('should offer the AI filter when the host supplies only isInAiFilter', () => {
    const projects = [{ name: 'ai-project' }, { name: 'standard-project' }];
    render(
      <WorkingProjectProvider projects={projects} activeProject={null} onProjectChange={jest.fn()}>
        <WorkingProjectSelector
          isInAiFilter={(name) => name === 'ai-project'}
          emptyListContent="No projects"
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
      'AI projects only',
    );
    expect(screen.getByTestId('working-project-option-ai-project')).toBeInTheDocument();
    expect(screen.queryByTestId('working-project-option-standard-project')).not.toBeInTheDocument();
  });

  it('should show the search empty state when the filter matches no projects', () => {
    render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Filter projects by name or description' }),
      { target: { value: 'does-not-exist' } },
    );

    const noResults = screen.getByTestId('working-project-no-results');
    expect(noResults).toHaveTextContent('No results found');
    expect(noResults).toHaveTextContent('Adjust your filters and try again.');
    expect(screen.queryByTestId(`working-project-option-${project.name}`)).not.toBeInTheDocument();
  });

  it.each(['hover', 'keyboard'])(
    'should expose a truncated description using %s without another tab stop',
    async (interaction) => {
      const description = 'A long project description. '.repeat(30);
      // JSDOM does not lay out text; simulate content taller than the two-line preview.
      jest
        .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
        .mockImplementation(function getMockHeight(this: HTMLElement) {
          if (this.dataset.testid === `working-project-description-${project.name}`) {
            return 32;
          }
          return this.textContent === description ? 64 : 0;
        });
      const user = userEvent.setup();
      render(
        <WorkingProjectProvider
          projects={[project]}
          activeProject={project}
          onProjectChange={jest.fn()}
        >
          <WorkingProjectSelector
            getProjectDescription={() => description}
            emptyListContent="No projects"
          />
        </WorkingProjectProvider>,
      );
      await user.click(screen.getByTestId('working-project-selector'));
      const preview = screen.getByTestId(`working-project-description-${project.name}`);
      expect(preview).toHaveProperty('style.WebkitLineClamp', '2');
      expect(preview).toHaveStyle({ overflow: 'hidden' });
      expect(preview).not.toHaveAttribute('tabindex');
      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

      const option = screen.getByTestId(`working-project-option-${project.name}`);
      expect(option).toHaveAttribute('tabindex', '0');
      expect(option).toHaveAccessibleDescription(description.trim());
      if (interaction === 'hover') {
        await user.hover(preview);
      } else {
        act(() => option.focus());
        expect(option).toHaveFocus();
        expect(option).toHaveAccessibleDescription(description.trim());
        await user.tab();
        expect(screen.getByTestId('modal-cancel-button')).toHaveFocus();
        return;
      }

      const tooltip = await screen.findByRole('tooltip');
      const tooltipContent = within(tooltip).getByText(description.trim());
      expect(tooltipContent).toHaveProperty('style.WebkitLineClamp', '20');
      expect(tooltipContent).toHaveStyle({ overflow: 'hidden' });
    },
  );

  it('should display a short description without a tooltip', async () => {
    const user = userEvent.setup();
    render(
      <WorkingProjectProvider
        projects={[project]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          getProjectDescription={() => 'Short description'}
          emptyListContent="No projects"
        />
      </WorkingProjectProvider>,
    );
    await user.click(screen.getByTestId('working-project-selector'));
    const preview = screen.getByTestId(`working-project-description-${project.name}`);
    expect(preview).toHaveTextContent('Short description');
    expect(preview).not.toHaveAttribute('tabindex');
    await user.hover(preview);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('should search the full description and allow selecting the matching project', async () => {
    const onProjectChange = jest.fn();
    const target = { name: 'another-project' };
    const description = `${'A long description. '.repeat(30)}unique-search-term`;
    render(
      <WorkingProjectProvider
        projects={[project, target]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector
          getProjectDescription={(name) =>
            name === target.name ? description : 'Short description'
          }
          emptyListContent="No projects"
        />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Filter projects by name or description' }),
      { target: { value: 'unique-search-term' } },
    );
    expect(screen.queryByTestId(`working-project-option-${project.name}`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`working-project-description-${target.name}`)).toHaveTextContent(
      'unique-search-term',
    );
    fireEvent.click(screen.getByTestId(`working-project-option-${target.name}`));
    fireEvent.click(screen.getByTestId('modal-submit-button'));
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledWith(target));
  });

  it.each([
    ['a route-invalid state', WorkingProjectStatusValue.RouteInvalid],
    ['no selected project', undefined],
  ])('should allow selecting a project in %s', async (_description, status) => {
    const onProjectChange = jest.fn();

    render(
      <WorkingProjectProvider
        {...(status ? { status } : {})}
        projects={[project]}
        activeProject={null}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId(`working-project-option-${project.name}`));
    await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));

    expect(onProjectChange).toHaveBeenCalledWith(project);
  });

  it('should keep the selector open when the project-change handler cannot create a request', async () => {
    const handlerError = new Error('Unable to prepare the project change.');
    const Handler: React.FC = () => {
      const context = React.useContext(WorkingProjectContext);
      const register = context.registerProjectChangeHandler;
      React.useLayoutEffect(
        () =>
          register?.(() => {
            throw handlerError;
          }),
        [register],
      );
      return null;
    };

    render(
      <WorkingProjectProvider
        projects={[project, { name: 'project-y', displayName: 'Project Y' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <Handler />
        <WorkingProjectSelector emptyListContent={<div>No projects</div>} />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-project-y'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));

    expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
    expect(screen.getByTestId('error-message-alert')).toHaveTextContent(handlerError.message);
    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
  });

  it.each([
    {
      name: 'an empty project list',
      projects: [],
      status: undefined,
      expectedLabel: 'No projects',
    },
    {
      name: 'a route-invalid state',
      projects: [project],
      status: WorkingProjectStatusValue.RouteInvalid,
      expectedLabel: 'No project selected',
    },
    {
      name: 'a list with no active project',
      projects: [project],
      status: undefined,
      expectedLabel: 'No project selected',
    },
  ])('should show the correct label for $name', ({ projects, status, expectedLabel }) => {
    render(
      <WorkingProjectProvider
        {...(status ? { status } : {})}
        projects={projects}
        activeProject={null}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent={<div>No projects available</div>} />
      </WorkingProjectProvider>,
    );

    expect(screen.getByTestId('working-project-selector')).toHaveTextContent(expectedLabel);
  });

  it('should preserve the default selector UX without the xKS opt-in', () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={jest.fn()}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    const trigger = screen.getByTestId('working-project-selector');
    expect(trigger).toHaveTextContent('No project selected');
    fireEvent.click(trigger);
    expect(screen.queryByTestId('working-project-empty-image')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    expect(screen.queryByTestId('manual-project-name-help')).not.toBeInTheDocument();
    expect(screen.getByText(/Find an existing project by its resource name/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Start by adding a project')).toBeInTheDocument();
  });

  it('should retain normal list-backed selection when the xKS opt-in is enabled', async () => {
    const onProjectChange = jest.fn();
    const otherProject = { name: 'project-y', displayName: 'Project Y' };
    render(
      <WorkingProjectProvider
        projects={[project, otherProject]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add project' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('working-project-empty-image')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId(`working-project-option-${otherProject.name}`));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
    expect(onProjectChange).toHaveBeenCalledWith(otherProject);
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  it('should search, reject stale results and remember a validated project without selecting it', async () => {
    let resolveFirst: (project: ProjectIdentity) => void = () => undefined;
    const discoverProject = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<ProjectIdentity>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockResolvedValue({ name: 'second' });
    const rememberProject = jest.fn().mockResolvedValue(undefined);
    const onProjectChange = jest.fn();
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={onProjectChange}
        discoverProject={discoverProject}
        rememberProject={rememberProject}
      >
        <WorkingProjectSelector emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByText('Start by adding a project')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const input = screen.getByTestId('manual-project-name');
    const search = screen.getByRole('button', { name: 'Search' });
    const add = screen.getByTestId('modal-submit-button');
    expect(search).toBeDisabled();
    expect(add).toBeDisabled();
    fireEvent.change(input, { target: { value: 'first' } });
    fireEvent.click(search);
    fireEvent.change(input, { target: { value: 'second' } });
    fireEvent.click(search);
    resolveFirst({ name: 'first' });
    await waitFor(() => expect(screen.getByText(/Found project "second"/)).toBeInTheDocument());
    expect(screen.queryByText(/Found project "first"/)).not.toBeInTheDocument();
    fireEvent.click(add);
    await waitFor(() =>
      expect(rememberProject).toHaveBeenCalledWith('second', expect.any(AbortSignal)),
    );
    expect(onProjectChange).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByText('Start by adding a project')).toBeInTheDocument());
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  it.each(['success', 'failure', 'cancel'])(
    'should lock the input during Add project submission and handle %s',
    async (outcome) => {
      let complete: () => void = () => undefined;
      let fail: (error: Error) => void = () => undefined;
      const pending = new Promise<void>((resolve, reject) => {
        complete = resolve;
        fail = reject;
      });
      const rememberProject = jest.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
      const discoverProject = jest.fn(async (name: string) => ({ name }));
      render(
        <WorkingProjectProvider
          status="listing-unavailable"
          projects={[]}
          activeProject={null}
          onProjectChange={jest.fn()}
          discoverProject={discoverProject}
          rememberProject={rememberProject}
        >
          <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
        </WorkingProjectProvider>,
      );
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
      fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: 'first' } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await waitFor(() => expect(screen.getByTestId('modal-submit-button')).not.toBeDisabled());
      await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));
      const signal = rememberProject.mock.calls[0][1] as AbortSignal;
      expect(screen.getByTestId('manual-project-name')).toBeDisabled();
      expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
      expect(screen.getByTestId('modal-cancel-button')).not.toBeDisabled();
      fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: 'second' } });
      expect(screen.getByTestId('manual-project-name')).toHaveValue('first');
      expect(signal.aborted).toBe(false);
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      expect(discoverProject).toHaveBeenCalledTimes(1);
      if (outcome === 'cancel') {
        fireEvent.click(screen.getByTestId('modal-cancel-button'));
        expect(signal.aborted).toBe(true);
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      }
      await act(async () => {
        if (outcome === 'failure') {
          fail(new Error('Access denied'));
        } else {
          complete();
        }
        await pending.catch(() => undefined);
      });
      if (outcome === 'failure') {
        expect(screen.getByTestId('manual-project-lookup-error')).toHaveTextContent(
          'Access denied',
        );
        expect(screen.getByTestId('manual-project-name')).not.toBeDisabled();
        expect(screen.getByRole('button', { name: 'Search' })).not.toBeDisabled();
        expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
        fireEvent.change(screen.getByTestId('manual-project-name'), {
          target: { value: 'second' },
        });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => expect(screen.getByTestId('modal-submit-button')).not.toBeDisabled());
        await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));
        await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
        expect(rememberProject).toHaveBeenLastCalledWith('second', expect.any(AbortSignal));
        expect(screen.getByTestId('project-added-notification')).toHaveTextContent('second');
      } else if (outcome === 'success') {
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('project-added-notification')).toHaveTextContent('first');
      } else {
        expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();
        expect(
          screen.queryByTestId('working-project-updated-notification'),
        ).not.toBeInTheDocument();
      }
    },
  );

  it.each([false, true])(
    'should await selection and allow retry outside manual fallback (manual mode %s)',
    async (manualProjectMode) => {
      let rejectSelection: (error: Error) => void = () => undefined;
      let complete: () => void = () => undefined;
      const onProjectChange = jest
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<void>((_resolve, reject) => {
              rejectSelection = reject;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<void>((resolve) => {
              complete = resolve;
            }),
        );
      const onProjectSelected = jest.fn();
      render(
        <WorkingProjectProvider
          projects={[project, { name: 'another' }]}
          activeProject={project}
          onProjectChange={onProjectChange}
        >
          <WorkingProjectSelector
            manualProjectMode={manualProjectMode}
            emptyListContent="No projects"
            onProjectSelected={onProjectSelected}
          />
        </WorkingProjectProvider>,
      );
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-another'));
      fireEvent.click(screen.getByTestId('modal-submit-button'));
      expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
      expect(screen.getByTestId('modal-cancel-button')).toBeDisabled();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      expect(screen.getByRole('dialog')).toBeInTheDocument();
      expect(onProjectSelected).not.toHaveBeenCalled();
      await act(async () => rejectSelection(new Error('Selection denied')));
      expect(screen.getByTestId('error-message-alert')).toHaveTextContent('Selection denied');
      expect(screen.getByTestId('working-project-selector')).toHaveTextContent(
        'Project: Project X',
      );
      fireEvent.click(screen.getByTestId('modal-submit-button'));
      expect(onProjectSelected).not.toHaveBeenCalled();
      await act(async () => complete());
      expect(onProjectSelected).toHaveBeenCalledTimes(1);
      expect(onProjectSelected).toHaveBeenCalledWith({ name: 'another' });
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );

  it('should show the manual empty-state illustration and only Add project and Cancel actions', () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={jest.fn()}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector
          manualProjectMode
          emptyListContent="No projects"
          onCreateProject={jest.fn()}
        />
      </WorkingProjectProvider>,
    );
    const trigger = screen.getByTestId('working-project-selector');
    expect(trigger).toHaveTextContent('No projects');
    trigger.focus();
    fireEvent.click(trigger);
    expect(screen.getByTestId('working-project-empty-image')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Select' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it.each(['Cancel', 'Close'])('should dismiss the whole Add project flow using %s', (action) => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={jest.fn()}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    const trigger = screen.getByTestId('working-project-selector');
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    fireEvent.click(screen.getByRole('button', { name: action }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
  });

  it('should show xKS Add project copy, resource name help, and disabled initial actions', async () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={jest.fn()}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    expect(screen.getByRole('dialog', { name: 'Add project' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Search for an existing project by its resource name to add it to the project selector. Added projects remain visible in this browser until its data is cleared. This does not create a project or grant access.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByPlaceholderText('Enter resource name')).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    fireEvent.click(screen.getByTestId('manual-project-name-help'));
    await waitFor(() =>
      expect(screen.getByTestId('manual-project-name-help-content')).toHaveTextContent(
        'Enter the exact Kubernetes namespace resource name, not its display name.',
      ),
    );
  });

  it('should show lookup errors and invalidate a previous success when input changes', async () => {
    const discoverProject = jest
      .fn()
      .mockResolvedValueOnce({ name: 'allowed' })
      .mockRejectedValueOnce(new Error('No access to that project, or it does not exist.'));
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={discoverProject}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const input = screen.getByTestId('manual-project-name');
    fireEvent.change(input, { target: { value: 'allowed' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
    fireEvent.change(input, { target: { value: 'Missing Project' } });
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Search' })).toBeDisabled();
    fireEvent.change(input, { target: { value: 'missing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() =>
      expect(
        screen.getByText('No access to that project, or it does not exist.'),
      ).toBeInTheDocument(),
    );
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
  });

  it.each(['ai-added', 'standard-added'])(
    'should wait for provider publication before confirming an added project: %s',
    async (name) => {
      const activeProject = { name: 'ai-active' };
      const alternative = { name: 'ai-alternative' };
      const added = { name };
      const onProjectChange = jest.fn();
      const onProjectSelected = jest.fn();
      const discoverProject = jest.fn().mockResolvedValue(added);
      const rememberProject = jest.fn().mockResolvedValue(undefined);
      const tree = (projects: ProjectIdentity[]) => (
        <WorkingProjectProvider
          status="listing-unavailable"
          projects={projects}
          activeProject={activeProject}
          onProjectChange={onProjectChange}
          discoverProject={discoverProject}
          rememberProject={rememberProject}
        >
          <WorkingProjectSelector
            manualProjectMode
            emptyListContent="No projects"
            isAiProject={(projectName) => projectName.startsWith('ai-')}
            onProjectSelected={onProjectSelected}
          />
        </WorkingProjectProvider>
      );
      const { rerender } = render(tree([activeProject, alternative]));
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
      fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: name } });
      fireEvent.click(screen.getByRole('button', { name: 'Search' }));
      await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
      fireEvent.click(screen.getByTestId('modal-submit-button'));
      await screen.findByRole('dialog', { name: 'Project selector' });
      expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();
      expect(onProjectChange).not.toHaveBeenCalled();
      expect(onProjectSelected).not.toHaveBeenCalled();

      rerender(tree([activeProject, alternative, added]));
      expect(screen.getByRole('radio', { name: new RegExp(name) })).toBeChecked();
      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        name === 'ai-added' ? 'AI projects only' : 'All projects',
      );
      expect(screen.getByRole('button', { name: 'Select' })).toBeEnabled();
      fireEvent.click(screen.getByTestId('working-project-option-ai-alternative'));
      rerender(tree([activeProject, alternative, added]));
      expect(screen.getByRole('radio', { name: /ai-alternative/ })).toBeChecked();
      expect(screen.getByRole('radio', { name: new RegExp(name) })).not.toBeChecked();
      fireEvent.click(screen.getByRole('button', { name: 'Select' }));
      await waitFor(() => expect(onProjectSelected).toHaveBeenCalledWith(alternative));
      expect(onProjectChange).toHaveBeenCalledTimes(1);
      expect(onProjectChange).toHaveBeenCalledWith(alternative);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    },
  );

  it('should show a plain inline success message only for the xKS fallback', async () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={jest.fn().mockResolvedValue({ name: 'testing' })}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    fireEvent.change(screen.getByTestId('manual-project-name'), {
      target: { value: 'testing' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const message = await screen.findByTestId('manual-project-lookup-success');
    expect(message).toHaveClass('pf-m-inline', 'pf-m-plain', 'pf-m-success');
    expect(message).toHaveAttribute('aria-live', 'polite');
    expect(message).toHaveTextContent(
      'Found project "testing". Select Add project to make it available.',
    );
    expect(screen.getByTestId('modal-submit-button')).toBeEnabled();
    fireEvent.change(screen.getByTestId('manual-project-name'), {
      target: { value: 'another' },
    });
    expect(screen.queryByTestId('manual-project-lookup-success')).not.toBeInTheDocument();
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
  });

  it('should show the xKS failed-lookup input and plain error, then clear it for retry', async () => {
    const discoverProject = jest
      .fn()
      .mockRejectedValueOnce(new Error('No access to that project, or it does not exist.'))
      .mockResolvedValue({ name: 'allowed' });
    const rememberProject = jest.fn();
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[]}
        activeProject={null}
        onProjectChange={jest.fn()}
        discoverProject={discoverProject}
        rememberProject={rememberProject}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    const input = screen.getByTestId('manual-project-name');
    fireEvent.change(input, { target: { value: 'missing' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    const error = await screen.findByTestId('manual-project-lookup-error');
    expect(error).toHaveClass('pf-m-inline', 'pf-m-plain', 'pf-m-danger');
    expect(error).toHaveTextContent('No access to that project, or it does not exist.');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAttribute('aria-describedby', error.id);
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Search' })).toBeEnabled();
    expect(rememberProject).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: 'allowed' } });
    expect(screen.queryByTestId('manual-project-lookup-error')).not.toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
    expect(screen.getByTestId('manual-project-lookup-success')).toBeInTheDocument();
  });

  it('should notify a changed xKS selection but not a repeated selection', async () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[project, { name: 'another' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
    const notification = await screen.findByTestId('working-project-updated-notification');
    expect(notification).toHaveClass('pf-m-info');
    expect(notification).toHaveTextContent("You're now working in another.");
    expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();
    fireEvent.click(within(notification).getByRole('button'));
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  describe('xKS notification timeout', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('should dismiss both first-project notifications after eight seconds', async () => {
      render(
        <WorkingProjectProvider
          status="listing-unavailable"
          projects={[]}
          activeProject={null}
          onProjectChange={jest.fn()}
          discoverProject={jest.fn(async (name: string) => ({ name }))}
          rememberProject={jest.fn().mockResolvedValue(undefined)}
        >
          <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
        </WorkingProjectProvider>,
      );
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
      fireEvent.change(screen.getByTestId('manual-project-name'), {
        target: { value: 'first' },
      });
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
      await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));

      act(() => jest.advanceTimersByTime(7999));
      expect(screen.getByTestId('project-added-notification')).toBeInTheDocument();
      expect(screen.getByTestId('working-project-updated-notification')).toBeInTheDocument();
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();
      expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    });

    it('should give a replacement working-project notification a fresh eight seconds', async () => {
      render(
        <WorkingProjectProvider
          status="listing-unavailable"
          projects={[project, { name: 'another' }, { name: 'third' }]}
          activeProject={project}
          onProjectChange={jest.fn()}
        >
          <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
        </WorkingProjectProvider>,
      );
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-another'));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
      act(() => jest.advanceTimersByTime(4000));

      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-third'));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
      act(() => jest.advanceTimersByTime(7999));
      expect(screen.getByTestId('working-project-updated-notification')).toHaveTextContent('third');
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    });

    it('should restart the timer when selecting the same project after an external change', async () => {
      const projects = [project, { name: 'another' }];
      const tree = (activeProject: ProjectIdentity) => (
        <WorkingProjectProvider
          status="listing-unavailable"
          projects={projects}
          activeProject={activeProject}
          onProjectChange={jest.fn()}
        >
          <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
        </WorkingProjectProvider>
      );
      const { rerender } = render(tree(project));
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-another'));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
      act(() => jest.advanceTimersByTime(4000));
      rerender(tree(projects[1]));
      rerender(tree(project));
      fireEvent.click(screen.getByTestId('working-project-selector'));
      fireEvent.click(screen.getByTestId('working-project-option-another'));
      await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
      act(() => jest.advanceTimersByTime(7999));
      expect(screen.getByTestId('working-project-updated-notification')).toHaveTextContent(
        'another',
      );
      act(() => jest.advanceTimersByTime(1));
      expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    });

    it.each(['third', 'another'])(
      'should give a replacement project-added notification for %s a fresh eight seconds',
      async (replacementName) => {
        render(
          <WorkingProjectProvider
            status="listing-unavailable"
            projects={[project]}
            activeProject={project}
            onProjectChange={jest.fn()}
            discoverProject={jest.fn(async (name: string) => ({ name }))}
            rememberProject={jest.fn().mockResolvedValue(undefined)}
          >
            <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
          </WorkingProjectProvider>,
        );
        fireEvent.click(screen.getByTestId('working-project-selector'));
        for (const [index, name] of ['another', replacementName].entries()) {
          fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
          fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: name } });
          await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Search' })));
          await act(async () => fireEvent.click(screen.getByTestId('modal-submit-button')));
          if (index === 0) {
            act(() => jest.advanceTimersByTime(4000));
          }
        }
        act(() => jest.advanceTimersByTime(7999));
        expect(screen.getByTestId('project-added-notification')).toHaveTextContent(replacementName);
        act(() => jest.advanceTimersByTime(1));
        expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();
      },
    );

    it.each(['hovered', 'focused'])(
      'should keep a %s notification visible until interaction ends',
      async (interaction) => {
        render(
          <WorkingProjectProvider
            status="listing-unavailable"
            projects={[project, { name: 'another' }]}
            activeProject={project}
            onProjectChange={jest.fn()}
          >
            <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
          </WorkingProjectProvider>,
        );
        fireEvent.click(screen.getByTestId('working-project-selector'));
        fireEvent.click(screen.getByTestId('working-project-option-another'));
        await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
        const notification = screen.getByTestId('working-project-updated-notification');
        if (interaction === 'hovered') {
          fireEvent.mouseEnter(notification);
        } else {
          act(() => within(notification).getByRole('button').focus());
        }
        act(() => jest.advanceTimersByTime(8000));
        expect(notification).toBeInTheDocument();
        if (interaction === 'hovered') {
          fireEvent.mouseLeave(notification);
        } else {
          act(() => screen.getByTestId('working-project-selector').focus());
        }
        act(() => jest.advanceTimersByTime(3000));
        expect(
          screen.queryByTestId('working-project-updated-notification'),
        ).not.toBeInTheDocument();
      },
    );
  });

  it('should show the populated xKS selector with help, project count, descriptions, and ordered actions', async () => {
    const onProjectChange = jest.fn();
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[project, { name: 'another' }]}
        activeProject={project}
        onProjectChange={onProjectChange}
        discoverProject={jest.fn()}
        rememberProject={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    const dialog = screen.getByRole('dialog', { name: 'Project selector' });
    expect(within(dialog).getByRole('heading', { name: 'Working project' })).toBeInTheDocument();
    expect(screen.getByTestId('working-project-help')).toBeInTheDocument();
    expect(screen.getByTestId('available-projects-help')).toBeInTheDocument();
    expect(screen.queryByText('Project listing unavailable')).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Project type' })).toHaveTextContent('2');
    expect(within(dialog).getAllByText('No description')).toHaveLength(2);
    expect(
      within(dialog).queryByRole('button', { name: 'Create project' }),
    ).not.toBeInTheDocument();
    const select = within(dialog).getByRole('button', { name: 'Select' });
    const add = within(dialog).getByRole('button', { name: 'Add project' });
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    expect(select).toBeDisabled();
    expect(select.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(add.compareDocumentPosition(cancel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.change(
      screen.getByRole('textbox', { name: 'Filter projects by name or description' }),
      { target: { value: 'another' } },
    );
    expect(screen.queryByTestId('working-project-option-project-x')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    expect(select).toBeEnabled();
    fireEvent.click(select);
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledWith({ name: 'another' }));
  });

  it('should show project counts and the AI label in the project filter options', async () => {
    render(
      <WorkingProjectProvider
        projects={[project, { name: 'ai-project-1' }, { name: 'ai-project-2' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector
          emptyListContent="No projects"
          isAiProject={(name) => name.startsWith('ai-project')}
          aiLabel={<span>AI</span>}
        />
      </WorkingProjectProvider>,
    );

    fireEvent.click(screen.getByTestId('working-project-selector'));
    const filter = screen.getByRole('button', { name: 'Project type' });

    expect(filter).toHaveTextContent('All projects');
    expect(filter).toHaveTextContent('3');

    fireEvent.click(filter);

    const allProjectsOption = await screen.findByRole('option', { name: /All projects/ });
    const aiProjectsOption = await screen.findByRole('option', { name: /AI projects only/ });
    expect(allProjectsOption).toHaveTextContent('3');
    expect(aiProjectsOption).toHaveTextContent('2');
    expect(aiProjectsOption).toHaveTextContent('AI');
  });

  it('should show both identity names only in the xKS fallback and avoid duplicate names', () => {
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[project, { name: 'same', displayName: 'same' }]}
        activeProject={project}
        onProjectChange={jest.fn()}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    const distinct = within(screen.getByTestId('working-project-option-project-x'));
    expect(distinct.getByText('Project X')).toBeInTheDocument();
    expect(distinct.getByText('project-x')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('working-project-option-same')).getAllByText('same'),
    ).toHaveLength(1);
  });

  it('should wait for xKS switch validation, display rejection, and allow retry', async () => {
    let rejectSelection: (reason: Error) => void = () => undefined;
    const onProjectChange = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectSelection = reject;
          }),
      )
      .mockResolvedValue(undefined);
    const onProjectSelected = jest.fn();
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[project, { name: 'another' }]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector
          manualProjectMode
          emptyListContent="No projects"
          onProjectSelected={onProjectSelected}
        />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
    expect(screen.getByTestId('modal-submit-button')).toBeDisabled();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledTimes(1));
    rejectSelection(new Error('No access to that project, or it does not exist.'));
    await waitFor(() =>
      expect(screen.getByTestId('error-message-alert')).toHaveTextContent(
        'No access to that project',
      ),
    );
    expect(onProjectSelected).not.toHaveBeenCalled();
    expect(screen.getByTestId('working-project-selector')).toHaveTextContent('Project: Project X');
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Select' })));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(onProjectSelected).toHaveBeenCalledWith({ name: 'another' });
  });

  it('should prevent dismissal during xKS switch validation and show success only after it completes', async () => {
    let complete: () => void = () => undefined;
    const onProjectChange = jest.fn<Promise<void>, [ProjectIdentity]>(
      () =>
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
    );
    render(
      <WorkingProjectProvider
        status="listing-unavailable"
        projects={[project, { name: 'another' }]}
        activeProject={project}
        onProjectChange={onProjectChange}
      >
        <WorkingProjectSelector manualProjectMode emptyListContent="No projects" />
      </WorkingProjectProvider>,
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(onProjectChange).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    complete();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByTestId('working-project-updated-notification')).toBeInTheDocument();
  });
});
