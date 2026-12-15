import * as React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import RhoaiWorkingProjectAdapter from '@odh-dashboard/internal/concepts/projects/RhoaiWorkingProjectAdapter';
import DataRegistryCoreLoader from '~/app/pages/DataRegistryCoreLoader';
import { useAssets } from '~/app/hooks/useAssets';
import { fetchCollections } from '~/app/api/dataRegistry';

jest.mock('~/app/pages/InvalidDataRegistryProject', () => ({
  __esModule: true,
  default: ({ projectName, showHeader }: { projectName: string; showHeader?: boolean }) => (
    <div data-testid="invalid-project" data-show-header={showHeader ? 'true' : 'false'}>
      Project {projectName} was not found.
    </div>
  ),
}));

jest.mock('~/app/api/dataRegistry', () => ({
  fetchCollections: jest.fn(),
  fetchAssets: jest.fn(),
  fetchVolumes: jest.fn(),
}));

const requestedAssetProjects: string[] = [];

const AssetRequestConsumer: React.FC = () => {
  const { activeProject } = useWorkingProject();
  const { project: routeProject } = useParams<{ project?: string }>();
  const project = routeProject ?? activeProject?.name ?? '';
  React.useEffect(() => {
    requestedAssetProjects.push(project);
  }, [project]);
  const [, loaded, error, , collectionNames] = useAssets(project);
  return (
    <span data-testid="asset-result">
      {JSON.stringify({ loaded, error: error?.message, collectionNames })}
    </span>
  );
};

const mockUseIsAreaAvailable = jest.fn();

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: () => mockUseIsAreaAvailable(),
}));

const Consumer: React.FC = () => {
  const { activeProject, selectProject, status } = useWorkingProject();
  const location = useLocation();
  const navigate = useNavigate();
  return (
    <>
      <button data-testid="select-b" onClick={() => selectProject({ name: 'project-b' })}>
        Select B
      </button>
      <button data-testid="select-a" onClick={() => selectProject({ name: 'project-a' })}>
        Select A
      </button>
      <button
        data-testid="navigate-b"
        onClick={() => navigate('/ai-hub/data/browse?project=project-b')}
      >
        Navigate B
      </button>
      <span data-testid="active-project">{activeProject?.name}</span>
      <span data-testid="project-status">{status}</span>
      <span data-testid="location">{`${location.pathname}${location.search}${location.hash}`}</span>
    </>
  );
};

const DEFAULT_PROJECT_NAMES = ['project-a', 'project-b'];

const Harness: React.FC<{
  initialEntry: string;
  projectNames?: string[];
  children?: React.ReactNode;
}> = ({ initialEntry, projectNames = DEFAULT_PROJECT_NAMES, children }) => {
  const projects = React.useMemo<ProjectsContextType['projects']>(
    () =>
      projectNames.map((name) => ({
        apiVersion: 'project.openshift.io/v1',
        kind: 'Project',
        metadata: { name, labels: { 'opendatahub.io/dashboard': 'true' } },
        status: { phase: 'Active' },
      })),
    [projectNames],
  );
  const [preferredProject, updatePreferredProject] = React.useState<
    (typeof projects)[number] | null
  >(null);
  const context = React.useMemo(
    () => ({
      projects,
      modelServingProjects: projects,
      nonActiveProjects: [],
      preferredProject,
      updatePreferredProject,
      loaded: true,
      loadError: undefined,
      waitForProject: () => Promise.resolve(),
    }),
    [projects, preferredProject],
  );
  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProjectsContext.Provider value={context}>
        <RhoaiWorkingProjectAdapter>
          <Consumer />
          <Routes>
            <Route
              path="/ai-hub/data/browse/*"
              element={
                <Routes>
                  <Route
                    path="collections/:project/:collection"
                    element={
                      <DataRegistryCoreLoader>
                        <span>Detail</span>
                      </DataRegistryCoreLoader>
                    }
                  />
                  <Route
                    path="assets/:assetType/:project/:collection/:name"
                    element={
                      <DataRegistryCoreLoader>
                        {children ?? <span>Asset detail</span>}
                      </DataRegistryCoreLoader>
                    }
                  />
                  <Route
                    path="*"
                    element={
                      <DataRegistryCoreLoader>
                        {children ?? <span>Browse</span>}
                      </DataRegistryCoreLoader>
                    }
                  />
                </Routes>
              }
            />
          </Routes>
        </RhoaiWorkingProjectAdapter>
      </ProjectsContext.Provider>
    </MemoryRouter>
  );
};

