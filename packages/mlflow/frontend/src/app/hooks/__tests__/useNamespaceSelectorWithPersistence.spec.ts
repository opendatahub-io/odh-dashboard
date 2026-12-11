import { useNamespaceSelector } from 'mod-arch-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import { testHook } from '~/__tests__/unit/testUtils/hooks';

jest.mock('mod-arch-core', () => ({
  useNamespaceSelector: jest.fn(),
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
    mockUseWorkingProject.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);
  });

  it('calls useNamespaceSelector without storing the last namespace', () => {
    testHook(useNamespaceSelectorWithPersistence)();
    expect(mockUseNamespaceSelector).toHaveBeenCalledWith({ storeLastNamespace: false });
  });

  it('uses the active working project as the preferred namespace', () => {
    mockUseWorkingProject.mockReturnValue({
      projects: [{ name: 'project-a', displayName: 'Project A' }],
      activeProject: { name: 'project-a', displayName: 'Project A' },
      selectProject: jest.fn(),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);

    const renderResult = testHook(useNamespaceSelectorWithPersistence)();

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

  it('reports the project source as loading while the working project is loading', () => {
    mockUseWorkingProject.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: 'loading',
    } as ReturnType<typeof useWorkingProject>);

    const renderResult = testHook(useNamespaceSelectorWithPersistence)();

    expect(renderResult.result.current.namespacesLoaded).toBe(false);
  });
});
