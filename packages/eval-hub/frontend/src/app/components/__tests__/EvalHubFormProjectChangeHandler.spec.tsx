import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  type ProjectIdentity,
  useWorkingProject,
  WorkingProjectProvider,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import WorkingProjectSelector from '@odh-dashboard/ui-core/components/projectSelector/WorkingProjectSelector';
import { evalHubEvaluationsRoute } from '~/app/utilities/routes';
import EvalHubCoreLoader from '~/app/components/EvalHubCoreLoader';
import EvalHubFormProjectChangeHandler from '~/app/components/EvalHubFormProjectChangeHandler';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('~/app/hooks/useNamespaceSelectorWithPersistence', () => ({
  useNamespaceSelectorWithPersistence: () => ({ namespaces: [], namespacesLoaded: false }),
}));
jest.mock('~/app/context/CollectionsContext', () => ({
  CollectionsContextProvider: ({ children }: React.PropsWithChildren) => children,
}));
jest.mock('@odh-dashboard/internal/concepts/projects/ProjectIconWithSize', () =>
  require('~/__tests__/unit/testUtils/mocks').mockProjectIconWithSizeModule(),
);
jest.mock('@odh-dashboard/internal/types', () =>
  require('~/__tests__/unit/testUtils/mocks').mockIconSizeModule(),
);

const projects = [{ name: 'project-a' }, { name: 'project-b' }];
let context: ReturnType<typeof useWorkingProject>;
let location: ReturnType<typeof useLocation>;
let navigate: ReturnType<typeof useNavigate>;

const Observer: React.FC = () => {
  context = useWorkingProject();
  location = useLocation();
  navigate = useNavigate();
  return <WorkingProjectSelector emptyListContent={<div>No projects</div>} />;
};

const Form: React.FC<{ onDiscard: () => void }> = ({ onDiscard }) => {
  const [value, setValue] = React.useState('');
  return (
    <>
      <EvalHubFormProjectChangeHandler isDirty={value !== ''} onDiscard={onDiscard} />
      <input
        data-testid="form-input"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
    </>
  );
};

const StatefulProvider: React.FC<React.PropsWithChildren<{ onSelection: () => Promise<void> }>> = ({
  children,
  onSelection,
}) => {
  const [activeProject, setActiveProject] = React.useState<ProjectIdentity>(projects[0]);
  const selectProject = React.useCallback(
    async (project: ProjectIdentity) => {
      await onSelection();
      setActiveProject(project);
    },
    [onSelection],
  );
  return (
    <WorkingProjectProvider
      projects={projects}
      activeProject={activeProject}
      onProjectChange={selectProject}
    >
      {children}
    </WorkingProjectProvider>
  );
};

const renderWorkflow = (onSelection = jest.fn(() => Promise.resolve())) => {
  const onDiscard = jest.fn();
  render(
    <MemoryRouter
      initialEntries={[
        {
          pathname: '/evaluation/project-a/create/start',
          search: '?benchmarkId=old-benchmark',
          hash: '#configuration',
          state: { collectionId: 'old-collection' },
        },
      ]}
    >
      <StatefulProvider onSelection={onSelection}>
        <Observer />
        <Routes>
          <Route
            path="/evaluation"
            element={<EvalHubCoreLoader getInvalidRedirectPath={evalHubEvaluationsRoute} />}
          >
            <Route path=":namespace/create/start" element={<Form onDiscard={onDiscard} />} />
            <Route path=":namespace" element={<div data-testid="landing-page" />} />
          </Route>
          <Route path="/elsewhere" element={<div data-testid="other-page" />} />
        </Routes>
      </StatefulProvider>
    </MemoryRouter>,
  );
  return { onSelection, onDiscard };
};

const requestSwitch = async (expectConfirmation = true) => {
  fireEvent.click(screen.getByTestId('working-project-selector'));
  fireEvent.click(await screen.findByTestId('working-project-option-project-b'));
  fireEvent.click(screen.getByTestId('modal-submit-button'));
  if (expectConfirmation) {
    await screen.findByTestId('switch-project-modal');
  }
};

describe('EvalHubFormProjectChangeHandler', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
  });

  it('should switch a pristine form directly without confirmation', async () => {
    const { onSelection } = renderWorkflow();
    expect(context.hasProjectChangeHandler).toBe(false);
    await requestSwitch(false);
    await screen.findByTestId('landing-page');
    expect(screen.queryByTestId('switch-project-modal')).not.toBeInTheDocument();
    expect(onSelection).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe('/evaluation/project-b');
    expect(location.search).toBe('');
    expect(location.hash).toBe('');
    expect(location.state).toBeNull();
  });

  it('should remove protection when the user reverts all changes', () => {
    renderWorkflow();
    fireEvent.change(screen.getByTestId('form-input'), { target: { value: 'Edited' } });
    expect(context.hasProjectChangeHandler).toBe(true);
    fireEvent.change(screen.getByTestId('form-input'), { target: { value: '' } });
    expect(context.hasProjectChangeHandler).toBe(false);
  });

  it('should preserve the active project, URL and edited input when cancelled', async () => {
    const { onSelection, onDiscard } = renderWorkflow();
    fireEvent.change(screen.getByTestId('form-input'), { target: { value: 'Changed input' } });
    const originalLocation = location;
    await requestSwitch();
    fireEvent.click(screen.getByTestId('cancel-project-switch'));

    expect(context.activeProject?.name).toBe('project-a');
    expect(location).toEqual(originalLocation);
    expect(screen.getByTestId('form-input')).toHaveValue('Changed input');
    expect(onSelection).not.toHaveBeenCalled();
    expect(onDiscard).not.toHaveBeenCalled();
  });

  it('should switch projects and discard old route state when confirmed', async () => {
    const { onSelection } = renderWorkflow();
    fireEvent.change(screen.getByTestId('form-input'), { target: { value: 'Edited' } });
    await requestSwitch();
    fireEvent.click(screen.getByTestId('confirm-project-switch'));

    await waitFor(() => expect(screen.getByTestId('landing-page')).toBeInTheDocument());
    expect(context.activeProject?.name).toBe('project-b');
    expect(onSelection).toHaveBeenCalledTimes(1);
    expect(location.pathname).toBe('/evaluation/project-b');
    expect(location.search).toBe('');
    expect(location.hash).toBe('');
    expect(location.state).toBeNull();
    expect(screen.queryByTestId('form-input')).not.toBeInTheDocument();
    expect(context.hasProjectChangeHandler).toBe(false);
    expect(context.pendingProjectChange).toBeUndefined();
  });

  it('should not redirect or run discard cleanup if selection resolves after the form unmounts', async () => {
    let finishSelection!: () => void;
    const selection = new Promise<void>((resolve) => {
      finishSelection = resolve;
    });
    const { onDiscard } = renderWorkflow(jest.fn(() => selection));
    fireEvent.change(screen.getByTestId('form-input'), { target: { value: 'Edited' } });
    await requestSwitch();
    fireEvent.click(screen.getByTestId('confirm-project-switch'));
    await act(async () => navigate('/elsewhere'));
    expect(context.hasProjectChangeHandler).toBe(false);

    await act(async () => finishSelection());

    expect(screen.getByTestId('other-page')).toBeInTheDocument();
    expect(location.pathname).toBe('/elsewhere');
    expect(context.activeProject?.name).toBe('project-b');
    expect(context.pendingProjectChange).toBeUndefined();
    expect(onDiscard).not.toHaveBeenCalled();
  });
});
