import * as React from 'react';
import { render, act, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { PREFERRED_NAMESPACE_STORAGE_KEY } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import { KnownLabels, type ProjectKind } from '@odh-dashboard/k8s-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { BrowserStorageContextProvider } from '@odh-dashboard/ui-core/hooks/useBrowserStorage';
import { DashboardNamespaceContext } from '../DashboardNamespaceContext';
import RhaiiProjectSelector from '../../components/RhaiiProjectSelector';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

const mockFetchNamespaces = jest.fn<Promise<ProjectKind[]>, [AbortSignal?]>();
const mockFetchNamespaceByName = jest.fn<Promise<ProjectKind>, [string, AbortSignal?]>();
class MockNamespaceListUnavailableError extends Error {
  constructor(readonly projects?: ProjectKind[]) {
    super('Namespace listing is partial');
  }
}
class MockProjectTerminatingError extends Error {}
class MockProjectAccessDeniedError extends Error {
  constructor() {
    super('No access to that project, or it does not exist.');
  }
}
jest.mock('../fetchNamespaces', () => ({
  __esModule: true,
  default: (...args: [AbortSignal?]) => mockFetchNamespaces(...args),
  fetchNamespaceByName: (...args: [string, AbortSignal?]) => mockFetchNamespaceByName(...args),
  NamespaceListUnavailableError: MockNamespaceListUnavailableError,
  ProjectAccessDeniedError: MockProjectAccessDeniedError,
  ProjectTerminatingError: MockProjectTerminatingError,
  FETCH_TIMEOUT_MS: 30_000,
}));

// eslint-disable-next-line @typescript-eslint/no-require-imports
const ProjectProvider = require('../ProjectsContextProvider').default as React.FC<{
  children: React.ReactNode;
}>;

const ProjectsContextProvider: React.FC<React.PropsWithChildren> = ({ children }) => (
  <BrowserStorageContextProvider>
    <ProjectProvider>{children}</ProjectProvider>
  </BrowserStorageContextProvider>
);

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  mockUseIsAreaAvailable.mockReturnValue({
    status: true,
  } as ReturnType<typeof useIsAreaAvailable>);
  jest.useFakeTimers();
  mockFetchNamespaces.mockResolvedValue([]);
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: false,
    json: async () => undefined,
  });
});

const project = (name: string): ProjectKind => ({
  apiVersion: 'v1',
  kind: 'Namespace',
  metadata: { name },
  status: { phase: 'Active' },
});

const Consumer: React.FC = () => {
  const {
    projects,
    modelServingProjects,
    deploymentTargetProjects,
    preferredProject,
    getProjectDeploymentActions,
  } = React.useContext(ProjectsContext);
  const working = useWorkingProject();
  return (
    <>
      <div data-testid="source-status">{working.status}</div>
      <div data-testid="known-projects">
        {projects.map(({ metadata }) => metadata.name).join(',')}
      </div>
      <div data-testid="serving-projects">
        {modelServingProjects.map(({ metadata }) => metadata.name).join(',')}
      </div>
      <div data-testid="deploy-targets">
        {(deploymentTargetProjects ?? []).map(({ metadata }) => metadata.name).join(',')}
      </div>
      <div data-testid="selector-projects">
        {working.projects.map(({ name }) => name).join(',')}
      </div>
      <div data-testid="working-project">{working.activeProject?.name ?? 'none'}</div>
      <div data-testid="allowed-actions">
        {JSON.stringify(getProjectDeploymentActions?.('allowed') ?? null)}
      </div>
      <div data-testid="route-project">{preferredProject?.metadata.name ?? 'none'}</div>
      <button onClick={() => working.selectProject({ name: 'allowed' })}>Select allowed</button>
      <button
        onClick={() =>
          void Promise.resolve(working.selectProject({ name: 'allowed' })).catch(() => undefined)
        }
      >
        Try allowed
      </button>
      <button onClick={() => working.selectProject({ name: 'denied' })}>Select denied</button>
      <button
        onClick={() => {
          const controller = new AbortController();
          void working.rememberProject?.('allowed', controller.signal);
        }}
      >
        Add allowed
      </button>
    </>
  );
};