describe('DataRegistryCoreLoader with the host working project provider', () => {
  beforeEach(() => {
    localStorage.clear();
    mockUseIsAreaAvailable.mockReturnValue({ status: true });
    requestedAssetProjects.length = 0;
  });

  it('should abort superseded project requests and ignore their late failures after URL synchronization', async () => {
    let rejectPreviousRequest: (error: Error) => void = () => {
      throw new Error('Previous request was not started');
    };
    const previousRequest = new Promise<Awaited<ReturnType<typeof fetchCollections>>>(
      (_, reject) => {
        rejectPreviousRequest = reject;
      },
    );
    const fetchCollectionsMock = jest.mocked(fetchCollections);
    fetchCollectionsMock.mockImplementation((project) =>
      project === 'project-a' ? previousRequest : Promise.resolve({ namespaces: [] }),
    );

    render(
      <Harness initialEntry="/ai-hub/data/browse?project=project-b">
        <AssetRequestConsumer />
      </Harness>,
    );

    await waitFor(() =>
      expect(screen.getByTestId('asset-result')).toHaveTextContent('"loaded":true'),
    );
    const previousCalls = fetchCollectionsMock.mock.calls.filter(([name]) => name === 'project-a');
    expect(previousCalls.length).toBeGreaterThan(0);
    previousCalls.forEach(([, options]) => expect(options?.signal?.aborted).toBe(true));
    expect(fetchCollectionsMock).toHaveBeenCalledWith(
      'project-b',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );

    await act(async () => {
      rejectPreviousRequest(new Error('stale project failure'));
      await previousRequest.catch(() => undefined);
    });
    expect(screen.getByTestId('asset-result').textContent).toBe(
      JSON.stringify({ loaded: true, collectionNames: [] }),
    );
    expect(screen.getByTestId('active-project')).toHaveTextContent('project-b');
    expect(screen.getByTestId('location').textContent).toBe(
      '/ai-hub/data/browse?project=project-b',
    );
  });

  it('should update the query on repeated masthead switches and preserve other URL state', async () => {
    render(<Harness initialEntry="/ai-hub/data/browse?project=project-a&tab=assets#table" />);
    fireEvent.click(screen.getByTestId('select-b'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/ai-hub/data/browse?project=project-b&tab=assets#table',
      ),
    );
    expect(screen.getByTestId('active-project')).toHaveTextContent('project-b');
    fireEvent.click(screen.getByTestId('select-a'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/ai-hub/data/browse?project=project-a&tab=assets#table',
      ),
    );
  });

  it('should honor an initial query project instead of overwriting it with the default', async () => {
    render(<Harness initialEntry="/ai-hub/data/browse?project=project-b" />);
    await waitFor(() =>
      expect(screen.getByTestId('active-project')).toHaveTextContent('project-b'),
    );
    expect(screen.getByTestId('location')).toHaveTextContent('?project=project-b');
  });

  it('should add the default project without dropping existing query or hash state', async () => {
    render(<Harness initialEntry="/ai-hub/data/browse?tab=assets#table" />);

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/ai-hub/data/browse?tab=assets&project=project-a#table',
      ),
    );
    expect(screen.getByTestId('active-project')).toHaveTextContent('project-a');
  });

  it('should recover an invalid query project using the module destination', async () => {
    render(<Harness initialEntry="/ai-hub/data/browse?project=missing&tab=assets" />);
    expect(screen.getByTestId('location')).toHaveTextContent('?project=missing&tab=assets');
    fireEvent.click(screen.getByTestId('select-b'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('?project=project-b&tab=assets'),
    );
  });

  it('should preserve a new project deep link and recover when the host watch receives it', async () => {
    const initialEntry = '/ai-hub/data/browse?project=new-project&tab=assets#table';
    const { rerender } = render(
      <Harness initialEntry={initialEntry} projectNames={['project-a']} />,
    );

    expect(screen.getByTestId('project-status')).toHaveTextContent('route-invalid');
    expect(screen.getByTestId('active-project')).toBeEmptyDOMElement();
    expect(screen.getByTestId('location').textContent).toBe(initialEntry);

    // A new project can be returned by the BFF before it appears in the host watch.
    // Update the existing provider without unmounting the router or changing its URL.
    rerender(<Harness initialEntry={initialEntry} projectNames={['project-a', 'new-project']} />);

    await waitFor(() => {
      expect(screen.getByTestId('project-status')).toHaveTextContent('listed');
      expect(screen.getByTestId('active-project')).toHaveTextContent('new-project');
    });
    expect(screen.getByTestId('location').textContent).toBe(initialEntry);
  });

  it('should return from a project-specific collection to browse when switching projects', async () => {
    render(<Harness initialEntry="/ai-hub/data/browse/collections/project-a/my-collection" />);
    fireEvent.click(screen.getByTestId('select-b'));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(
        '/ai-hub/data/browse?project=project-b',
      ),
    );
  });

  it('should preserve legacy child state when the query project changes with UPS disabled', async () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: false });
    const LegacyChild: React.FC = () => {
      const [value, setValue] = React.useState('');
      return (
        <input
          data-testid="legacy-filter"
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      );
    };

    render(
      <Harness initialEntry="/ai-hub/data/browse?project=project-a">
        <LegacyChild />
      </Harness>,
    );

    fireEvent.change(screen.getByTestId('legacy-filter'), { target: { value: 'keep-me' } });
    fireEvent.click(screen.getByTestId('navigate-b'));

    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent('project=project-b'),
    );
    expect(screen.getByTestId('location')).toHaveTextContent(
      '/ai-hub/data/browse?project=project-b',
    );
    expect(screen.getByTestId('legacy-filter')).toHaveValue('keep-me');
  });

  it('should recover an invalid asset route after the route-aware detail request starts', async () => {
    const fetchCollectionsMock = jest.mocked(fetchCollections);

    render(
      <Harness initialEntry="/ai-hub/data/browse/assets/table/missing/default/asset">
        <AssetRequestConsumer />
      </Harness>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('invalid-project')).toHaveTextContent(
        'Project missing was not found.',
      );
    });
    expect(screen.getByTestId('invalid-project')).toHaveAttribute('data-show-header', 'true');
    expect(screen.queryByTestId('asset-result')).not.toBeInTheDocument();
    expect(requestedAssetProjects).toContain('missing');
    expect(fetchCollectionsMock).toHaveBeenCalledWith(
      'missing',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });
});
