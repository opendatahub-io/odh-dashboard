import { act, renderHook } from '@testing-library/react';
import { useLocation, useNavigate } from 'react-router-dom';
import { RouteProjectKindValue, type RouteProjectInput } from '@odh-dashboard/foundation';
import {
  getProjectRouteWithSuffix,
  toProjectRouteLocation,
  updateProjectQueryParam,
  useWorkingProjectRouteSync,
  type WorkingProjectRouteSyncOptions,
} from '../useWorkingProjectRouteSync';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual<typeof import('react-router-dom')>('react-router-dom'),
  useLocation: jest.fn(),
  useNavigate: jest.fn(),
}));

const mockUseLocation = jest.mocked(useLocation);
const mockUseNavigate = jest.mocked(useNavigate);

describe('getProjectRouteWithSuffix', () => {
  it('should preserve nested route suffixes', () => {
    expect(
      getProjectRouteWithSuffix(
        '/assets/project-a/models',
        'project-a',
        'project-b',
        (name: string) => `/assets/${name}`,
      ),
    ).toBe('/assets/project-b/models');
  });

  it('should discard an unknown suffix', () => {
    expect(
      getProjectRouteWithSuffix(
        '/other-route',
        'project-a',
        'project-b',
        (name: string) => `/assets/${name}`,
      ),
    ).toBe('/assets/project-b');
  });

  it('should not treat a shared path prefix as a project route', () => {
    expect(
      getProjectRouteWithSuffix(
        '/assets/project-audit',
        'project-a',
        'project-b',
        (name: string) => `/assets/${name}`,
      ),
    ).toBe('/assets/project-b');
  });

  it('should preserve nested route suffixes when the project path has a trailing slash', () => {
    expect(
      getProjectRouteWithSuffix(
        '/assets/project-a/models',
        'project-a',
        'project-b',
        (name: string) => `/assets/${name}/`,
      ),
    ).toBe('/assets/project-b/models');
  });

  it.each([
    {
      description: 'the namespace is empty',
      namespace: '',
      getProjectPath: (name: string) => (name ? `/assets/${name}` : ''),
    },
    {
      description: 'the current project path resolves empty',
      namespace: 'project-a',
      getProjectPath: (name: string) => (name === 'project-a' ? '' : `/assets/${name}`),
    },
  ])(
    'should return only the target project path when $description',
    ({ namespace, getProjectPath }) => {
      expect(
        getProjectRouteWithSuffix(
          '/assets/project-a/models',
          namespace,
          'project-b',
          getProjectPath,
        ),
      ).toBe('/assets/project-b');
    },
  );
});

describe('updateProjectQueryParam', () => {
  it('should update one project query parameter and preserve others', () => {
    expect(
      updateProjectQueryParam('?tab=connections&project=project-a', 'project', 'project-b'),
    ).toBe('?tab=connections&project=project-b');
  });

  it('should encode project names and replace duplicate project parameters', () => {
    expect(updateProjectQueryParam('?workspace=old&tab=overview', 'workspace', 'team/a')).toBe(
      '?workspace=team%2Fa&tab=overview',
    );
  });

  it('should replace duplicate project parameters', () => {
    expect(updateProjectQueryParam('?project=old&project=stale', 'project', 'team/a')).toBe(
      '?project=team%2Fa',
    );
  });
});

describe('toProjectRouteLocation', () => {
  it('should split pathname, search, and hash from a route string', () => {
    expect(toProjectRouteLocation('/experiments?workspace=project-b#details')).toEqual({
      pathname: '/experiments',
      search: '?workspace=project-b',
      hash: '#details',
    });
  });

  it('should return empty search and hash for a pathname-only route', () => {
    expect(toProjectRouteLocation('/experiments')).toEqual({
      pathname: '/experiments',
      search: '',
      hash: '',
    });
  });
});