describe('RHAII working project provider integration', () => {
  const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
    HTMLElement.prototype,
    'scrollIntoView',
  );
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: jest.fn(),
    });
  });
  afterAll(() => {
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
    } else {
      delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });
  beforeEach(() => jest.useRealTimers());

  it('should expose listed projects to both masthead and route consumers', async () => {
    mockFetchNamespaces.mockResolvedValue([project('allowed')]);
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
    fireEvent.click(screen.getByText('Select allowed'));
    expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
  });

  it('should use normal list-backed selection without manual lookup when listing succeeds', async () => {
    const user = userEvent.setup();
    mockFetchNamespaces.mockResolvedValue([project('allowed'), project('another')]);
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('another'));
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add project' })).not.toBeInTheDocument();
    expect(screen.queryByTestId('manual-project-name')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Project type' }));
    await user.click(await screen.findByRole('option', { name: /All projects/ }));
    await waitFor(() =>
      expect(screen.getByTestId('working-project-option-another')).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() =>
      expect(screen.getByTestId('working-project-selector')).toHaveTextContent('Project: another'),
    );
    expect(screen.getByTestId('working-project')).toHaveTextContent('another');
    expect(screen.getByTestId('route-project')).toHaveTextContent('another');
    expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
      'another',
    );
    expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
    expect(localStorage.getItem('rhaii-recent-namespaces')).toBeNull();
    expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
  });

  it('should default to AI projects, show AI badges and allow switching to all projects', async () => {
    const user = userEvent.setup();
    const aiProject = project('ai-project');
    aiProject.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
    mockFetchNamespaces.mockResolvedValue([aiProject, project('standard-project')]);
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('ai-project'),
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));

    expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
      'AI projects only',
    );
    expect(
      within(screen.getByTestId('working-project-option-ai-project')).getByTestId(
        'ai-project-label',
      ),
    ).toHaveTextContent('AI');
    expect(
      within(
        within(screen.getByTestId('working-project-option-ai-project')).getByTestId(
          'ai-project-label',
        ),
      ).getByRole('img', { hidden: true }),
    ).toHaveAttribute('aria-hidden', 'true');
    expect(screen.queryByTestId('working-project-option-standard-project')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Project type' }));
    await user.click(await screen.findByRole('option', { name: /All projects/ }));
    await waitFor(() =>
      expect(screen.getByTestId('working-project-option-standard-project')).toBeInTheDocument(),
    );
    expect(
      within(screen.getByTestId('working-project-option-standard-project')).queryByTestId(
        'ai-project-label',
      ),
    ).not.toBeInTheDocument();

    await user.click(screen.getByTestId('working-project-option-ai-project'));
    expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(
      within(screen.getByTestId('working-project-selector')).getByTestId('ai-project-label'),
    ).toBeInTheDocument();
  });

  it('should distinguish forbidden listing from empty listing and allow only validated additions', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockImplementation(async (name) => {
      if (name === 'allowed') return project('allowed');
      throw new Error('No access');
    });
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable'),
    );
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
    fireEvent.click(screen.getByText('Select denied'));
    expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Add allowed'));
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'));
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
    expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
      'allowed',
    );
    expect(mockFetchNamespaceByName).toHaveBeenCalledTimes(1);
  });

  it('should select the first manually added project and announce it through the xKS selector', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    const trigger = screen.getByTestId('working-project-selector');
    await waitFor(() => expect(trigger).toHaveTextContent('No projects'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    fireEvent.change(screen.getByTestId('manual-project-name'), {
      target: { value: 'allowed' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
    fireEvent.click(screen.getByTestId('modal-submit-button'));
    await waitFor(() => expect(trigger).toHaveTextContent('Project: allowed'));
    expect(screen.getByTestId('working-project-updated-notification')).toHaveTextContent(
      "You're now working in allowed.",
    );
    expect(screen.getByTestId('project-added-notification')).toHaveTextContent(
      '“allowed” is now available in the project selector.',
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
    fireEvent.click(
      within(screen.getByTestId('working-project-updated-notification')).getByRole('button'),
    );
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    expect(screen.getByTestId('project-added-notification')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('project-added-notification')).getByRole('button'));
    expect(screen.queryByTestId('project-added-notification')).not.toBeInTheDocument();

    mockFetchNamespaceByName.mockResolvedValue(project('another'));
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
    fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: 'another' } });
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
    fireEvent.click(screen.getByTestId('modal-submit-button'));
    await waitFor(() =>
      expect(screen.getByTestId('project-added-notification')).toHaveTextContent(
        '“another” is now available in the project selector.',
      ),
    );
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    expect(trigger).toHaveTextContent('Project: allowed');
  });

  it('should not switch the working project when another project is added', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const RememberConsumer: React.FC = () => {
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <RememberConsumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(remember).toBeDefined());
    await act(async () => remember?.('allowed', new AbortController().signal));
    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'));
    mockFetchNamespaceByName.mockResolvedValue(project('another'));
    await act(async () => remember?.('another', new AbortController().signal));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('another');
    expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
  });

  it('should not report a superseded denial as current', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const RememberConsumer: React.FC = () => {
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <RememberConsumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(remember).toBeDefined());
    let denyOlder: () => void = () => undefined;
    mockFetchNamespaceByName.mockReturnValueOnce(
      new Promise((_, reject) => {
        denyOlder = () => reject(new MockProjectAccessDeniedError());
      }),
    );
    mockFetchNamespaceByName.mockResolvedValueOnce(project('team-a'));
    let older: Promise<void> = Promise.resolve();
    act(() => {
      older = remember?.('team-a', new AbortController().signal) ?? Promise.resolve();
    });
    await act(async () => remember?.('team-a', new AbortController().signal));
    await act(async () => {
      denyOlder();
      await expect(older).rejects.toMatchObject({ name: 'AbortError' });
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('team-a');
  });

  it('should not make an added project the working one when the selector already offers one', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('listed'), { actionsUnverified: true, canView: false }),
      ]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('added'));
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const RememberConsumer: React.FC = () => {
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <RememberConsumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('selector-projects')).toHaveTextContent('listed'),
    );
    await act(async () => remember?.('added', new AbortController().signal));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('added');
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
  });

  it('should restore a persisted preferred project after validating access when listing is unavailable', async () => {
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('allowed'));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    let resolveLookup: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockReturnValue(
      new Promise<ProjectKind>((resolve) => {
        resolveLookup = resolve;
      }),
    );

    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );

    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', expect.any(AbortSignal)),
    );
    expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable');
    expect(screen.getByTestId('known-projects')).toBeEmptyDOMElement();
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');

    await act(async () => resolveLookup(project('allowed')));

    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed');
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
    expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
      'allowed',
    );
  });

  it.each([
    { source: 'stored', ai: true },
    { source: 'stored', ai: false },
    { source: 'storage', ai: true },
    { source: 'storage', ai: false },
  ])(
    'should use validated AI classification ($ai) for a $source selection',
    async ({ source, ai }) => {
      const aiProject = project('allowed');
      aiProject.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
      mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
      const validatedProject = ai ? aiProject : project('allowed');
      mockFetchNamespaceByName.mockResolvedValue(validatedProject);
      if (source === 'stored') {
        localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('allowed'));
      }
      render(
        <ProjectsContextProvider>
          <RhaiiProjectSelector />
          <Consumer />
        </ProjectsContextProvider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable'),
      );
      if (source === 'storage') {
        // First publish the full resource, then ensure cross-tab validation does not strip it.
        mockFetchNamespaceByName.mockResolvedValueOnce(aiProject);
        fireEvent.click(screen.getByText('Add allowed'));
        await waitFor(() =>
          expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'),
        );
        localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('allowed'));
        await act(async () => {
          fireEvent(
            window,
            new StorageEvent('storage', {
              key: PREFERRED_NAMESPACE_STORAGE_KEY,
              newValue: JSON.stringify('allowed'),
              storageArea: localStorage,
            }),
          );
        });
        await waitFor(() => expect(mockFetchNamespaceByName).toHaveBeenCalledTimes(2));
      }
      await waitFor(() =>
        expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'),
      );
      const badge = within(screen.getByTestId('working-project-selector')).queryByTestId(
        'ai-project-label',
      );
      if (ai) {
        expect(badge).toBeInTheDocument();
      } else {
        expect(badge).not.toBeInTheDocument();
      }
      fireEvent.click(screen.getByTestId('working-project-selector'));
      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        ai ? 'AI projects only' : 'All projects',
      );
      expect(screen.getByTestId('working-project-option-allowed')).toBeInTheDocument();
    },
  );

  it('should not activate a stored project when access has been revoked', async () => {
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('allowed'));
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['allowed']));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    let rejectLookup: (error: Error) => void = () => undefined;
    const lookup = new Promise<ProjectKind>((_resolve, reject) => {
      rejectLookup = reject;
    });
    mockFetchNamespaceByName.mockReturnValue(lookup);
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable'),
    );
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', expect.any(AbortSignal)),
    );
    await act(async () => {
      rejectLookup(new Error('No access'));
      await lookup.catch(() => undefined);
    });
    expect(screen.getByTestId('known-projects')).toBeEmptyDOMElement();
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
  });

  it('should preserve selection and storage on denied switch and notify only after a successful retry', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockImplementation(async (name) => project(name));
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const Setup: React.FC = () => {
      remember = useWorkingProject().rememberProject;
      return (
        <>
          <RhaiiProjectSelector />
          <Consumer />
        </>
      );
    };
    render(
      <ProjectsContextProvider>
        <Setup />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(remember).toBeDefined());
    await act(async () => remember?.('allowed', new AbortController().signal));
    await act(async () => remember?.('another', new AbortController().signal));
    mockFetchNamespaceByName.mockRejectedValueOnce(
      new Error('No access to that project, or it does not exist.'),
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent('All projects');
    expect(screen.getByRole('radio', { name: /allowed/ })).toBeChecked();
    fireEvent.click(screen.getByTestId('working-project-option-another'));
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByTestId('error-message-alert')).toHaveTextContent('No access'),
    );
    expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
    expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
      'allowed',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('another'));
    expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
      'another',
    );
    expect(screen.getByTestId('working-project-updated-notification')).toHaveTextContent(
      "You're now working in another.",
    );
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('should distinguish an empty list and an infrastructure error', async () => {
    const view = render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('empty-list'),
    );
    view.unmount();
    mockFetchNamespaces.mockRejectedValue(new Error('service unavailable'));
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('project-source-error'),
    );
    expect(screen.getByTestId('known-projects')).toHaveTextContent('');
  });

  it('should show discovered projects from a partial listing and keep manual entry', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('allowed'), project('another')]),
    );
    // Selecting in a partial listing re-validates the project, as manual entry does.
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,another'),
    );
    expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable');
    fireEvent.click(screen.getByText('Select allowed'));
    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'));
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', undefined);
  });

  it('should offer only projects with deploy access as deployment targets', async () => {
    mockFetchNamespaces.mockResolvedValue([
      { ...project('allowed'), canDeploy: true },
      { ...project('another'), canDeploy: false },
      project('legacy'),
    ] as ProjectKind[]);
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,another,legacy'),
    );
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed,legacy');
    // View-only projects stay available for browsing deployments.
    expect(screen.getByTestId('serving-projects')).toHaveTextContent('allowed,another,legacy');
  });

  it('should offer every project for selection, watch only viewable ones and keep a create-only one as a target', async () => {
    mockFetchNamespaces.mockResolvedValue([
      { ...project('allowed'), canView: true, canDeploy: true, canEdit: false, canDelete: true },
      { ...project('create-only'), canView: false, canDeploy: true },
      project('legacy'),
    ] as ProjectKind[]);
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,create-only,legacy'),
    );
    expect(screen.getByTestId('serving-projects')).toHaveTextContent('allowed,legacy');
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed,create-only,legacy');
    expect(screen.getByTestId('allowed-actions')).toHaveTextContent(
      JSON.stringify({
        canView: true,
        canEdit: false,
        canStartStop: true,
        canDelete: true,
        canCreateTokenAuth: true,
        canManageTokenAuth: true,
      }),
    );
  });

  it('should offer unverified projects for selection only, and watch one once a lookup confirms it', async () => {
    // What a lister gets when discovery is unavailable.
    const unverified = {
      canView: false,
      canDeploy: false,
      canEdit: false,
      canStartStop: false,
      canDelete: false,
      canCreateTokenAuth: false,
      canManageTokenAuth: false,
      actionsUnverified: true,
    };
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), unverified),
        Object.assign(project('another'), unverified),
      ]),
    );
    mockFetchNamespaceByName.mockResolvedValue(
      Object.assign(project('allowed'), {
        canView: true,
        canDeploy: true,
        canEdit: false,
        canStartStop: true,
        canDelete: false,
        canCreateTokenAuth: false,
        canManageTokenAuth: false,
      }),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('selector-projects')).toHaveTextContent('allowed,another'),
    );
    expect(screen.getByTestId('known-projects')).toBeEmptyDOMElement();
    expect(screen.getByTestId('serving-projects')).toBeEmptyDOMElement();
    expect(screen.getByTestId('deploy-targets')).toBeEmptyDOMElement();
    expect(screen.getByTestId('allowed-actions')).toHaveTextContent(
      JSON.stringify({
        canView: false,
        canEdit: false,
        canStartStop: false,
        canDelete: false,
        canCreateTokenAuth: false,
        canManageTokenAuth: false,
      }),
    );

    fireEvent.click(screen.getByText('Try allowed'));
    await waitFor(() =>
      expect(screen.getByTestId('serving-projects')).toHaveTextContent('allowed'),
    );
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', undefined);
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed');
    expect(screen.getByTestId('selector-projects')).toHaveTextContent('allowed,another');
    expect(screen.getByTestId('allowed-actions')).toHaveTextContent(
      JSON.stringify({
        canView: true,
        canEdit: false,
        canStartStop: true,
        canDelete: false,
        canCreateTokenAuth: false,
        canManageTokenAuth: false,
      }),
    );
  });

  it('should report no deployment actions for a project without discovery data', async () => {
    mockFetchNamespaces.mockResolvedValue([project('allowed')]);
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
    expect(screen.getByTestId('allowed-actions')).toHaveTextContent('null');
  });

  it('should stop offering a cached project once a lookup denies it', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { canDeploy: true }),
        Object.assign(project('another'), { canDeploy: true }),
      ]),
    );
    mockFetchNamespaceByName.mockRejectedValue(new MockProjectAccessDeniedError());
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed,another'),
    );
    fireEvent.click(screen.getByText('Try allowed'));
    await waitFor(() => expect(screen.getByTestId('deploy-targets')).toHaveTextContent('another'));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('another');
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('allowed');
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
    // A denied project gets no action, not the "unknown, so allowed" default.
    expect(screen.getByTestId('allowed-actions')).toHaveTextContent(
      JSON.stringify({
        canView: false,
        canEdit: false,
        canStartStop: false,
        canDelete: false,
        canCreateTokenAuth: false,
        canManageTokenAuth: false,
      }),
    );

    // Entering it again, once a lookup allows it, restores what that lookup reports.
    mockFetchNamespaceByName.mockResolvedValue(
      Object.assign(project('allowed'), { canDeploy: true, canEdit: true }),
    );
    fireEvent.click(screen.getByText('Add allowed'));
    await waitFor(() =>
      expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed,another'),
    );
    expect(screen.getByTestId('allowed-actions')).not.toHaveTextContent('"canEdit":false');
  });

  it('should not restore a project when an older lookup succeeds after a newer denial', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { canDeploy: true }),
        Object.assign(project('another'), { canDeploy: true }),
      ]),
    );
    let resolveOlder: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName
      .mockImplementationOnce(
        () =>
          new Promise<ProjectKind>((resolve) => {
            resolveOlder = resolve;
          }),
      )
      .mockRejectedValueOnce(new MockProjectAccessDeniedError());
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed,another'),
    );
    fireEvent.click(screen.getByText('Try allowed'));
    fireEvent.click(screen.getByText('Try allowed'));
    await waitFor(() => expect(screen.getByTestId('deploy-targets')).toHaveTextContent('another'));
    await act(async () => {
      resolveOlder(Object.assign(project('allowed'), { canDeploy: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('allowed');
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
  });

  it('should not let a recent-project restoration undo a newer denial', async () => {
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['allowed']));
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { canDeploy: true }),
        Object.assign(project('another'), { canDeploy: true }),
      ]),
    );
    let resolveRestoration: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName
      .mockImplementationOnce(
        () =>
          new Promise<ProjectKind>((resolve) => {
            resolveRestoration = resolve;
          }),
      )
      .mockRejectedValueOnce(new MockProjectAccessDeniedError());
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', expect.any(AbortSignal)),
    );
    fireEvent.click(screen.getByText('Try allowed'));
    await waitFor(() =>
      expect(screen.getByTestId('deploy-targets')).toHaveTextContent(/^another$/),
    );
    await act(async () => {
      resolveRestoration(Object.assign(project('allowed'), { canDeploy: true }));
      await Promise.resolve();
    });
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent(/^another$/);
  });

  it('should keep a cached project when a lookup fails without a decision', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { canDeploy: true }),
      ]),
    );
    mockFetchNamespaceByName.mockRejectedValue(new Error('Unable to search for projects.'));
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed'));
    fireEvent.click(screen.getByText('Try allowed'));
    await waitFor(() => expect(mockFetchNamespaceByName).toHaveBeenCalled());
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed');
  });

  it('should look names listed after a discovery failure up by name without the unified selector', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    const unverified = { canView: false, canDeploy: false, actionsUnverified: true };
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), unverified),
        Object.assign(project('denied'), unverified),
      ]),
    );
    mockFetchNamespaceByName.mockImplementation((name) =>
      name === 'allowed'
        ? Promise.resolve(Object.assign(project('allowed'), { canView: true, canDeploy: true }))
        : Promise.reject(new MockProjectAccessDeniedError()),
    );
    const Loaded: React.FC = () => {
      const { loaded } = React.useContext(ProjectsContext);
      return <div data-testid="loaded">{String(loaded)}</div>;
    };
    render(
      <ProjectsContextProvider>
        <Consumer />
        <Loaded />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('denied');
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('allowed');
    expect(screen.getByTestId('loaded')).toHaveTextContent('true');
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('allowed', expect.any(AbortSignal));
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('denied', expect.any(AbortSignal));
  });

  it('should not report the page loaded while the listed names are being looked up', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { actionsUnverified: true, canView: false }),
      ]),
    );
    let resolveLookup: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve;
      }),
    );
    const Loaded: React.FC = () => {
      const { loaded } = React.useContext(ProjectsContext);
      return <div data-testid="loaded">{String(loaded)}</div>;
    };
    render(
      <ProjectsContextProvider>
        <Loaded />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(mockFetchNamespaceByName).toHaveBeenCalled());
    expect(screen.getByTestId('loaded')).toHaveTextContent('false');
    await act(async () => resolveLookup(Object.assign(project('allowed'), { canView: true })));
    await waitFor(() => expect(screen.getByTestId('loaded')).toHaveTextContent('true'));
  });

  it('should stop waiting for slow lookups after the fetch timeout and add them later', async () => {
    jest.useFakeTimers();
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), { actionsUnverified: true, canView: false }),
      ]),
    );
    let resolveLookup: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve;
      }),
    );
    const Loaded: React.FC = () => {
      const { loaded } = React.useContext(ProjectsContext);
      return <div data-testid="loaded">{String(loaded)}</div>;
    };
    render(
      <ProjectsContextProvider>
        <Consumer />
        <Loaded />
      </ProjectsContextProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockFetchNamespaceByName).toHaveBeenCalled();
    expect(screen.getByTestId('loaded')).toHaveTextContent('false');
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(screen.getByTestId('loaded')).toHaveTextContent('true');
    expect(screen.getByTestId('known-projects')).toBeEmptyDOMElement();
    await act(async () => resolveLookup(Object.assign(project('allowed'), { canView: true })));
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
  });

  it('should restore the stored project when its lookup finishes after the page loaded', async () => {
    jest.useFakeTimers();
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('team-a'));
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('team-b'), { canView: true, canDeploy: true }),
      ]),
    );
    let resolveLookup: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockReturnValue(
      new Promise((resolve) => {
        resolveLookup = resolve;
      }),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('team-b');
    expect(screen.getByTestId('route-project')).toHaveTextContent('none');
    await act(async () =>
      resolveLookup(Object.assign(project('team-a'), { canView: true, canDeploy: true })),
    );
    await waitFor(() => expect(screen.getByTestId('route-project')).toHaveTextContent('team-a'));
  });

  it('should look every listed name up at once while workers are free', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    const unverified = (name: string) =>
      Object.assign(project(name), { actionsUnverified: true, canView: false });
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError(['slow-1', 'slow-2'].map(unverified)),
    );
    // Lookups that never settle keep every worker busy.
    mockFetchNamespaceByName.mockImplementation(
      () =>
        new Promise(() => {
          // never settles
        }),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('slow-2', expect.any(AbortSignal)),
    );
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('slow-1', expect.any(AbortSignal));
  });

  it('should free a stalled lookup after its deadline so later names are looked up', async () => {
    jest.useFakeTimers();
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    const unverified = (name: string) =>
      Object.assign(project(name), { actionsUnverified: true, canView: false });
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError(
        ['stall-1', 'stall-2', 'stall-3', 'stall-4', 'works'].map(unverified),
      ),
    );
    mockFetchNamespaceByName.mockImplementation((name, signal) =>
      name === 'works'
        ? Promise.resolve(Object.assign(project('works'), { canView: true }))
        : new Promise((_, reject) => {
            signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            );
          }),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    expect(mockFetchNamespaceByName).not.toHaveBeenCalledWith('works', expect.anything());
    await act(async () => {
      jest.advanceTimersByTime(45_000);
    });
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('works'));
  });

  it('should look the stored project up after a discovery failure that listed nothing', async () => {
    // The usual xKS case: the fallback list is forbidden, so nothing is listed.
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('allowed'));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    mockFetchNamespaceByName.mockResolvedValue(
      Object.assign(project('allowed'), { canView: true, canDeploy: true }),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'));
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
  });

  it('should drop a denied project from the recent list and keep that list short', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    const stored = Array.from({ length: 15 }, (_, i) => `recent-${i}`);
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(stored));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    mockFetchNamespaceByName.mockImplementation((name) =>
      name === 'recent-0'
        ? Promise.reject(new MockProjectAccessDeniedError())
        : Promise.resolve(Object.assign(project(name), { canView: true, canDeploy: true })),
    );
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('recent-1'));
    // Only the ten most recent names are looked up.
    expect(mockFetchNamespaceByName).not.toHaveBeenCalledWith('recent-10', expect.anything());
    const recent: unknown = JSON.parse(localStorage.getItem('rhaii-recent-namespaces') ?? '[]');
    expect(recent).toEqual(stored.slice(1, 10));
  });

  it('should look up a name a later poll lists while the listing stays partial', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(mockFetchNamespaces).toHaveBeenCalled());

    // A later poll's outage fallback lists team-b without actions, next to
    // the project it was waiting for.
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('created'), { canView: true }),
        Object.assign(project('team-b'), { actionsUnverified: true, canView: false }),
      ]),
    );
    mockFetchNamespaceByName.mockImplementation((name) =>
      Promise.resolve(Object.assign(project(name), { canView: true })),
    );
    await act(async () => {
      await waitForProject('created');
    });
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('team-b', expect.any(AbortSignal)),
    );
    await waitFor(() => expect(screen.getByTestId('known-projects')).toHaveTextContent('team-b'));
  });

  it('should keep reporting loaded when a later poll turns the listing partial', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['allowed']));
    mockFetchNamespaces.mockResolvedValue([project('allowed')]);
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const loadedStates: boolean[] = [];
    const Watcher: React.FC = () => {
      const ctx = React.useContext(ProjectsContext);
      waitForProject = ctx.waitForProject;
      loadedStates.push(ctx.loaded);
      return null;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(loadedStates.at(-1)).toBe(true));
    const firstLoaded = loadedStates.indexOf(true);

    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('allowed'), project('created')]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('created'));
    await act(async () => {
      await waitForProject('created');
    });
    expect(loadedStates.slice(firstLoaded)).not.toContain(false);
  });

  it.each([
    ['a partial', true],
    ['a complete', false],
  ])(
    'should not restore the awaited project when a newer lookup denies it during %s listing',
    async (_label, partialListing) => {
      const teamA = Object.assign(project('team-a'), { canView: true, canDeploy: true });
      mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
      let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
      let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
      const Watcher: React.FC = () => {
        waitForProject = React.useContext(ProjectsContext).waitForProject;
        remember = useWorkingProject().rememberProject;
        return <Consumer />;
      };
      const view = render(
        <ProjectsContextProvider>
          <Watcher />
        </ProjectsContextProvider>,
      );
      await waitFor(() => expect(remember).toBeDefined());

      let finishListing: () => void = () => undefined;
      mockFetchNamespaces.mockImplementation(
        () =>
          new Promise((resolve, reject) => {
            finishListing = () =>
              partialListing
                ? reject(new MockNamespaceListUnavailableError([teamA]))
                : resolve([teamA]);
          }),
      );
      mockFetchNamespaceByName.mockRejectedValue(new MockProjectAccessDeniedError());
      act(() => {
        void waitForProject('team-a').catch(() => undefined);
      });
      await waitFor(() => expect(mockFetchNamespaces).toHaveBeenCalledTimes(2));
      // The listing was requested before the denial, and answers after it.
      await act(async () => {
        await remember?.('team-a', new AbortController().signal).catch(() => undefined);
      });
      await act(async () => {
        finishListing();
        await Promise.resolve();
      });
      expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('team-a');
      expect(screen.getByTestId('known-projects')).not.toHaveTextContent('team-a');
      view.unmount();
    },
  );

  it('should let an in-flight lookup finish when the wait times out', async () => {
    jest.useFakeTimers();
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    let resolveLookup: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveLookup = resolve;
        }),
    );
    let settled: 'pending' | 'resolved' | 'rejected' = 'pending';
    act(() => {
      waitForProject('created').then(
        () => {
          settled = 'resolved';
        },
        () => {
          settled = 'rejected';
        },
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('created', expect.any(AbortSignal));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(settled).toBe('pending');
    await act(async () => {
      resolveLookup(Object.assign(project('created'), { canView: true, canDeploy: true }));
    });
    await waitFor(() => expect(settled).toBe('resolved'));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('created');
  });

  it('should abort a stalled in-flight lookup and reject the wait after its grace period', async () => {
    jest.useFakeTimers();
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await act(async () => {
      await Promise.resolve();
    });
    let lookupSignal: AbortSignal | undefined;
    mockFetchNamespaceByName.mockImplementation(
      (_name, signal) =>
        new Promise((_, reject) => {
          lookupSignal = signal;
          signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted.', 'AbortError')),
          );
        }),
    );
    let settled: 'pending' | 'resolved' | 'rejected' = 'pending';
    act(() => {
      waitForProject('created').then(
        () => {
          settled = 'resolved';
        },
        () => {
          settled = 'rejected';
        },
      );
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('created', expect.any(AbortSignal));
    await act(async () => {
      jest.advanceTimersByTime(30_000);
    });
    expect(settled).toBe('pending');
    await act(async () => {
      jest.advanceTimersByTime(15_000);
    });
    await waitFor(() => expect(settled).toBe('rejected'));
    expect(lookupSignal?.aborted).toBe(true);
  });

  it('should not let a search lookup drop a project from a later complete listing', async () => {
    mockFetchNamespaces.mockRejectedValueOnce(new MockNamespaceListUnavailableError([]));
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    let discover: ((name: string, signal: AbortSignal) => Promise<unknown>) | undefined;
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      discover = useWorkingProject().discoverProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).not.toHaveTextContent('loading'),
    );
    expect(discover).toBeDefined();

    const teamA = Object.assign(project('team-a'), { canView: true, canDeploy: true });
    const created = Object.assign(project('created'), { canView: true, canDeploy: true });
    let resolveListing: (value: ProjectKind[]) => void = () => undefined;
    mockFetchNamespaces.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveListing = resolve;
        }),
    );
    mockFetchNamespaceByName.mockResolvedValue(teamA);
    let waited: Promise<void> = Promise.resolve();
    act(() => {
      waited = waitForProject('created');
    });
    await waitFor(() => expect(mockFetchNamespaces).toHaveBeenCalledTimes(2));
    // A search finds team-a while the wait's listing is in flight.
    await act(async () => {
      await discover?.('team-a', new AbortController().signal);
    });
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('team-a');

    await act(async () => {
      resolveListing([teamA, created]);
      await waited;
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('created');
    expect(screen.getByTestId('known-projects')).toHaveTextContent('team-a');
  });

  it('should stop offering a cached project as a target once a lookup finds it terminating', async () => {
    const teamA = Object.assign(project('team-a'), { canView: true, canDeploy: true });
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([teamA]));
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const Watcher: React.FC = () => {
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('deploy-targets')).toHaveTextContent('team-a'));
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['team-a']));

    mockFetchNamespaceByName.mockRejectedValue(new MockProjectTerminatingError());
    await act(async () => {
      await remember?.('team-a', new AbortController().signal).catch(() => undefined);
    });
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('team-a');
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('team-a');
    // Not a denial: the recent entry stays.
    expect(localStorage.getItem('rhaii-recent-namespaces')).toContain('team-a');
  });

  it.each([
    { outcome: 'denied', error: () => new MockProjectAccessDeniedError() },
    { outcome: 'terminating', error: () => new MockProjectTerminatingError() },
  ])(
    'should clear the working project and its actions when a lookup finds it $outcome',
    async ({ error }) => {
      const allowed = Object.assign(project('allowed'), {
        canView: true,
        canDeploy: true,
        canEdit: true,
      });
      mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([allowed]));
      let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
      const Watcher: React.FC = () => {
        remember = useWorkingProject().rememberProject;
        return <Consumer />;
      };
      render(
        <ProjectsContextProvider>
          <Watcher />
        </ProjectsContextProvider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'),
      );
      // Selecting while the listing is partial looks the project up first.
      mockFetchNamespaceByName.mockResolvedValue(allowed);
      fireEvent.click(screen.getByText('Select allowed'));
      await waitFor(() =>
        expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'),
      );

      mockFetchNamespaceByName.mockRejectedValue(error());
      await act(async () => {
        await remember?.('allowed', new AbortController().signal).catch(() => undefined);
      });
      expect(screen.getByTestId('working-project')).toHaveTextContent('none');
      expect(screen.getByTestId('route-project')).toHaveTextContent('none');
      expect(JSON.parse(screen.getByTestId('allowed-actions').textContent)).toEqual({
        canView: false,
        canEdit: false,
        canStartStop: false,
        canDelete: false,
        canCreateTokenAuth: false,
        canManageTokenAuth: false,
      });
    },
  );

  it('should keep a denied name out of the selector when an outage listing brings it back', async () => {
    const unverified = (name: string) =>
      Object.assign(project(name), { actionsUnverified: true, canView: false });
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([unverified('team-a')]),
    );
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('selector-projects')).toHaveTextContent('team-a'),
    );
    mockFetchNamespaceByName.mockRejectedValue(new MockProjectAccessDeniedError());
    await act(async () => {
      await remember?.('team-a', new AbortController().signal).catch(() => undefined);
    });
    expect(screen.getByTestId('selector-projects')).not.toHaveTextContent('team-a');

    // The wait's outage listing names team-a again, unverified, next to the
    // created project.
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        unverified('team-a'),
        Object.assign(project('created'), { canView: true, canDeploy: true }),
      ]),
    );
    await act(async () => {
      await waitForProject('created');
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('created');
    expect(screen.getByTestId('selector-projects')).not.toHaveTextContent('team-a');
  });

  it('should not restore a project a newer lookup denied while the wait looked another up', async () => {
    const teamA = Object.assign(project('team-a'), { canView: true, canDeploy: true });
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([teamA]));
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    let remember: ((name: string, signal: AbortSignal) => Promise<void>) | undefined;
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      remember = useWorkingProject().rememberProject;
      return <Consumer />;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('deploy-targets')).toHaveTextContent('team-a'));

    let resolveCreated: (value: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockImplementation((name) =>
      name === 'created'
        ? new Promise((resolve) => {
            resolveCreated = resolve;
          })
        : Promise.reject(new MockProjectAccessDeniedError()),
    );
    let waited: Promise<void> = Promise.resolve();
    act(() => {
      waited = waitForProject('created');
    });
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('created', expect.any(AbortSignal)),
    );
    // Another lookup denies team-a while the wait is still looking created up.
    await act(async () => {
      await remember?.('team-a', new AbortController().signal).catch(() => undefined);
    });
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('team-a');

    await act(async () => {
      resolveCreated(Object.assign(project('created'), { canView: true, canDeploy: true }));
      await waited;
    });
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('created');
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('team-a');
  });

  it('should keep waiting while the created project is listed but Terminating', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const Watcher: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return null;
    };
    render(
      <ProjectsContextProvider>
        <Watcher />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() => expect(mockFetchNamespaces).toHaveBeenCalled());
    const terminating = project('created');
    terminating.status = { phase: 'Terminating' };
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([terminating]));
    mockFetchNamespaceByName.mockResolvedValue(project('created'));
    await act(async () => {
      await waitForProject('created');
    });
    // The Terminating entry did not end the wait: the lookup did.
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('created', expect.any(AbortSignal));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('created');
  });

  it('should not take back a loaded page when the dashboard namespace arrives late', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    // A lookup that fails (not a denial) leaves the name to look up again.
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['flaky']));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    mockFetchNamespaceByName.mockRejectedValue(new Error('lookup failed'));
    const loadedStates: boolean[] = [];
    const Watcher: React.FC = () => {
      loadedStates.push(React.useContext(ProjectsContext).loaded);
      return null;
    };
    let setNamespace: (ns: string) => void = () => undefined;
    const NamespaceHost: React.FC<React.PropsWithChildren> = ({ children }) => {
      const [ns, setNs] = React.useState('opendatahub');
      setNamespace = setNs;
      return (
        <DashboardNamespaceContext.Provider value={ns}>
          {children}
        </DashboardNamespaceContext.Provider>
      );
    };
    render(
      <NamespaceHost>
        <ProjectsContextProvider>
          <Watcher />
        </ProjectsContextProvider>
      </NamespaceHost>,
    );
    await waitFor(() => expect(loadedStates.at(-1)).toBe(true));
    const firstLoaded = loadedStates.indexOf(true);

    await act(async () => {
      setNamespace('rhaii-dashboard');
    });
    // The lookups run again, in the background.
    await waitFor(() => expect(mockFetchNamespaceByName).toHaveBeenCalledTimes(2));
    expect(loadedStates.slice(firstLoaded)).not.toContain(false);
  });

  it('should forget a stored preference a lookup denies', async () => {
    mockUseIsAreaAvailable.mockReturnValue({
      status: false,
    } as ReturnType<typeof useIsAreaAvailable>);
    localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify('gone'));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    mockFetchNamespaceByName.mockRejectedValue(new MockProjectAccessDeniedError());
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('gone', expect.any(AbortSignal)),
    );
    await waitFor(() =>
      expect(localStorage.getItem('mod-arch.namespace.lastUsed')).not.toContain('gone'),
    );
  });

  it('should keep the shared stored preference a lookup denies with the unified selector', async () => {
    localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify('gone'));
    localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['gone']));
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    mockFetchNamespaceByName.mockRejectedValue(new MockProjectAccessDeniedError());
    render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(mockFetchNamespaceByName).toHaveBeenCalledWith('gone', expect.any(AbortSignal)),
    );
    await waitFor(() => expect(localStorage.getItem('rhaii-recent-namespaces')).toBe('[]'));
    expect(localStorage.getItem('mod-arch.namespace.lastUsed')).toContain('gone');
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('gone');
  });

  it('should retain a missing explicit preference across reloads until the user selects a project', async () => {
    const storedPreference = JSON.stringify('temporarily-unavailable');
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, storedPreference);
    const aiProject = project('ai-project');
    aiProject.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
    mockFetchNamespaces.mockResolvedValue([aiProject, project('allowed')]);
    const tree = (
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>
    );
    const firstVisit = render(tree);
    await waitFor(() =>
      expect(screen.getByTestId('working-project')).toHaveTextContent('ai-project'),
    );
    expect(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY)).toBe(storedPreference);
    firstVisit.unmount();
    mockFetchNamespaces.mockResolvedValue([
      project('temporarily-unavailable'),
      aiProject,
      project('allowed'),
    ]);
    render(tree);
    await waitFor(() =>
      expect(screen.getByTestId('working-project')).toHaveTextContent('temporarily-unavailable'),
    );
    fireEvent.click(screen.getByText('Select allowed'));
    expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
    expect(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY)).toBe(JSON.stringify('allowed'));
  });

  it('should default to All projects when the listed fallback is non-AI', async () => {
    const user = userEvent.setup();
    mockFetchNamespaces.mockResolvedValue([project('standard-project')]);
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('standard-project'),
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent('All projects');
    await waitFor(() =>
      expect(screen.getByTestId('working-project-option-standard-project')).toBeInTheDocument(),
    );
    await user.click(screen.getByTestId('working-project-option-standard-project'));
    await user.click(screen.getByRole('button', { name: 'Select' }));
    await waitFor(() =>
      expect(screen.getByTestId('working-project-selector')).toHaveTextContent('standard-project'),
    );
  });

  it('should wait for listed data and preserve a later explicit selection through rerenders', async () => {
    let resolve: (value: ProjectKind[]) => void = () => undefined;
    mockFetchNamespaces.mockReturnValue(
      new Promise((complete) => {
        resolve = complete;
      }),
    );
    const tree = () => (
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>
    );
    const { rerender } = render(tree());
    expect(screen.getByTestId('source-status')).toHaveTextContent('loading');
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
    const ai = project('ai-project');
    ai.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
    await act(async () => resolve([ai, project('allowed')]));
    expect(screen.getByTestId('working-project')).toHaveTextContent('ai-project');
    fireEvent.click(screen.getByText('Select allowed'));
    rerender(tree());
    expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
    expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
  });

  it('should restore recent namespaces and prune confirmed revoked entries without selecting them or repeating lookups', async () => {
    const recent = JSON.stringify(['allowed', 'another', 'revoked']);
    localStorage.setItem('rhaii-recent-namespaces', recent);
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockImplementation(async (name) => {
      if (name === 'revoked') {
        throw new MockProjectAccessDeniedError();
      }
      return project(name);
    });
    const view = render(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,another'),
    );
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
    expect(screen.getByTestId('route-project')).toHaveTextContent('none');
    expect(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY)).toBeNull();
    await waitFor(() =>
      expect(localStorage.getItem('rhaii-recent-namespaces')).toBe(
        JSON.stringify(['allowed', 'another']),
      ),
    );
    expect(mockFetchNamespaceByName).toHaveBeenCalledTimes(3);

    view.rerender(
      <ProjectsContextProvider>
        <Consumer />
      </ProjectsContextProvider>,
    );
    fireEvent.click(screen.getByText('Select allowed'));
    await waitFor(() => expect(screen.getByTestId('working-project')).toHaveTextContent('allowed'));
    // Switching still revalidates access, but does not repeat recent-entry restoration.
    expect(mockFetchNamespaceByName).toHaveBeenCalledTimes(4);
    expect(localStorage.getItem('rhaii-recent-namespaces')).toBe(
      JSON.stringify(['allowed', 'another']),
    );
  });

  it('should reuse the request-project empty state when listing succeeds without available projects', async () => {
    const user = userEvent.setup();
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('empty-list'),
    );
    const trigger = screen.getByTestId('working-project-selector');
    await user.click(trigger);
    const dialog = screen.getByRole('dialog', { name: 'Project selector' });
    expect(
      within(dialog).getByRole('heading', { name: 'Start by requesting a project' }),
    ).toBeVisible();
    expect(within(dialog).getByRole('img', { name: 'no projects' })).toBeVisible();
    expect(within(dialog).getByTestId('projects-empty-body-text')).toHaveTextContent(
      'To request a project, contact your administrator.',
    );
    expect(
      within(dialog).queryByRole('button', { name: 'Create project' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Add project' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    await user.click(trigger);
    await user.click(screen.getByTestId('projects-empty-admin-help'));
    expect(await screen.findByTestId('projects-empty-admin-help-content')).toHaveTextContent(
      'Someone in your IT department or help desk',
    );
    expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
    expect(screen.getByTestId('working-project')).toHaveTextContent('none');
  });

  it('should keep the manual-entry empty state when namespace listing is unavailable', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    render(
      <ProjectsContextProvider>
        <RhaiiProjectSelector />
        <Consumer />
      </ProjectsContextProvider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable'),
    );
    fireEvent.click(screen.getByTestId('working-project-selector'));
    expect(screen.getByRole('heading', { name: 'Start by adding a project' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Add project' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeVisible();
    expect(screen.queryByTestId('projects-empty-admin-help')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create project' })).not.toBeInTheDocument();
  });
});

afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  // jsdom's test environment does not provide fetch by default.
  delete (globalThis as { fetch?: typeof fetch }).fetch;
});

describe('ProjectsContextProvider — waitForProject settlement', () => {
  it('rejects the first wait when a second waitForProject supersedes it', async () => {
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();

    const WaitConsumer: React.FC = () => {
      const ctx = React.useContext(ProjectsContext);
      waitForProject = ctx.waitForProject;
      return null;
    };

    await act(async () => {
      render(
        <ProjectsContextProvider>
          <WaitConsumer />
        </ProjectsContextProvider>,
      );
    });

    const first = waitForProject('project-a');
    const second = waitForProject('project-b');

    await expect(first).rejects.toThrow('The operation was aborted.');

    mockFetchNamespaces.mockResolvedValue([
      {
        apiVersion: 'v1',
        kind: 'Namespace',
        metadata: { name: 'project-b' },
        status: { phase: 'Active' },
      } as ProjectKind,
    ]);

    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });

    await expect(second).resolves.toBeUndefined();
  });

  const renderWait = async (): Promise<(name: string) => Promise<void>> => {
    let wait: (name: string) => Promise<void> = () => Promise.resolve();
    const WaitConsumer: React.FC = () => {
      wait = React.useContext(ProjectsContext).waitForProject;
      return null;
    };
    await act(async () => {
      render(
        <ProjectsContextProvider>
          <WaitConsumer />
          <Consumer />
        </ProjectsContextProvider>,
      );
    });
    return (name) => wait(name);
  };

  it('keeps manually added projects when a partial poll succeeds', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    const waitForProject = await renderWait();
    await act(async () => {
      fireEvent.click(screen.getByText('Add allowed'));
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed');

    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('project-c')]),
    );
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,project-c');
    expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable');
  });

  it('keeps a verified project when a later outage lists it without actions', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    const waitForProject = await renderWait();
    await act(async () => {
      fireEvent.click(screen.getByText('Add allowed'));
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed');

    const unverified = { canView: false, canDeploy: false, actionsUnverified: true };
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('allowed'), unverified),
        Object.assign(project('project-c'), unverified),
      ]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('project-c'));
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed,project-c');
  });

  it('applies a reported Terminating phase to a project the outage cannot verify', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('project-c'));
    const waitForProject = await renderWait();
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('known-projects')).toHaveTextContent('project-c');
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('project-c');

    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('project-c'), {
          canView: false,
          canDeploy: false,
          actionsUnverified: true,
          status: { phase: 'Terminating' },
        }),
      ]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    await act(async () => {
      await expect(waitForProject('allowed')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('project-c');
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('project-c');
  });

  it('does not reuse verified actions when a terminated name is listed Active again', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockResolvedValue(project('project-c'));
    const waitForProject = await renderWait();
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('project-c');

    const unverified = (name: string, phase: 'Active' | 'Terminating') =>
      Object.assign(project(name), {
        canView: false,
        canDeploy: false,
        actionsUnverified: true,
        status: { phase },
      });

    // The namespace is deleted while discovery is down.
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([unverified('project-c', 'Terminating')]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('allowed'));
    await act(async () => {
      await expect(waitForProject('allowed')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('project-c');

    // A namespace reusing the name appears. Its access is unknown, so the
    // actions verified for the deleted one must not carry over.
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([unverified('project-c', 'Active')]),
    );
    mockFetchNamespaceByName.mockResolvedValue(project('second'));
    await act(async () => {
      await expect(waitForProject('second')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('deploy-targets')).not.toHaveTextContent('project-c');
    expect(screen.getByTestId('known-projects')).not.toHaveTextContent('project-c');
    // It stays selectable so a lookup can decide it.
    expect(screen.getByTestId('selector-projects')).toHaveTextContent('project-c');
  });

  it('marks the listing partial when a poll after a complete load is partial', async () => {
    mockFetchNamespaces.mockResolvedValue([project('allowed')]);
    const waitForProject = await renderWait();
    expect(screen.getByTestId('source-status')).not.toHaveTextContent('listing-unavailable');

    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('allowed'), project('project-c')]),
    );
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
    expect(screen.getByTestId('source-status')).toHaveTextContent('listing-unavailable');
  });

  it('looks a project outside a partial listing up by name', async () => {
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError([]));
    const waitForProject = await renderWait();
    mockFetchNamespaceByName.mockResolvedValue(project('outside'));

    await act(async () => {
      await expect(waitForProject('outside')).resolves.toBeUndefined();
    });
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('outside', expect.any(AbortSignal));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('outside');
  });

  it('looks a name listed only while discovery was unavailable up before resolving', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([
        Object.assign(project('unverified'), { canView: false, actionsUnverified: true }),
      ]),
    );
    const waitForProject = await renderWait();
    mockFetchNamespaceByName.mockResolvedValue(
      Object.assign(project('unverified'), { canView: true, canDeploy: true }),
    );

    await act(async () => {
      await expect(waitForProject('unverified')).resolves.toBeUndefined();
    });
    expect(mockFetchNamespaceByName).toHaveBeenCalledWith('unverified', expect.any(AbortSignal));
    expect(screen.getByTestId('known-projects')).toHaveTextContent('unverified');
    expect(screen.getByTestId('deploy-targets')).toHaveTextContent('unverified');
  });

  it('resolves when the project appears in a partial listing', async () => {
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const WaitConsumer: React.FC = () => {
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return null;
    };
    await act(async () => {
      render(
        <ProjectsContextProvider>
          <WaitConsumer />
        </ProjectsContextProvider>,
      );
    });

    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('project-c')]),
    );
    await act(async () => {
      await expect(waitForProject('project-c')).resolves.toBeUndefined();
    });
  });
});

