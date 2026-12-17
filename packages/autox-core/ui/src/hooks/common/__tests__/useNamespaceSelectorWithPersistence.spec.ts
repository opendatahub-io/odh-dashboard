import { useNamespaceSelector } from 'mod-arch-core';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useNamespaceSelectorWithPersistence } from '../useNamespaceSelectorWithPersistence';

jest.mock('mod-arch-core', () => ({
  useNamespaceSelector: jest.fn(),
}));

const useNamespaceSelectorMock = jest.mocked(useNamespaceSelector);
const useWorkingProjectMock = jest.mocked(useWorkingProject);

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  WorkingProjectStatusValue: {
    Loading: 'loading',
    Listed: 'listed',
    ProviderAbsent: 'provider-absent',
  },
}));

const selectorResult = {
  namespaces: [{ name: 'legacy-project' }],
  preferredNamespace: { name: 'legacy-project' },
  updatePreferredNamespace: jest.fn(),
  clearStoredNamespace: jest.fn(),
  namespacesLoaded: true,
  namespacesLoadError: new Error('legacy error'),
  initializationError: new Error('legacy initialization error'),
};

describe('useNamespaceSelectorWithPersistence', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    useNamespaceSelectorMock.mockReturnValue(
      selectorResult as ReturnType<typeof useNamespaceSelector>,
    );
    useWorkingProjectMock.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: WorkingProjectStatusValue.Listed,
    });
  });

  it('should use working projects and disable legacy persistence', () => {
    const projects = [{ name: 'project-a', displayName: 'Project A' }, { name: 'project-b' }];
    useWorkingProjectMock.mockReturnValue({
      projects,
      activeProject: projects[1],
      selectProject: jest.fn(),
      status: WorkingProjectStatusValue.Listed,
    });

    const result = testHook(useNamespaceSelectorWithPersistence)();

    expect(useNamespaceSelectorMock).toHaveBeenCalledWith({ storeLastNamespace: false });
    expect(result.result.current.namespaces).toEqual([
      { name: 'project-a', displayName: 'Project A' },
      { name: 'project-b', displayName: 'project-b' },
    ]);
    expect(result.result.current.preferredNamespace).toEqual({
      name: 'project-b',
      displayName: 'project-b',
    });
    expect(result.result.current.namespacesLoaded).toBe(true);
    expect(result.result.current.namespacesLoadError).toBeUndefined();
    expect(result.result.current.initializationError).toBeUndefined();
  });

  it('should report loading and no active preferred namespace', () => {
    useWorkingProjectMock.mockReturnValue({
      projects: [{ name: 'project-a' }],
      activeProject: null,
      selectProject: jest.fn(),
      status: WorkingProjectStatusValue.Loading,
    });

    const result = testHook(useNamespaceSelectorWithPersistence)();

    expect(result.result.current.namespaces).toEqual([
      { name: 'project-a', displayName: 'project-a' },
    ]);
    expect(result.result.current.namespacesLoaded).toBe(false);
    expect(result.result.current.preferredNamespace).toBeUndefined();
    expect(result.result.current.namespacesLoadError).toBeUndefined();
    expect(result.result.current.initializationError).toBeUndefined();
  });

  it('should keep the mod-arch-core namespace list and last-namespace persistence without a provider', () => {
    useWorkingProjectMock.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: WorkingProjectStatusValue.ProviderAbsent,
    });

    const result = testHook(useNamespaceSelectorWithPersistence)();

    expect(useNamespaceSelectorMock).toHaveBeenCalledWith({ storeLastNamespace: true });
    expect(result.result.current.namespaces).toEqual([{ name: 'legacy-project' }]);
    expect(result.result.current.namespacesLoadError).toEqual(new Error('legacy error'));
  });

  it('should keep mod-arch-core loading and error state without a provider', () => {
    useWorkingProjectMock.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      status: WorkingProjectStatusValue.ProviderAbsent,
    });
    useNamespaceSelectorMock.mockReturnValue({
      ...selectorResult,
      namespacesLoaded: false,
    } as ReturnType<typeof useNamespaceSelector>);

    const result = testHook(useNamespaceSelectorWithPersistence)();

    expect(result.result.current.namespacesLoaded).toBe(false);
    expect(result.result.current.initializationError).toEqual(
      new Error('legacy initialization error'),
    );
    expect(result.result.current.preferredNamespace).toEqual({ name: 'legacy-project' });
  });
});
