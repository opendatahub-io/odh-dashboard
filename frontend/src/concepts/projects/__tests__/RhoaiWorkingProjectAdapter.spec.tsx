import * as React from 'react';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter } from 'react-router-dom';
import { RouteProjectKindValue, type RouteProjectInput } from '@odh-dashboard/foundation';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  ProjectsContext,
  type ProjectsContextType,
} from '@odh-dashboard/ui-core/context/ProjectsContext';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { PREFERRED_NAMESPACE_STORAGE_KEY } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import RhoaiWorkingProjectAdapter from '#~/concepts/projects/RhoaiWorkingProjectAdapter';
import { toWorkingProjectIdentity } from '#~/concepts/projects/workingProjectAdapterUtils';

const project = (name: string, displayName = name, isDSProject = true): ProjectKind =>
  mockProjectK8sResource({ k8sName: name, displayName, isDSProject });

let selection: ReturnType<typeof useWorkingProject>;
const Consumer: React.FC<{ label: string }> = ({ label }) => {
  selection = useWorkingProject();
  return (
    <>
      <span data-testid={label}>{selection.activeProject?.name ?? 'none'}</span>
      <span data-testid={`${label}-status`}>{selection.status}</span>
    </>
  );
};

const RouteRegistrationConsumer: React.FC<{
  route: Parameters<
    NonNullable<ReturnType<typeof useWorkingProject>['registerProjectRouteSync']>
  >[0];
}> = ({ route }) => {
  const { registerProjectRouteSync } = useWorkingProject();
  React.useLayoutEffect(() => registerProjectRouteSync?.(route), [registerProjectRouteSync, route]);
  return null;
};

const RouteSelectionConsumer: React.FC<{ route: RouteProjectInput }> = ({ route }) => {
  const { registerProjectRouteSync, selectProject } = useWorkingProject();
  React.useLayoutEffect(() => registerProjectRouteSync?.(route), [registerProjectRouteSync, route]);
  React.useLayoutEffect(() => {
    if (route?.kind === RouteProjectKindValue.Project) {
      selectProject({ name: route.name });
    }
  }, [route, selectProject]);
  return null;
};

const Harness: React.FC<{
  source: ProjectKind[];
  loaded?: boolean;
  error?: Error;
  onUpdate?: (project: ProjectKind | null) => void;
  initialEntry?: string;
}> = ({ source, loaded = true, error, onUpdate, initialEntry = '/' }) => {
  const [preferred, setPreferred] = React.useState<ProjectKind | null>(null);
  const update = React.useCallback(
    (next: ProjectKind | null) => {
      setPreferred(next);
      onUpdate?.(next);
    },
    [onUpdate],
  );
  const context: ProjectsContextType = React.useMemo(
    () => ({
      projects: source,
      modelServingProjects: source,
      nonActiveProjects: [],
      preferredProject: preferred,
      updatePreferredProject: update,
      loaded,
      loadError: error,
      waitForProject: () => Promise.resolve(),
    }),
    [source, preferred, update, loaded, error],
  );
  return (
    <MemoryRouter initialEntries={[initialEntry]}>
      <ProjectsContext.Provider value={context}>
        <RhoaiWorkingProjectAdapter>
          <Consumer label="masthead" />
          <Consumer label="route" />
        </RhoaiWorkingProjectAdapter>
      </ProjectsContext.Provider>
    </MemoryRouter>
  );
};

