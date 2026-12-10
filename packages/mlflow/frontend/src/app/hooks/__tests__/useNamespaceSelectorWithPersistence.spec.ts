import { useNamespaceSelector } from 'mod-arch-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import { testHook } from '~/__tests__/unit/testUtils/hooks';

jest.mock('mod-arch-core', () => ({
  useNamespaceSelector: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  WorkingProjectStatusValue: {
    Loading: 'loading',
    ProviderAbsent: 'provider-absent',
    ProjectSourceError: 'project-source-error',
    ListingUnavailable: 'listing-unavailable',
  },
  useWorkingProject: jest.fn(),
}));

const mockUseNamespaceSelector = jest.mocked(useNamespaceSelector);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

describe('useNamespaceSelectorWithPersistence', () => {
  const mockReturn = {
    namespaces: [{ name: 'ns-1' }],
    namespacesLoaded: true,
    preferredNamespace: { name: 'ns-1' },
    updatePreferredNamespace: jest.fn(),
    clearStoredNamespace: jest.fn(),
    namespacesLoadError: undefined,
    initializationError: undefined,
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseNamespaceSelector.mockReturnValue(mockReturn as ReturnType<typeof useNamespaceSelector>);
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);
  });

  it('calls useNamespaceSelector with storeLastNamespace: true', () => {
    testHook(useNamespaceSelectorWithPersistence)();
    expect(mockUseNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: true });
  });

  it('returns the result of useNamespaceSelector', () => {
    const renderResult = testHook(useNamespaceSelectorWithPersistence)();
    expect(renderResult.result.current).toBe(mockReturn);
  });

  it('uses the active working project as the preferred namespace when UPS is enabled', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      projects: [{ name: 'project-a', displayName: 'Project A' }],
      activeProject: { name: 'project-a', displayName: 'Project A' },
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);

    const renderResult = testHook(useNamespaceSelectorWithPersistence)();

    expect(mockUseNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: false });
    expect(renderResult.result.current.namespaces).toEqual([
      { name: 'project-a', displayName: 'Project A' },
    ]);
    expect(renderResult.result.current.preferredNamespace).toEqual({
      name: 'project-a',
      displayName: 'Project A',
    });
  });

  it.each(['provider-absent', 'project-source-error', 'listing-unavailable'])(
    'reports the project source as loaded for %s',
    (status) => {
      mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
        typeof useIsAreaAvailable
      >);
      mockUseWorkingProject.mockReturnValue({
        projects: [],
        activeProject: null,
        selectProject: jest.fn(),
        status,
      } as ReturnType<typeof useWorkingProject>);

      const renderResult = testHook(useNamespaceSelectorWithPersistence)();

      expect(renderResult.result.current.namespaces).toEqual([]);
      expect(renderResult.result.current.namespacesLoaded).toBe(true);
      expect(renderResult.result.current.preferredNamespace).toBeUndefined();
      expect(renderResult.result.current.namespacesLoadError).toBeUndefined();
    },
  );

  it('reports the project source as loading while UPS is loading', () => {
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: 'loading',
    } as ReturnType<typeof useWorkingProject>);

    const renderResult = testHook(useNamespaceSelectorWithPersistence)();

    expect(renderResult.result.current.namespacesLoaded).toBe(false);
  });

  it('uses the legacy selector result when UPS is disabled regardless of working-project status', () => {
    mockUseWorkingProject.mockReturnValue({
      projects: [{ name: 'working-project' }],
      activeProject: { name: 'working-project' },
      selectProject: jest.fn(),
      status: 'provider-absent',
    } as ReturnType<typeof useWorkingProject>);

    const renderResult = testHook(useNamespaceSelectorWithPersistence)();

    expect(renderResult.result.current).toBe(mockReturn);
    expect(mockUseNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: true });
  });
});
