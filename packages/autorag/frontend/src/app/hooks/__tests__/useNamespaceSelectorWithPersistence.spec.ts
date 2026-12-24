import { renderHook } from '@testing-library/react';
import { useNamespaceSelector } from 'mod-arch-core';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';

jest.mock('mod-arch-core', () => ({ useNamespaceSelector: jest.fn() }));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core/context/WorkingProjectContext'),
  useWorkingProject: jest.fn(),
}));

describe('useNamespaceSelectorWithPersistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useNamespaceSelector).mockReturnValue({
      namespaces: [{ name: 'legacy-project', displayName: 'Legacy project' }],
      namespacesLoaded: false,
      namespacesLoadError: new Error('Cannot list namespaces'),
      initializationError: new Error('Legacy initialization failed'),
      preferredNamespace: undefined,
      updatePreferredNamespace: jest.fn(),
      clearStoredNamespace: jest.fn(),
    });
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.ListingUnavailable,
      projects: [{ name: 'validated-project', displayName: 'Validated project' }],
      activeProject: { name: 'validated-project' },
      selectProject: jest.fn(),
    });
  });

  it('should use host-validated identities despite a restricted legacy namespace list', () => {
    const { result, rerender } = renderHook(() => useNamespaceSelectorWithPersistence());
    expect(result.current.namespaces).toEqual([
      { name: 'validated-project', displayName: 'Validated project' },
    ]);
    expect(result.current.preferredNamespace?.name).toBe('validated-project');
    expect(result.current.namespacesLoaded).toBe(true);
    expect(result.current.namespacesLoadError).toBeUndefined();
    expect(result.current.initializationError).toBeUndefined();
    expect(useNamespaceSelector).toHaveBeenLastCalledWith({ storeLastNamespace: false });
    const { namespaces } = result.current;
    rerender();
    expect(result.current.namespaces).toBe(namespaces);
  });

  it('should reflect delayed host discovery and preserve projects without display names', () => {
    const ready = useWorkingProject();
    jest.mocked(useWorkingProject).mockReturnValue({
      ...ready,
      status: WorkingProjectStatusValue.Loading,
      projects: [],
      activeProject: null,
    });
    const { result, rerender } = renderHook(() => useNamespaceSelectorWithPersistence());
    expect(result.current.namespacesLoaded).toBe(false);
    expect(result.current.namespaces).toEqual([]);
    jest
      .mocked(useWorkingProject)
      .mockReturnValue({ ...ready, projects: [{ name: 'validated-project' }] });
    rerender();
    expect(result.current.namespacesLoaded).toBe(true);
    expect(result.current.namespaces).toEqual([
      { name: 'validated-project', displayName: 'validated-project' },
    ]);
  });

  it('should keep the mod-arch-core namespace list and last-namespace persistence without a provider', () => {
    jest.mocked(useWorkingProject).mockReturnValue({
      status: WorkingProjectStatusValue.ProviderAbsent,
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
    });

    const { result } = renderHook(() => useNamespaceSelectorWithPersistence());

    expect(useNamespaceSelector).toHaveBeenLastCalledWith({ storeLastNamespace: true });
    expect(result.current.namespaces).toEqual([
      { name: 'legacy-project', displayName: 'Legacy project' },
    ]);
  });
});