describe('useWorkingProjectRouteSync', () => {
  const navigate = jest.fn();
  const selectProject = jest.fn();
  const projects = [{ name: 'project-a' }, { name: 'project-b' }];
  type NoNavigationCase = {
    name: string;
    activeProjectName: string;
    routeProjectName: string;
    enabled: boolean;
    getProjectPath: ((projectName: string) => string) | null;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseNavigate.mockReturnValue(navigate);
    mockUseLocation.mockReturnValue({
      pathname: '/assets/project-a/models',
      search: '',
      hash: '',
    } as ReturnType<typeof useLocation>);
    selectProject.mockReset();
  });

  describe('invalid route recovery', () => {
    const getRecovery = (route: RouteProjectInput | undefined) => {
      if (route?.kind !== RouteProjectKindValue.Invalid || !route.recover) {
        throw new Error('Expected an invalid route with a recovery callback');
      }
      return route.recover;
    };

    it('should recover using the custom location instead of the path fallback', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());
      const getProjectPath = jest.fn((name: string) => `/assets/${name}`);
      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath,
          registerProjectRouteSync,
          getProjectLocation: (name) => ({
            pathname: '/browse',
            search: `?project=${name}`,
            hash: '#table',
          }),
        }),
      );
      expect(navigate).not.toHaveBeenCalled();
      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(
        { pathname: '/browse', search: '?project=project-b', hash: '#table' },
        { replace: true },
      );
      expect(getProjectPath).not.toHaveBeenCalled();
    });

    it('should use the latest builder without replacing the registered recovery callback', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());
      const oldBuilder = jest.fn((name: string) => ({
        pathname: '/old',
        search: `?project=${name}`,
      }));
      const newBuilder = jest.fn((name: string) => ({
        pathname: '/new',
        search: `?project=${name}&tab=assets`,
      }));
      const { rerender } = renderHook(
        ({ builder }: { builder: WorkingProjectRouteSyncOptions['getProjectLocation'] }) =>
          useWorkingProjectRouteSync({
            activeProjectName: 'project-a',
            routeProjectName: 'missing',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: null,
            getProjectLocation: builder,
            registerProjectRouteSync,
          }),
        { initialProps: { builder: oldBuilder } },
      );
      const recover = getRecovery(registerProjectRouteSync.mock.calls[0][0]);
      rerender({ builder: newBuilder });
      oldBuilder.mockClear();
      newBuilder.mockClear();
      recover('project-b');
      expect(registerProjectRouteSync).toHaveBeenCalledTimes(1);
      expect(oldBuilder).not.toHaveBeenCalled();
      expect(newBuilder).toHaveBeenCalledWith('project-b');
      expect(navigate).toHaveBeenCalledWith(
        { pathname: '/new', search: '?project=project-b&tab=assets' },
        { replace: true },
      );
    });

    it('should not fall back to a path when the custom recovery destination is null', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());
      const getProjectPath = jest.fn((name: string) => `/assets/${name}`);
      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath,
          registerProjectRouteSync,
          getProjectLocation: (name) => (name === 'missing' ? { pathname: '/browse' } : null),
        }),
      );
      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');
      expect(navigate).not.toHaveBeenCalled();
      expect(getProjectPath).not.toHaveBeenCalled();
      expect(selectProject).not.toHaveBeenCalled();
    });

    it('should not register a host route when the custom location builder opts out', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: null,
          registerProjectRouteSync,
          getProjectLocation: () => null,
        }),
      );

      expect(registerProjectRouteSync).not.toHaveBeenCalled();
    });

    it('should clean up an existing host route when the custom builder opts out', () => {
      const unregister = jest.fn();
      const registerProjectRouteSync = jest.fn(() => unregister);
      const initialBuilder: WorkingProjectRouteSyncOptions['getProjectLocation'] = () => ({
        pathname: '/browse',
      });
      const optOutBuilder: WorkingProjectRouteSyncOptions['getProjectLocation'] = () => null;
      const { rerender } = renderHook(
        ({
          getProjectLocation,
        }: {
          getProjectLocation: WorkingProjectRouteSyncOptions['getProjectLocation'];
        }) =>
          useWorkingProjectRouteSync({
            activeProjectName: 'project-a',
            routeProjectName: 'missing',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: null,
            registerProjectRouteSync,
            getProjectLocation,
          }),
        { initialProps: { getProjectLocation: initialBuilder } },
      );

      rerender({ getProjectLocation: optOutBuilder });

      expect(registerProjectRouteSync).toHaveBeenCalledTimes(1);
      expect(unregister).toHaveBeenCalledTimes(1);
    });

    it('should retain path-only recovery when no custom builder is provided', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());
      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/assets/${name}`,
          registerProjectRouteSync,
        }),
      );
      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');
      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith('/assets/project-b', { replace: true });
    });

    it('should drop route state during recovery when preservation is disabled', () => {
      mockUseLocation.mockReturnValue({
        pathname: '/pipelines/project-a/items/123',
        search: '?workspace=missing&filter=old',
        hash: '#details',
      } as ReturnType<typeof useLocation>);
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/pipelines/${name}`,
          projectQueryParam: 'workspace',
          preserveRouteState: false,
          registerProjectRouteSync,
        }),
      );

      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/pipelines/project-b',
          search: '?workspace=project-b',
          hash: '',
        },
        { replace: true },
      );
    });

    it('should split query-bearing project paths before recovery navigation', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/experiments?workspace=${name}#details`,
          projectQueryParam: 'workspace',
          preserveRouteState: false,
          registerProjectRouteSync,
        }),
      );

      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/experiments',
          search: '?workspace=project-b',
          hash: '',
        },
        { replace: true },
      );
    });

    it('should preserve the configured project query parameter during recovery', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'unknown',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: () => '/experiments',
          projectQueryParam: 'workspace',
          registerProjectRouteSync,
        }),
      );

      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/experiments',
          search: '?workspace=project-b',
          hash: '',
        },
        { replace: true },
      );
    });

    it('should preserve unrelated query parameters and hash during recovery by default', () => {
      mockUseLocation.mockReturnValue({
        pathname: '/experiments',
        search: '?filter=recent&workspace=unknown',
        hash: '#metrics',
      } as ReturnType<typeof useLocation>);
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'unknown',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: () => '/experiments',
          projectQueryParam: 'workspace',
          registerProjectRouteSync,
        }),
      );

      getRecovery(registerProjectRouteSync.mock.calls[0][0])('project-b');

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/experiments',
          search: '?filter=recent&workspace=project-b',
          hash: '#metrics',
        },
        { replace: true },
      );
    });

    it('should encode project names during invalid-route recovery', () => {
      const registerProjectRouteSync = jest.fn<() => void, [RouteProjectInput?]>(() => jest.fn());

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'missing',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: () => '/experiments',
          projectQueryParam: 'workspace',
          preserveRouteState: false,
          registerProjectRouteSync,
        }),
      );

      getRecovery(registerProjectRouteSync.mock.calls[0][0])('team/a');

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/experiments',
          search: '?workspace=team%2Fa',
          hash: '',
        },
        { replace: true },
      );
    });
  });

  it('should replace the route when the active project differs', () => {
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/assets/${name}`,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    rerender({ activeProjectName: 'project-b' });

    expect(navigate).toHaveBeenCalledWith(
      {
        pathname: '/assets/project-b/models',
        search: '',
        hash: '',
      },
      { replace: true },
    );
  });

  it('should use a module location builder for query projects and preserve unrelated state', () => {
    mockUseLocation.mockReturnValue({
      pathname: '/ai-hub/data/browse',
      search: '?project=project-a&tab=assets',
      hash: '#table',
    } as ReturnType<typeof useLocation>);
    const registerProjectRouteSync = jest.fn(() => jest.fn());
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: null,
          getProjectLocation: (name) => ({
            pathname: '/ai-hub/data/browse',
            search: updateProjectQueryParam('?project=project-a&tab=assets', 'project', name),
            hash: '#table',
          }),
          registerProjectRouteSync,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    rerender({ activeProjectName: 'project-b' });

    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(
      { pathname: '/ai-hub/data/browse', search: '?project=project-b&tab=assets', hash: '#table' },
      { replace: true },
    );
    expect(registerProjectRouteSync).toHaveBeenCalledTimes(1);
    expect(selectProject).not.toHaveBeenCalled();
  });

  it('should not navigate or select when the module location builder returns null', () => {
    const registerProjectRouteSync = jest.fn(() => jest.fn());
    const { rerender } = renderHook(
      ({ activeProjectName }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/assets/${name}`,
          getProjectLocation: () => null,
          registerProjectRouteSync,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );
    rerender({ activeProjectName: 'project-b' });
    expect(navigate).not.toHaveBeenCalled();
    expect(selectProject).not.toHaveBeenCalled();
    expect(registerProjectRouteSync).not.toHaveBeenCalled();
  });

  it('should not navigate or fall back when the custom location builder returns null', () => {
    const getProjectLocation = () => null;
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (name) => `/legacy/${name}`,
          getProjectLocation,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    rerender({ activeProjectName: 'project-b' });

    expect(navigate).not.toHaveBeenCalled();
  });

  it('should use the custom location builder for invalid-route recovery without a project path', () => {
    const registerProjectRouteSync = jest.fn<
      ReturnType<NonNullable<WorkingProjectRouteSyncOptions['registerProjectRouteSync']>>,
      Parameters<NonNullable<WorkingProjectRouteSyncOptions['registerProjectRouteSync']>>
    >(() => () => undefined);
    const getProjectLocation = (projectName: string) => ({
      pathname: '/connections',
      search: `?project=${projectName}`,
    });

    renderHook(() =>
      useWorkingProjectRouteSync({
        activeProjectName: 'project-a',
        routeProjectName: 'missing-project',
        projects,
        selectProject,
        enabled: true,
        getProjectLocation,
        registerProjectRouteSync,
      }),
    );

    const route = registerProjectRouteSync.mock.calls[0]?.[0];
    expect(route?.kind).toBe('invalid');
    if (route?.kind === 'invalid') {
      route.recover?.('project-b');
    }

    expect(navigate).toHaveBeenCalledWith(
      { pathname: '/connections', search: '?project=project-b' },
      { replace: true },
    );
  });

  it('should not select or navigate for an invalid route project', () => {
    renderHook(() =>
      useWorkingProjectRouteSync({
        activeProjectName: 'project-a',
        routeProjectName: 'missing-project',
        projects,
        selectProject,
        enabled: true,
        getProjectPath: (name) => `/assets/${name}`,
      }),
    );

    expect(selectProject).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('should navigate when the active project changes', () => {
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (projectName) => `/assets/${projectName}`,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    expect(navigate).not.toHaveBeenCalled();

    rerender({ activeProjectName: 'project-b' });

    expect(navigate).toHaveBeenCalledWith(
      { pathname: '/assets/project-b/models', search: '', hash: '' },
      { replace: true },
    );
  });

  it('should select a valid route project once on entry', () => {
    renderHook(() =>
      useWorkingProjectRouteSync({
        activeProjectName: 'project-a',
        routeProjectName: 'project-b',
        projects,
        selectProject,
        enabled: true,
        getProjectPath: (projectName) => `/assets/${projectName}`,
      }),
    );

    expect(selectProject).toHaveBeenCalledWith(projects[1]);
    expect(navigate).not.toHaveBeenCalled();
  });

  describe('route selection lifecycle', () => {
    it.each([
      {
        name: 'when the selection commits',
        activeProjectNameAfterSelection: 'project-b',
      },
      {
        name: 'when the selection does not commit',
        activeProjectNameAfterSelection: 'project-a',
      },
    ])('should not repeat selection or navigate $name', ({ activeProjectNameAfterSelection }) => {
      const { rerender } = renderHook(
        ({ activeProjectName }: { activeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName: 'project-b',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (projectName) => `/assets/${projectName}`,
          }),
        { initialProps: { activeProjectName: 'project-a' } },
      );

      rerender({ activeProjectName: activeProjectNameAfterSelection });
      rerender({ activeProjectName: activeProjectNameAfterSelection });

      expect(selectProject).toHaveBeenCalledTimes(1);
      expect(selectProject).toHaveBeenCalledWith(projects[1]);
      expect(navigate).not.toHaveBeenCalled();
    });

    it('should resume selection after an unresolved pending selection is left and re-entered', () => {
      const { rerender } = renderHook(
        ({
          activeProjectName,
          routeProjectName,
        }: {
          activeProjectName: string;
          routeProjectName?: string;
        }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName,
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (projectName) => `/assets/${projectName}`,
          }),
        {
          initialProps: {
            activeProjectName: 'project-a',
            routeProjectName: 'project-b',
          },
        },
      );

      // The initial selection remains pending because the active project never changes.
      rerender({ activeProjectName: 'project-a', routeProjectName: 'project-b' });
      // Leave the project-scoped route, then re-enter it.
      rerender({ activeProjectName: 'project-a', routeProjectName: '' });
      rerender({ activeProjectName: 'project-a', routeProjectName: 'project-b' });

      expect(selectProject).toHaveBeenCalledTimes(2);
      expect(selectProject).toHaveBeenNthCalledWith(1, projects[1]);
      expect(selectProject).toHaveBeenNthCalledWith(2, projects[1]);
      expect(navigate).not.toHaveBeenCalled();
    });

    it('should ignore a late selection after navigating back to the previous route', () => {
      let activeProjectName = 'project-a';
      const { rerender } = renderHook(
        ({ routeProjectName }: { routeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName,
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (projectName) => `/assets/${projectName}`,
          }),
        { initialProps: { routeProjectName: 'project-b' } },
      );

      rerender({ routeProjectName: 'project-a' });
      activeProjectName = 'project-b';
      rerender({ routeProjectName: 'project-a' });

      expect(selectProject).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(
        { pathname: '/assets/project-b/models', search: '', hash: '' },
        { replace: true },
      );
    });
  });

  describe('route re-entry', () => {
    it.each([
      {
        name: 'a global route',
        intermediateRouteProjectName: '',
      },
      {
        name: 'an invalid route',
        intermediateRouteProjectName: 'unknown-project',
      },
    ])('should select the route project again after $name', ({ intermediateRouteProjectName }) => {
      const { rerender } = renderHook(
        ({
          activeProjectName,
          routeProjectName,
        }: {
          activeProjectName: string;
          routeProjectName?: string;
        }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName,
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (projectName) => `/assets/${projectName}`,
          }),
        {
          initialProps: {
            activeProjectName: 'project-a',
            routeProjectName: 'project-b',
          },
        },
      );

      rerender({ activeProjectName: 'project-a', routeProjectName: intermediateRouteProjectName });
      rerender({ activeProjectName: 'project-a', routeProjectName: 'project-b' });

      expect(selectProject).toHaveBeenCalledTimes(2);
      expect(selectProject).toHaveBeenNthCalledWith(1, projects[1]);
      expect(selectProject).toHaveBeenNthCalledWith(2, projects[1]);
    });
  });

  it('should navigate to a newer user selection when the route selection does not commit', () => {
    const extendedProjects = [...projects, { name: 'project-c' }];
    let activeProjectName = 'project-a';
    const { rerender } = renderHook(
      ({ routeProjectName }: { routeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName,
          projects: extendedProjects,
          selectProject,
          enabled: true,
          getProjectPath: (projectName) => `/assets/${projectName}`,
        }),
      { initialProps: { routeProjectName: 'project-b' } },
    );

    expect(selectProject).toHaveBeenCalledWith(extendedProjects[1]);
    expect(navigate).not.toHaveBeenCalled();

    activeProjectName = 'project-c';
    rerender({ routeProjectName: 'project-b' });

    expect(navigate).toHaveBeenCalledWith(
      { pathname: '/assets/project-c', search: '', hash: '' },
      { replace: true },
    );
  });

  describe('route state preservation', () => {
    it('should keep the route suffix, query and hash when route state preservation is enabled', () => {
      mockUseLocation.mockReturnValue({
        pathname: '/pipelines/project-a/runs/run-1',
        search: '?pipeline_version=3',
        hash: '#logs',
      } as ReturnType<typeof useLocation>);
      const { rerender } = renderHook(
        ({ activeProjectName }: { activeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName: 'project-a',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (name) => `/pipelines/${name}`,
            preserveRouteState: true,
          }),
        { initialProps: { activeProjectName: 'project-a' } },
      );

      rerender({ activeProjectName: 'project-b' });

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/pipelines/project-b/runs/run-1',
          search: '?pipeline_version=3',
          hash: '#logs',
        },
        { replace: true },
      );
    });

    it('should update the configured project query parameter while preserving other route state', () => {
      mockUseLocation.mockReturnValue({
        pathname: '/pipelines/project-a/runs/run-1',
        search: '?tab=metrics&workspace=project-a',
        hash: '#logs',
      } as ReturnType<typeof useLocation>);
      const { rerender } = renderHook(
        ({ activeProjectName }: { activeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName: 'project-a',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (name) => `/pipelines/${name}`,
            projectQueryParam: 'workspace',
          }),
        { initialProps: { activeProjectName: 'project-a' } },
      );

      rerender({ activeProjectName: 'project-b' });

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/pipelines/project-b/runs/run-1',
          search: '?tab=metrics&workspace=project-b',
          hash: '#logs',
        },
        { replace: true },
      );
    });

    it('should discard the route suffix, query and hash when route state preservation is off', () => {
      mockUseLocation.mockReturnValue({
        pathname: '/pipelines/project-a/runs/run-1',
        search: '?pipeline_version=3',
        hash: '#logs',
      } as ReturnType<typeof useLocation>);
      const { rerender } = renderHook(
        ({ activeProjectName }: { activeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName: 'project-a',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (name) => `/pipelines/${name}`,
            preserveRouteState: false,
          }),
        { initialProps: { activeProjectName: 'project-a' } },
      );

      rerender({ activeProjectName: 'project-b' });

      // Another project's run id and query would request a resource that does not belong to it.
      expect(navigate).toHaveBeenCalledWith(
        { pathname: '/pipelines/project-b', search: '', hash: '' },
        { replace: true },
      );
    });

    it('should parse query and hash from a custom project path when route state preservation is off', () => {
      const { rerender } = renderHook(
        ({ activeProjectName }: { activeProjectName: string }) =>
          useWorkingProjectRouteSync({
            activeProjectName,
            routeProjectName: 'project-a',
            projects,
            selectProject,
            enabled: true,
            getProjectPath: (name) => `/mcp-registry?workspace=${name}#details`,
            preserveRouteState: false,
          }),
        { initialProps: { activeProjectName: 'project-a' } },
      );

      rerender({ activeProjectName: 'project-b' });

      expect(navigate).toHaveBeenCalledWith(
        {
          pathname: '/mcp-registry',
          search: '?workspace=project-b',
          hash: '#details',
        },
        { replace: true },
      );
    });
  });

  const noNavigationCases: NoNavigationCase[] = [
    {
      name: 'route synchronization is disabled',
      activeProjectName: 'project-b',
      routeProjectName: 'project-a',
      enabled: false,
      getProjectPath: (name: string) => `/assets/${name}`,
    },
    {
      name: 'the consumer opts out for a global route',
      activeProjectName: 'project-b',
      routeProjectName: 'project-a',
      enabled: true,
      getProjectPath: null,
    },
    {
      name: 'the active project is unavailable',
      activeProjectName: '',
      routeProjectName: 'project-a',
      enabled: true,
      getProjectPath: (name: string) => `/assets/${name}`,
    },
    {
      name: 'the current project is unavailable',
      activeProjectName: 'project-b',
      routeProjectName: '',
      enabled: true,
      getProjectPath: (name: string) => `/assets/${name}`,
    },
    {
      name: 'the route already matches the active project',
      activeProjectName: 'project-a',
      routeProjectName: 'project-a',
      enabled: true,
      getProjectPath: (name: string) => `/assets/${name}`,
    },
    {
      name: 'the target location already matches the current location',
      activeProjectName: 'project-b',
      routeProjectName: 'project-a',
      enabled: true,
      getProjectPath: (name: string) => `/assets/${name}`,
    },
  ];

  it.each(noNavigationCases)(
    'should not navigate when $name',
    ({ activeProjectName, routeProjectName, enabled, getProjectPath }) => {
      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName,
          projects,
          selectProject,
          enabled,
          getProjectPath,
        }),
      );

      expect(navigate).not.toHaveBeenCalled();
      if (getProjectPath === null) {
        expect(selectProject).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    {
      name: 'route synchronization is disabled',
      enabled: false,
      getProjectPath: (projectName: string) => `/assets/${projectName}`,
    },
    { name: 'route path opt-out', enabled: true, getProjectPath: null },
  ])('should not register a route when $name', ({ enabled, getProjectPath }) => {
    const registerProjectRouteSync = jest.fn(() => jest.fn());

    renderHook(() =>
      useWorkingProjectRouteSync({
        activeProjectName: 'project-a',
        routeProjectName: 'project-b',
        projects,
        selectProject,
        enabled,
        getProjectPath,
        registerProjectRouteSync,
      }),
    );

    expect(registerProjectRouteSync).not.toHaveBeenCalled();
  });

  it('should preserve route registration for an equivalent project array and update it when names change', () => {
    const registerProjectRouteSync = jest.fn(() => jest.fn());
    const getProjectPath = (projectName: string) => `/assets/${projectName}`;
    const { rerender } = renderHook(
      ({ currentProjects }: { currentProjects: readonly { name: string }[] }) =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName: 'project-a',
          projects: currentProjects,
          selectProject,
          enabled: true,
          getProjectPath,
          registerProjectRouteSync,
        }),
      { initialProps: { currentProjects: projects } },
    );

    const initialRegistrationCount = registerProjectRouteSync.mock.calls.length;

    rerender({ currentProjects: [{ name: 'project-a' }, { name: 'project-b' }] });
    expect(registerProjectRouteSync).toHaveBeenCalledTimes(initialRegistrationCount);

    rerender({ currentProjects: [{ name: 'project-a' }, { name: 'project-c' }] });
    expect(registerProjectRouteSync).toHaveBeenCalledTimes(initialRegistrationCount + 1);
    expect(registerProjectRouteSync).toHaveBeenLastCalledWith({
      kind: 'project',
      name: 'project-a',
    });
  });

  describe('route registration contract', () => {
    type RegisterProjectRouteSync = NonNullable<
      WorkingProjectRouteSyncOptions['registerProjectRouteSync']
    >;

    const getProjectPath = (projectName: string) => `/pipelines/${projectName}`;

    const renderRouteRegistration = (routeProjectName: string) => {
      const registerProjectRouteSync = jest.fn<
        ReturnType<RegisterProjectRouteSync>,
        Parameters<RegisterProjectRouteSync>
      >(() => () => undefined);

      renderHook(() =>
        useWorkingProjectRouteSync({
          activeProjectName: 'project-a',
          routeProjectName,
          projects,
          selectProject,
          enabled: true,
          getProjectPath,
          registerProjectRouteSync,
        }),
      );

      return registerProjectRouteSync;
    };

    it('should recover an invalid route to the project name the host passes', () => {
      const registerProjectRouteSync = renderRouteRegistration('unknown');

      const registered = registerProjectRouteSync.mock.calls[0][0];
      expect(registered).toEqual({ kind: 'invalid', recover: expect.any(Function) });
      if (registered?.kind !== 'invalid') {
        throw new Error(
          `expected an invalid route registration, received ${JSON.stringify(registered)}`,
        );
      }
      expect(navigate).not.toHaveBeenCalled();

      // The host decides which project to fall back to, so recovery must follow its argument
      // instead of the project that happens to be active.
      act(() => {
        registered.recover?.('project-b');
      });

      expect(navigate).toHaveBeenCalledTimes(1);
      expect(navigate).toHaveBeenCalledWith(getProjectPath('project-b'), { replace: true });
    });

    it('should register a valid route project without a recovery handler', () => {
      const registerProjectRouteSync = renderRouteRegistration('project-b');

      const registered = registerProjectRouteSync.mock.calls[0][0];
      expect(registered).toStrictEqual({ kind: 'project', name: 'project-b' });
      expect(registered).not.toHaveProperty('recover');
    });
  });

  it('should navigate using a custom query-based project location', () => {
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectLocation: (projectName) => ({
            pathname: '/mlflow-bff/main-view',
            search: `?tab=overview&workspace=${encodeURIComponent(projectName)}`,
            hash: '#details',
          }),
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    rerender({ activeProjectName: 'project-b' });

    expect(navigate).toHaveBeenCalledWith(
      {
        pathname: '/mlflow-bff/main-view',
        search: '?tab=overview&workspace=project-b',
        hash: '#details',
      },
      { replace: true },
    );
  });

  it('should prefer a custom project location over the generic path options', () => {
    const buildCustomProjectLocation = jest.fn((projectName: string) => ({
      pathname: '/custom-project-route',
      search: `?customProject=${encodeURIComponent(projectName)}`,
      hash: '#custom',
    }));
    const { rerender } = renderHook(
      ({ activeProjectName }: { activeProjectName: string }) =>
        useWorkingProjectRouteSync({
          activeProjectName,
          routeProjectName: 'project-a',
          projects,
          selectProject,
          enabled: true,
          getProjectPath: (projectName) => `/generic-route/${projectName}`,
          projectQueryParam: 'workspace',
          preserveRouteState: false,
          getProjectLocation: buildCustomProjectLocation,
        }),
      { initialProps: { activeProjectName: 'project-a' } },
    );

    rerender({ activeProjectName: 'project-b' });

    expect(buildCustomProjectLocation).toHaveBeenCalledWith('project-b');
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate).toHaveBeenCalledWith(
      {
        pathname: '/custom-project-route',
        search: '?customProject=project-b',
        hash: '#custom',
      },
      { replace: true },
    );
    expect(navigate).not.toHaveBeenCalledWith(
      expect.objectContaining({ pathname: '/generic-route/project-b' }),
      expect.anything(),
    );
  });

  it('should recover an invalid route using a custom query-based location', () => {
    type RegisterProjectRouteSync = NonNullable<
      WorkingProjectRouteSyncOptions['registerProjectRouteSync']
    >;
    const registerProjectRouteSync = jest.fn<
      ReturnType<RegisterProjectRouteSync>,
      Parameters<RegisterProjectRouteSync>
    >(() => () => undefined);

    renderHook(() =>
      useWorkingProjectRouteSync({
        activeProjectName: 'project-a',
        routeProjectName: 'unknown-project',
        projects,
        selectProject,
        enabled: true,
        getProjectLocation: (projectName) => ({
          pathname: '/mlflow-bff/main-view',
          search: `?workspace=${encodeURIComponent(projectName)}`,
        }),
        registerProjectRouteSync,
      }),
    );

    const registered = registerProjectRouteSync.mock.calls[0][0];
    expect(registered?.kind).toBe('invalid');

    if (registered?.kind === 'invalid') {
      act(() => registered.recover?.('project-b'));
    }

    expect(navigate).toHaveBeenCalledWith(
      {
        pathname: '/mlflow-bff/main-view',
        search: '?workspace=project-b',
      },
      { replace: true },
    );
  });
});