describe('RHOAI working project adapter', () => {
  beforeEach(() => localStorage.clear());

  it('should map resource names and optional display names without changing source records', () => {
    const source = project('alpha', 'Alpha');
    expect(toWorkingProjectIdentity(source)).toEqual({ name: 'alpha', displayName: 'Alpha' });
    expect(toWorkingProjectIdentity(project('beta', ''))).toEqual({ name: 'beta' });
  });

  it('should resolve and update both consumers using the existing preferred source', () => {
    const projects = [project('team', 'A Team', false), project('ai', 'AI project')];
    const update = jest.fn();
    render(<Harness source={projects} onUpdate={update} />);
    expect(update).toHaveBeenCalledWith(projects[1]);
    expect(screen.getByTestId('masthead')).toHaveTextContent('ai');
    expect(screen.getByTestId('route')).toHaveTextContent('ai');
    act(() => selection.selectProject({ name: 'team', displayName: 'forged' }));
    expect(update).toHaveBeenLastCalledWith(projects[0]);
    expect(screen.getByTestId('route')).toHaveTextContent('team');
    act(() => selection.selectProject({ name: 'missing' }));
    expect(update).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('masthead')).toHaveTextContent('team');
  });

  it('should restore a valid stored project and ignore an invalid stored identity', () => {
    const source = [project('a'), project('b')];
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, 'b');
    const update = jest.fn();
    const { unmount } = render(<Harness source={source} onUpdate={update} />);
    expect(update).toHaveBeenCalledWith(source[1]);
    unmount();
    localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, 'missing');
    render(<Harness source={source} onUpdate={update} />);
    expect(update).toHaveBeenLastCalledWith(source[0]);
  });

  it('should keep shared user selection synchronous', () => {
    const source = [project('a'), project('b')];
    const update = jest.fn();
    render(<Harness source={source} onUpdate={update} />);
    act(() => {
      expect(selection.selectProject({ name: 'b' })).toBeUndefined();
    });
    expect(update).toHaveBeenLastCalledWith(source[1]);
    expect(screen.getByTestId('masthead')).toHaveTextContent('b');
    expect(screen.getByTestId('route')).toHaveTextContent('b');
  });

  it('should update the display label from refreshed source records without changing selection', () => {
    const source = [project('a', 'Old label')];
    const update = jest.fn();
    const { rerender } = render(<Harness source={source} onUpdate={update} />);
    expect(selection.activeProject?.displayName).toBe('Old label');
    rerender(<Harness source={[project('a', 'New label')]} onUpdate={update} />);
    expect(selection.activeProject).toEqual({ name: 'a', displayName: 'New label' });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('should hide stale active state during loading, error, empty, and removal', () => {
    const a = project('a');
    const b = project('b');
    const update = jest.fn();
    const view = (source: ProjectKind[], loaded = true, error?: Error) => (
      <Harness source={source} loaded={loaded} error={error} onUpdate={update} />
    );
    const { rerender } = render(view([a, b]));
    expect(screen.getByTestId('route')).toHaveTextContent('a');
    expect(selection.status).toBe('listed');
    rerender(view([a, b], false));
    expect(screen.getByTestId('route')).toHaveTextContent('none');
    expect(selection.status).toBe('loading');
    act(() => selection.selectProject({ name: 'b' }));
    expect(update).toHaveBeenCalledTimes(1);
    rerender(view([a, b], true, new Error('unavailable')));
    expect(screen.getByTestId('route')).toHaveTextContent('none');
    expect(selection.status).toBe('project-source-error');
    rerender(view([b]));
    expect(screen.getByTestId('route')).toHaveTextContent('b');
    rerender(view([]));
    expect(screen.getByTestId('route')).toHaveTextContent('none');
    expect(selection.status).toBe('empty-list');
    act(() => selection.selectProject({ name: 'b' }));
    expect(update).toHaveBeenCalledTimes(2);
  });

  it('should not commit an unknown identity when storage is inaccessible', () => {
    const source = [project('a')];
    const storage = jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const update = jest.fn();
    render(<Harness source={source} onUpdate={update} />);
    act(() => selection.selectProject({ name: 'invalid' }));
    expect(update).toHaveBeenCalledTimes(1);
    storage.mockRestore();
  });

  it('should keep another invalid route registration after recovering the active route', () => {
    const recoverActiveRoute = jest.fn();
    const recoverOtherRoute = jest.fn();
    const source = [project('available-project')];

    render(
      <MemoryRouter initialEntries={['/']}>
        <ProjectsContext.Provider
          value={{
            projects: source,
            modelServingProjects: source,
            nonActiveProjects: [],
            preferredProject: null,
            updatePreferredProject: jest.fn(),
            loaded: true,
            loadError: undefined,
            waitForProject: () => Promise.resolve(),
          }}
        >
          <RhoaiWorkingProjectAdapter>
            <RouteRegistrationConsumer
              route={{ kind: RouteProjectKindValue.Invalid, recover: recoverActiveRoute }}
            />
            <RouteRegistrationConsumer
              route={{ kind: RouteProjectKindValue.Invalid, recover: recoverOtherRoute }}
            />
            <Consumer label="masthead" />
          </RhoaiWorkingProjectAdapter>
        </ProjectsContext.Provider>
      </MemoryRouter>,
    );

    act(() => selection.selectProject({ name: 'available-project' }));

    expect(recoverActiveRoute).not.toHaveBeenCalled();
    expect(recoverOtherRoute).toHaveBeenCalledWith('available-project');
  });

  it('should not recover a replaced invalid route when the new route selects its project', () => {
    const recoverInvalidRoute = jest.fn();
    const update = jest.fn();
    const source = [project('a'), project('b')];
    const tree = (route: RouteProjectInput) => (
      <MemoryRouter initialEntries={['/']}>
        <ProjectsContext.Provider
          value={{
            projects: source,
            modelServingProjects: source,
            nonActiveProjects: [],
            preferredProject: null,
            updatePreferredProject: update,
            loaded: true,
            loadError: undefined,
            waitForProject: () => Promise.resolve(),
          }}
        >
          <RhoaiWorkingProjectAdapter>
            <RouteSelectionConsumer route={route} />
          </RhoaiWorkingProjectAdapter>
        </ProjectsContext.Provider>
      </MemoryRouter>
    );

    const { rerender } = render(
      tree({ kind: RouteProjectKindValue.Invalid, recover: recoverInvalidRoute }),
    );
    rerender(tree({ kind: RouteProjectKindValue.Project, name: 'b' }));

    expect(recoverInvalidRoute).not.toHaveBeenCalled();
    expect(update).toHaveBeenLastCalledWith(source[1]);
  });

  it.each([
    {
      name: 'loading',
      loaded: false,
      error: undefined,
      expectedStatus: WorkingProjectStatusValue.Loading,
    },
    {
      name: 'project source error',
      loaded: true,
      error: new Error('unavailable'),
      expectedStatus: WorkingProjectStatusValue.ProjectSourceError,
    },
    {
      name: 'loaded invalid route',
      loaded: true,
      error: undefined,
      expectedStatus: WorkingProjectStatusValue.RouteInvalid,
    },
  ])(
    'should report the correct status for an invalid project route while $name',
    ({ loaded, error, expectedStatus }) => {
      render(
        <Harness
          source={[project('available-project')]}
          loaded={loaded}
          error={error}
          initialEntry="/projects/missing-project"
        />,
      );

      expect(screen.getByTestId('masthead-status')).toHaveTextContent(expectedStatus);
    },
  );

  it('should not classify a project route as invalid while projects are loading', () => {
    render(<Harness source={[]} loaded={false} initialEntry="/projects/project-b/models" />);

    expect(screen.getByTestId('masthead-status')).toHaveTextContent(
      WorkingProjectStatusValue.Loading,
    );
    expect(screen.getByTestId('route')).toHaveTextContent('none');
  });
});