describe('ProjectsContextProvider — working project selection race', () => {
  it('does not let a stale selection lookup override a newer one', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('team-a'), project('team-b')]),
    );

    let working: ReturnType<typeof useWorkingProject> | undefined;
    const SelectionConsumer: React.FC = () => {
      working = useWorkingProject();
      return null;
    };

    await act(async () => {
      render(
        <ProjectsContextProvider>
          <SelectionConsumer />
        </ProjectsContextProvider>,
      );
    });

    let resolveFirst: (project: ProjectKind) => void = () => undefined;
    let resolveSecond: (project: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName
      .mockImplementationOnce(
        () =>
          new Promise<ProjectKind>((resolve) => {
            resolveFirst = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<ProjectKind>((resolve) => {
            resolveSecond = resolve;
          }),
      );

    // The user selects team-a, then changes their mind to team-b before the
    // first lookup settles.
    await act(async () => {
      void working?.selectProject({ name: 'team-a' });
    });
    await act(async () => {
      void working?.selectProject({ name: 'team-b' });
    });
    expect(mockFetchNamespaceByName).toHaveBeenNthCalledWith(1, 'team-a', undefined);
    expect(mockFetchNamespaceByName).toHaveBeenNthCalledWith(2, 'team-b', undefined);

    // The later selection's lookup resolves first; the user's choice applies.
    await act(async () => {
      resolveSecond(project('team-b'));
      await Promise.resolve();
    });
    expect(working?.activeProject?.name).toBe('team-b');

    // The stale, now-superseded selection resolves after it. It must not
    // undo what the user picked since.
    await act(async () => {
      resolveFirst(project('team-a'));
      await Promise.resolve();
    });
    expect(working?.activeProject?.name).toBe('team-b');
  });

  it('does not let a pending lookup override a selection made once listing recovered', async () => {
    mockFetchNamespaces.mockRejectedValue(
      new MockNamespaceListUnavailableError([project('team-a'), project('team-b')]),
    );

    let working: ReturnType<typeof useWorkingProject> | undefined;
    let waitForProject: (name: string) => Promise<void> = () => Promise.resolve();
    const SelectionConsumer: React.FC = () => {
      working = useWorkingProject();
      waitForProject = React.useContext(ProjectsContext).waitForProject;
      return null;
    };

    await act(async () => {
      render(
        <ProjectsContextProvider>
          <SelectionConsumer />
        </ProjectsContextProvider>,
      );
    });

    // While the listing is partial, the user selects team-a: a by-name lookup.
    let resolvePending: (project: ProjectKind) => void = () => undefined;
    mockFetchNamespaceByName.mockImplementationOnce(
      () =>
        new Promise<ProjectKind>((resolve) => {
          resolvePending = resolve;
        }),
    );
    await act(async () => {
      void working?.selectProject({ name: 'team-a' });
    });

    // A poll returns a complete listing, so selection goes back to listed mode.
    mockFetchNamespaces.mockResolvedValue([project('team-a'), project('team-b')]);
    await act(async () => {
      await expect(waitForProject('team-b')).resolves.toBeUndefined();
    });

    // The user picks team-b, which applies at once on the listed path.
    await act(async () => {
      void working?.selectProject({ name: 'team-b' });
    });
    expect(working?.activeProject?.name).toBe('team-b');

    // The lookup left over from the partial-listing selection resolves last.
    await act(async () => {
      resolvePending(project('team-a'));
      await Promise.resolve();
    });
    expect(working?.activeProject?.name).toBe('team-b');
  });
});
