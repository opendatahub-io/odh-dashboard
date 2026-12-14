import { renderHook } from '@testing-library/react';
import { DeploymentMode, useModularArchContext, useNamespaceSelector } from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useGuardrailsNamespace } from '~/app/hooks/useGuardrailsNamespace';

jest.mock('mod-arch-core', () => ({
  DeploymentMode: { Federated: 'federated', Standalone: 'standalone' },
  useModularArchContext: jest.fn(),
  useNamespaceSelector: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: { Loading: 'loading' },
  useWorkingProject: jest.fn(),
}));

describe('useGuardrailsNamespace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: true } as ReturnType<typeof useIsAreaAvailable>);
    jest.mocked(useModularArchContext).mockReturnValue({
      config: { deploymentMode: DeploymentMode.Federated },
    } as ReturnType<typeof useModularArchContext>);
    jest.mocked(useWorkingProject).mockReturnValue({
      activeProject: { name: 'working-project' },
      projects: [{ name: 'working-project', displayName: 'Working project' }],
      status: 'listed',
      selectProject: jest.fn(),
    });
    jest.mocked(useNamespaceSelector).mockReturnValue({
      namespaces: [{ name: 'legacy-project' }],
      namespacesLoaded: false,
      namespacesLoadError: new Error('Namespace listing forbidden'),
      preferredNamespace: { name: 'legacy-project' },
      updatePreferredNamespace: jest.fn(),
      clearStoredNamespace: jest.fn(),
    });
  });

  it('should preserve the local selector when UPS is disabled', () => {
    jest
      .mocked(useIsAreaAvailable)
      .mockReturnValue({ status: false } as ReturnType<typeof useIsAreaAvailable>);
    const { result } = renderHook(useGuardrailsNamespace);
    expect(result.current).toBe(jest.mocked(useNamespaceSelector).mock.results[0].value);
    expect(result.current.namespacesLoadError?.message).toBe('Namespace listing forbidden');
  });

  it('should adapt the selector contract to the masthead projects', () => {
    const { result } = renderHook(useGuardrailsNamespace);
    expect(result.current.preferredNamespace).toEqual({
      name: 'working-project',
      displayName: 'Working project',
    });
    expect(result.current.namespaces).toEqual([
      { name: 'working-project', displayName: 'Working project' },
    ]);
    expect(result.current.namespacesLoaded).toBe(true);
    expect(result.current.namespacesLoadError).toBeUndefined();
    expect(result.current.initializationError).toBeUndefined();
    expect(useNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: false });
  });

  it('should not fall back to a stored namespace when UPS has no selection', () => {
    jest.mocked(useWorkingProject).mockReturnValue({ ...useWorkingProject(), activeProject: null });
    const { result } = renderHook(useGuardrailsNamespace);
    expect(result.current.preferredNamespace).toBeUndefined();
  });

  it('should preserve standalone selection even when the UPS flag is enabled', () => {
    jest.mocked(useModularArchContext).mockReturnValue({
      config: { deploymentMode: DeploymentMode.Standalone },
    } as ReturnType<typeof useModularArchContext>);
    const { result } = renderHook(useGuardrailsNamespace);
    expect(result.current).toBe(jest.mocked(useNamespaceSelector).mock.results[0].value);
    expect(useNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: true });
  });

  it('should reflect loading of the shared project source', () => {
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      status: 'loading',
      projects: [],
      activeProject: null,
    });
    const { result } = renderHook(useGuardrailsNamespace);
    expect(result.current.namespacesLoaded).toBe(false);
    expect(result.current.namespaces).toEqual([]);
    expect(result.current.preferredNamespace).toBeUndefined();
  });

  it('should use the project name when no display name is provided and keep the list stable', () => {
    jest.mocked(useWorkingProject).mockReturnValue({
      ...useWorkingProject(),
      projects: [{ name: 'working-project' }],
    });
    let renders = 0;
    const { result, rerender } = renderHook(() => {
      renders += 1;
      return useGuardrailsNamespace();
    });
    const { namespaces } = result.current;
    expect(result.current.preferredNamespace).toEqual({
      name: 'working-project',
      displayName: 'working-project',
    });
    rerender();
    expect(result.current.namespaces).toBe(namespaces);
    expect(renders).toBe(2);
  });
});
