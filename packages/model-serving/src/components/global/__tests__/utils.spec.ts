import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { WorkingProjectStatusValue } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import {
  getProjectsByName,
  getSelectedWorkingProject,
  getWorkingProjectLoadError,
  isInvalidWorkingProjectRoute,
  isWorkingProjectRouteSelectionPending,
} from '../utils';

describe('getProjectsByName', () => {
  it('returns full project resources matching route projects', () => {
    const projectA = mockProjectK8sResource({ k8sName: 'project-a' });
    const projectB = mockProjectK8sResource({ k8sName: 'project-b' });

    expect(getProjectsByName([projectA, projectB], [{ name: 'project-b' }])).toEqual(
      new Map([['project-b', projectB]]),
    );
  });

  it('returns an empty map when no route projects exist', () => {
    const project = mockProjectK8sResource({ k8sName: 'project-a' });

    expect(getProjectsByName([project], [])).toEqual(new Map());
  });
});

describe('isInvalidWorkingProjectRoute', () => {
  it('identifies an unknown project after project loading completes', () => {
    expect(
      isInvalidWorkingProjectRoute(
        true,
        'unknown',
        ['project-a'],
        WorkingProjectStatusValue.Listed,
      ),
    ).toBe(true);
  });

  it('does not identify a route while projects are loading', () => {
    expect(
      isInvalidWorkingProjectRoute(true, 'unknown', [], WorkingProjectStatusValue.Loading),
    ).toBe(false);
  });

  it('does not identify an unknown route when unified routing is disabled', () => {
    expect(
      isInvalidWorkingProjectRoute(
        false,
        'unknown',
        ['project-a'],
        WorkingProjectStatusValue.Listed,
      ),
    ).toBe(false);
  });
});

describe('isWorkingProjectRouteSelectionPending', () => {
  it('should wait while the working project is loading', () => {
    expect(
      isWorkingProjectRouteSelectionPending(
        true,
        'project-b',
        undefined,
        WorkingProjectStatusValue.Loading,
      ),
    ).toBe(true);
  });

  it('should wait when no working project is selected', () => {
    expect(
      isWorkingProjectRouteSelectionPending(
        true,
        'project-b',
        undefined,
        WorkingProjectStatusValue.NoProjectSelected,
      ),
    ).toBe(true);
  });

  it('should not wait when the route is invalid', () => {
    expect(
      isWorkingProjectRouteSelectionPending(
        true,
        'project-b',
        undefined,
        WorkingProjectStatusValue.RouteInvalid,
      ),
    ).toBe(false);
  });

  it('should not wait when the project source fails', () => {
    expect(
      isWorkingProjectRouteSelectionPending(
        true,
        'project-b',
        undefined,
        WorkingProjectStatusValue.ProjectSourceError,
      ),
    ).toBe(false);
  });
});

describe('getWorkingProjectLoadError', () => {
  it('returns an error for an enabled project source failure', () => {
    expect(getWorkingProjectLoadError(true, WorkingProjectStatusValue.ProjectSourceError)).toEqual(
      new Error('Unable to load projects'),
    );
  });

  it('does not return an error for other statuses or legacy mode', () => {
    expect(getWorkingProjectLoadError(true, WorkingProjectStatusValue.Listed)).toBeUndefined();
    expect(
      getWorkingProjectLoadError(false, WorkingProjectStatusValue.ProjectSourceError),
    ).toBeUndefined();
  });
});

describe('getSelectedWorkingProject', () => {
  const projectA = mockProjectK8sResource({ k8sName: 'project-a' });
  const projectB = mockProjectK8sResource({ k8sName: 'project-b' });
  const projectsByName = new Map([
    ['project-a', projectA],
    ['project-b', projectB],
  ]);
  const routeProjects = [{ name: 'project-a' }, { name: 'project-b' }];

  it('selects project named by route', () => {
    expect(
      getSelectedWorkingProject('project-b', 'project-a', routeProjects, projectsByName),
    ).toEqual([projectB]);
  });

  it('uses active project when route has no project', () => {
    expect(
      getSelectedWorkingProject(undefined, 'project-a', routeProjects, projectsByName),
    ).toEqual([projectA]);
  });

  it('returns no projects for an unknown selection', () => {
    expect(
      getSelectedWorkingProject('unknown', 'project-a', routeProjects, projectsByName),
    ).toEqual([]);
  });

  it('returns no projects when route and active project are unavailable', () => {
    expect(getSelectedWorkingProject(undefined, undefined, routeProjects, projectsByName)).toEqual(
      [],
    );
  });
});
