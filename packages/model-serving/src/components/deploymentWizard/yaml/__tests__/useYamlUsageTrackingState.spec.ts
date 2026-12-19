import { renderHook } from '@odh-dashboard/jest-config/hooks';
import { useYamlUsageTrackingState } from '../useYamlUsageTrackingState';

type YamlViewSession = Parameters<typeof useYamlUsageTrackingState>[0];

const renderYamlUsage = (session: Partial<YamlViewSession> = {}) =>
  renderHook((props: YamlViewSession) => useYamlUsageTrackingState(props), {
    initialProps: { viewMode: 'form', isYAMLViewerEnabled: true, ...session },
  });

describe('useYamlUsageTrackingState', () => {
  it('should report no YAML usage for a session that stayed in the form', () => {
    const hook = renderYamlUsage();

    expect(hook.result.current.getProperties()).toEqual({
      yamlOpened: false,
      yamlEdited: false,
      yamlReverted: false,
      finalViewMode: 'form',
    });
  });

  it('should set only the marked flag, however often it is marked', () => {
    const hook = renderYamlUsage({ viewMode: 'yaml-edit' });

    hook.result.current.mark('yamlEdited');
    hook.result.current.mark('yamlEdited');

    expect(hook.result.current.getProperties()).toEqual({
      yamlOpened: false,
      yamlEdited: true,
      yamlReverted: false,
      finalViewMode: 'yaml',
    });
  });

  it.each(['yaml-preview', 'yaml-edit'] as const)(
    'should report %s as the yaml view',
    (viewMode) => {
      const hook = renderYamlUsage({ viewMode });

      expect(hook.result.current.getProperties()?.finalViewMode).toBe('yaml');
    },
  );

  it('should keep what was marked when the view changes and report the latest view', () => {
    const hook = renderYamlUsage();

    hook.result.current.mark('yamlOpened');
    hook.rerender({ viewMode: 'yaml-edit', isYAMLViewerEnabled: true });
    hook.result.current.mark('yamlEdited');
    hook.rerender({ viewMode: 'form', isYAMLViewerEnabled: true });

    expect(hook.result.current.getProperties()).toEqual({
      yamlOpened: true,
      yamlEdited: true,
      yamlReverted: false,
      finalViewMode: 'form',
    });
  });

  it('should not count a change the read-only preview reports as an edit', () => {
    const hook = renderYamlUsage({ viewMode: 'yaml-preview' });

    hook.result.current.mark('yamlEdited');

    expect(hook.result.current.getProperties()?.yamlEdited).toBe(false);
  });

  it('should only count a revert once there are edits to discard', () => {
    const hook = renderYamlUsage({ viewMode: 'yaml-edit' });

    hook.result.current.mark('yamlReverted');
    expect(hook.result.current.getProperties()?.yamlReverted).toBe(false);

    hook.result.current.mark('yamlEdited');
    hook.result.current.mark('yamlReverted');
    expect(hook.result.current.getProperties()).toEqual({
      yamlOpened: false,
      yamlEdited: true,
      yamlReverted: true,
      finalViewMode: 'yaml',
    });
  });

  it('should report nothing when the YAML viewer is not enabled', () => {
    const hook = renderYamlUsage({ isYAMLViewerEnabled: false });

    expect(hook.result.current.getProperties()).toBeUndefined();
  });

  it('should not re-render or change identity when marking', () => {
    const hook = renderYamlUsage({ viewMode: 'yaml-edit' });

    hook.result.current.mark('yamlEdited');
    hook.rerender({ viewMode: 'yaml-edit', isYAMLViewerEnabled: true });

    expect(hook).hookToBeStable();
    expect(hook).hookToHaveUpdateCount(2);
  });
});
