import { renderHook } from '@testing-library/react';
import type { TrackEvent } from '@odh-dashboard/analytics/types';
import { useTrackWorkingProjectChange } from '../useTrackWorkingProjectChange';

describe('useTrackWorkingProjectChange', () => {
  const trackEvent = jest.fn<ReturnType<TrackEvent>, Parameters<TrackEvent>>();
  const getEventProperties = (projectName: string) => ({ projectName });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  const renderProjectHook = (initialProps: {
    enabled: boolean;
    projectName?: string;
    routeProjectName?: string;
  }) =>
    renderHook(
      (props: typeof initialProps) =>
        useTrackWorkingProjectChange({
          ...props,
          trackEvent,
          eventName: 'Project switched',
          getEventProperties,
        }),
      { initialProps },
    );

  it('should not track the initial project or an unchanged project', () => {
    const hook = renderProjectHook({ enabled: true, projectName: 'project-a' });

    hook.rerender({ enabled: true, projectName: 'project-a' });

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('should track a defined project change with the configured event and properties', () => {
    const hook = renderProjectHook({ enabled: true, projectName: 'project-a' });

    hook.rerender({ enabled: true, projectName: 'project-b' });

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('Project switched', { projectName: 'project-b' });
  });

  it('should not track the project change caused by URL synchronization', () => {
    const hook = renderProjectHook({
      enabled: true,
      projectName: 'project-a',
      routeProjectName: 'project-b',
    });

    hook.rerender({
      enabled: true,
      projectName: 'project-b',
      routeProjectName: 'project-b',
    });

    expect(trackEvent).not.toHaveBeenCalled();

    hook.rerender({
      enabled: true,
      projectName: 'project-c',
      routeProjectName: 'project-b',
    });

    expect(trackEvent).toHaveBeenCalledWith('Project switched', { projectName: 'project-c' });
  });

  it('should not track project changes while disabled', () => {
    const hook = renderProjectHook({ enabled: false, projectName: 'project-a' });

    hook.rerender({ enabled: false, projectName: 'project-b' });

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('should establish a fresh baseline when UPS becomes enabled', () => {
    const hook = renderProjectHook({ enabled: false, projectName: 'project-a' });

    hook.rerender({ enabled: true, projectName: 'project-b' });

    expect(trackEvent).not.toHaveBeenCalled();
  });

  it('should track a change after a transient undefined project', () => {
    const hook = renderProjectHook({ enabled: true, projectName: 'project-a' });

    hook.rerender({ enabled: true, projectName: undefined });
    hook.rerender({ enabled: true, projectName: 'project-b' });

    expect(trackEvent).toHaveBeenCalledTimes(1);
    expect(trackEvent).toHaveBeenCalledWith('Project switched', { projectName: 'project-b' });
  });

  it('should track each subsequent project change exactly once', () => {
    const hook = renderProjectHook({ enabled: true, projectName: 'project-a' });

    hook.rerender({ enabled: true, projectName: 'project-b' });
    hook.rerender({ enabled: true, projectName: 'project-c' });
    hook.rerender({ enabled: true, projectName: 'project-c' });

    expect(trackEvent).toHaveBeenCalledTimes(2);
    expect(trackEvent).toHaveBeenNthCalledWith(1, 'Project switched', {
      projectName: 'project-b',
    });
    expect(trackEvent).toHaveBeenNthCalledWith(2, 'Project switched', {
      projectName: 'project-c',
    });
  });
});
