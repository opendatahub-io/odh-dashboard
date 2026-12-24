import * as React from 'react';
import { act, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { RouteProjectKindValue } from '@odh-dashboard/foundation';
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
      <span data-testid={`${label}-source-error`}>{selection.sourceError?.message ?? 'none'}</span>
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

const ProjectDetailsNavigationConsumer: React.FC = () => {
  const navigate = useNavigate();
  const { registerProjectNavigation } = useWorkingProject();

  React.useLayoutEffect(
    () =>
      registerProjectNavigation?.((selectedProject, transaction) => {
        navigate(`/projects/${selectedProject.name}`, { replace: true });
        transaction.commit();
      }),
    [navigate, registerProjectNavigation],
  );

  return null;
};

const LocationConsumer: React.FC = () => {
  const location = useLocation();
  return <span data-testid="route-location">{location.pathname}</span>;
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

  describe('project details route synchronization', () => {
    it('should follow repeated masthead switches from project A to B to C', () => {
      const projects = [project('project-a'), project('project-b'), project('project-c')];
      const context: ProjectsContextType = {
        projects,
        modelServingProjects: projects,
        nonActiveProjects: [],
        preferredProject: projects[0],
        updatePreferredProject: jest.fn(),
        loaded: true,
        loadError: undefined,
        waitForProject: () => Promise.resolve(),
      };

      render(
        <MemoryRouter initialEntries={['/projects/project-a']}>
          <ProjectsContext.Provider value={context}>
            <RhoaiWorkingProjectAdapter>
              <ProjectDetailsNavigationConsumer />
              <LocationConsumer />
              <Consumer label="route" />
            </RhoaiWorkingProjectAdapter>
          </ProjectsContext.Provider>
        </MemoryRouter>,
      );

      localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('project-b'));
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: PREFERRED_NAMESPACE_STORAGE_KEY,
            newValue: JSON.stringify('project-b'),
            storageArea: localStorage,
          }),
        );
      });
      expect(screen.getByTestId('route-location')).toHaveTextContent('/projects/project-b');

      localStorage.setItem(PREFERRED_NAMESPACE_STORAGE_KEY, JSON.stringify('project-c'));
      act(() => {
        window.dispatchEvent(
          new StorageEvent('storage', {
            key: PREFERRED_NAMESPACE_STORAGE_KEY,
            newValue: JSON.stringify('project-c'),
            storageArea: localStorage,
          }),
        );
      });
      expect(screen.getByTestId('route-location')).toHaveTextContent('/projects/project-c');
    });
  });

  it('should map resource names and optional display names without changing source records', () => {
    const source = project('alpha', 'Alpha');
    expect(toWorkingProjectIdentity(source)).toEqual({
      name: 'alpha',
      displayName: 'Alpha',
      project: source,
    });
    const beta = project('beta', '');
    expect(toWorkingProjectIdentity(beta)).toEqual({ name: 'beta', project: beta });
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
    expect(selection.activeProject).toEqual({
      name: 'a',
      displayName: 'New label',
      project: expect.objectContaining({ metadata: expect.objectContaining({ name: 'a' }) }),
    });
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
      expect(screen.getByTestId('masthead-source-error')).toHaveTextContent(
        error?.message ?? 'none',
      );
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
