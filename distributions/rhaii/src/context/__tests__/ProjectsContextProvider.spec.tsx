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
import RhaiiProjectSelector from '../../components/RhaiiProjectSelector';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

const mockFetchNamespaces = jest.fn<Promise<ProjectKind[]>, [AbortSignal?]>();
const mockFetchNamespaceByName = jest.fn<Promise<ProjectKind>, [string, AbortSignal?]>();
class MockNamespaceListUnavailableError extends Error {}
class MockNamespaceUnavailableError extends Error {}
jest.mock('../fetchNamespaces', () => ({
  __esModule: true,
  default: (...args: [AbortSignal?]) => mockFetchNamespaces(...args),
  fetchNamespaceByName: (...args: [string, AbortSignal?]) => mockFetchNamespaceByName(...args),
  NamespaceListUnavailableError: MockNamespaceListUnavailableError,
  NamespaceUnavailableError: MockNamespaceUnavailableError,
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
  const { projects, preferredProject } = React.useContext(ProjectsContext);
  const working = useWorkingProject();
  return (
    <>
      <div data-testid="source-status">{working.status}</div>
      <div data-testid="known-projects">
        {projects.map(({ metadata }) => metadata.name).join(',')}
      </div>
      <div data-testid="working-project">{working.activeProject?.name ?? 'none'}</div>
      <div data-testid="route-project">{preferredProject?.metadata.name ?? 'none'}</div>
      <button onClick={() => working.selectProject({ name: 'allowed' })}>Select allowed</button>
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

  it.each([
    { stored: '', ai: true, expected: 'ai-a' },
    { stored: '', ai: false, expected: 'standard-a' },
    { stored: 'standard-b', ai: true, expected: 'standard-b' },
    { stored: 'deleted', ai: true, expected: 'ai-a' },
    { stored: 'deleted', ai: false, expected: 'standard-a' },
  ])(
    'should resolve listed UPS projects with preference $stored and AI availability $ai',
    async ({ stored, ai, expected }) => {
      const namespaces = ['standard-b', 'standard-a', ...(ai ? ['ai-b', 'ai-a'] : [])].map(project);
      for (const namespace of namespaces) {
        if (namespace.metadata.name.startsWith('ai-')) {
          namespace.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
        }
      }
      if (stored) localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify(stored));
      mockFetchNamespaces.mockResolvedValue(namespaces);
      render(
        <ProjectsContextProvider>
          <Consumer />
        </ProjectsContextProvider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('working-project')).toHaveTextContent(expected),
      );
      expect(screen.getByTestId('route-project')).toHaveTextContent(expected);
      expect(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY)).toBe(
        stored ? JSON.stringify(stored) : null,
      );
      expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
    },
  );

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

  it.each(['added project', 'different project', 'cancel'])(
    'should preselect an additional non-AI project without activating it before choosing %s',
    async (outcome) => {
      mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
      const aiProject = project('allowed');
      aiProject.metadata.labels = { [KnownLabels.DASHBOARD_RESOURCE]: 'true' };
      mockFetchNamespaceByName.mockImplementation(async (name) =>
        name === 'allowed' ? aiProject : project(name),
      );
      render(
        <ProjectsContextProvider>
          <RhaiiProjectSelector />
          <Consumer />
        </ProjectsContextProvider>,
      );
      const trigger = screen.getByTestId('working-project-selector');
      await waitFor(() => expect(trigger).toHaveTextContent('No projects'));

      const addProject = async (name: string) => {
        fireEvent.click(screen.getByRole('button', { name: 'Add project' }));
        fireEvent.change(screen.getByTestId('manual-project-name'), { target: { value: name } });
        fireEvent.click(screen.getByRole('button', { name: 'Search' }));
        await waitFor(() => expect(screen.getByTestId('modal-submit-button')).toBeEnabled());
        fireEvent.click(screen.getByTestId('modal-submit-button'));
        await waitFor(() =>
          expect(screen.getByTestId('project-added-notification')).toHaveTextContent(name),
        );
      };
      fireEvent.click(trigger);
      await addProject('allowed');
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
      expect(trigger).toHaveTextContent('Project: allowed');
      fireEvent.click(
        within(screen.getByTestId('working-project-updated-notification')).getByRole('button'),
      );

      trigger.focus();
      fireEvent.click(trigger);
      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        'AI projects only',
      );
      await addProject('another');
      expect(screen.getByRole('dialog', { name: 'Project selector' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
        'All projects',
      );
      expect(screen.getByRole('radio', { name: /another/ })).toBeChecked();
      expect(screen.getByRole('button', { name: 'Select' })).toBeEnabled();
      expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
      expect(screen.getByTestId('route-project')).toHaveTextContent('allowed');
      expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
        'allowed',
      );
      expect(screen.queryByTestId('working-project-updated-notification')).not.toBeInTheDocument();

      // Toast dismissal must not clear or reset the pending selection.
      fireEvent.click(
        within(screen.getByTestId('project-added-notification')).getByRole('button', {
          hidden: true,
        }),
      );
      expect(screen.getByRole('radio', { name: /another/ })).toBeChecked();

      if (outcome === 'cancel') {
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(trigger).toHaveFocus();
        fireEvent.click(trigger);
        expect(screen.getByRole('button', { name: 'Project type' })).toHaveTextContent(
          'AI projects only',
        );
        expect(screen.getByRole('radio', { name: /allowed/ })).toBeChecked();
        expect(screen.getByRole('button', { name: 'Select' })).toBeDisabled();
        expect(screen.getByTestId('known-projects')).toHaveTextContent('another');
        expect(screen.getByTestId('working-project')).toHaveTextContent('allowed');
      } else {
        if (outcome === 'different project') {
          await addProject('third');
          expect(screen.getByRole('radio', { name: /third/ })).toBeChecked();
          fireEvent.click(screen.getByTestId('working-project-option-another'));
          expect(screen.getByRole('radio', { name: /another/ })).toBeChecked();
        }
        fireEvent.click(screen.getByRole('button', { name: 'Select' }));
        await waitFor(() => expect(trigger).toHaveTextContent('Project: another'));
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
        expect(screen.getByTestId('route-project')).toHaveTextContent('another');
        expect(JSON.parse(localStorage.getItem(PREFERRED_NAMESPACE_STORAGE_KEY) ?? 'null')).toBe(
          'another',
        );
        expect(screen.getByTestId('working-project-updated-notification')).toHaveTextContent(
          "You're now working in another.",
        );
      }
    },
  );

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

  it.each(['listed', 'empty', 'error', 'disabled'])(
    'should not restore recent namespaces for a %s source',
    async (source) => {
      localStorage.setItem('rhaii-recent-namespaces', JSON.stringify(['remembered']));
      if (source === 'listed') {
        mockFetchNamespaces.mockResolvedValue([project('allowed')]);
      } else if (source === 'error') {
        mockFetchNamespaces.mockRejectedValue(new Error('Service unavailable'));
      } else if (source === 'disabled') {
        mockUseIsAreaAvailable.mockReturnValue({
          status: false,
        } as ReturnType<typeof useIsAreaAvailable>);
        mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
      }
      let loaded = false;
      const LoadedConsumer: React.FC = () => {
        loaded = React.useContext(ProjectsContext).loaded;
        return <Consumer />;
      };
      render(
        <ProjectsContextProvider>
          <LoadedConsumer />
        </ProjectsContextProvider>,
      );
      await waitFor(() => expect(loaded).toBe(true));
      if (source === 'error') {
        expect(screen.getByTestId('source-status')).toHaveTextContent('project-source-error');
        expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
      } else {
        expect(mockFetchNamespaceByName).not.toHaveBeenCalled();
      }
      expect(screen.getByTestId('known-projects')).not.toHaveTextContent('remembered');
    },
  );

  it('should restore recent namespaces and prune confirmed revoked entries without selecting them or repeating lookups', async () => {
    const recent = JSON.stringify(['allowed', 'another', 'revoked']);
    localStorage.setItem('rhaii-recent-namespaces', recent);
    mockFetchNamespaces.mockRejectedValue(new MockNamespaceListUnavailableError());
    mockFetchNamespaceByName.mockImplementation(async (name) => {
      if (name === 'revoked') {
        throw new MockNamespaceUnavailableError('No access');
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

  it.each(['', 'allowed'])(
    'should preserve the legacy project context when UPS is disabled (stored: %s)',
    async (stored) => {
      mockUseIsAreaAvailable.mockReturnValue({
        status: false,
      } as ReturnType<typeof useIsAreaAvailable>);
      mockFetchNamespaces.mockResolvedValue([project('allowed')]);
      if (stored) localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify(stored));
      render(
        <ProjectsContextProvider>
          <Consumer />
        </ProjectsContextProvider>,
      );
      await waitFor(() =>
        expect(screen.getByTestId('known-projects')).toHaveTextContent('allowed'),
      );
      expect(screen.getByTestId('source-status')).toHaveTextContent('provider-absent');
      expect(screen.getByTestId('route-project')).toHaveTextContent(stored || 'none');
    },
  );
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
});
