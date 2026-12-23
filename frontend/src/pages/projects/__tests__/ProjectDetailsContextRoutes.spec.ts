import { isProjectDetailsOverviewPath } from '#~/pages/projects/ProjectDetailsContext';

describe('isProjectDetailsOverviewPath', () => {
  it.each(['/projects/project-a', '/projects/project-a/'])(
    'should recognize project overview path %s',
    (pathname) => {
      expect(isProjectDetailsOverviewPath(pathname, 'project-a')).toBe(true);
    },
  );

  it('should not recognize a project child route', () => {
    expect(isProjectDetailsOverviewPath('/projects/project-a/spawner', 'project-a')).toBe(false);
  });

  it('should not recognize a different project overview', () => {
    expect(isProjectDetailsOverviewPath('/projects/project-b', 'project-a')).toBe(false);
  });
});
