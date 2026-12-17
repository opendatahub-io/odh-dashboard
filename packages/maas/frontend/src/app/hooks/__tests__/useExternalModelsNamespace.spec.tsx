import React from 'react';
import { renderHook } from '@testing-library/react';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useNamespaceSelector } from 'mod-arch-core';
import { useParams } from 'react-router-dom';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import {
  WorkingProjectStatusValue,
  type WorkingProjectStatus,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
// eslint-disable-next-line no-relative-import-paths/no-relative-import-paths
import { useExternalModelsNamespace } from '../useExternalModelsNamespace';

jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useParams: jest.fn(),
}));
jest.mock('mod-arch-core', () => ({ useNamespaceSelector: jest.fn() }));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
  requiresWorkingProjectSelection: (status: WorkingProjectStatus) =>
    ['loading', 'project-source-error', 'no-project-selected'].includes(status),
  WorkingProjectStatusValue: {
    ProviderAbsent: 'provider-absent',
    Loading: 'loading',
    Listed: 'listed',
    EmptyList: 'empty-list',
    NoProjectSelected: 'no-project-selected',
    ListingUnavailable: 'listing-unavailable',
    ProjectSourceError: 'project-source-error',
    RouteInvalid: 'route-invalid',
  },
}));

const mockUseParams = jest.mocked(useParams);
const mockUseNamespaceSelector = jest.mocked(useNamespaceSelector);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);

const project = (name: string) => ({ metadata: { name } });

const wrapper = ({ children }: { children: React.ReactNode }) => (
  <ProjectsContext.Provider
    value={
      {
        projects: [project('legacy-project')],
        preferredProject: project('legacy-project'),
        loaded: true,
        loadError: undefined,
      } as never
    }
  >
    {children}
  </ProjectsContext.Provider>
);

const setWorkingProjectState = (
  status: WorkingProjectStatus,
  projects: { name: string }[] = [{ name: 'ups-project' }],
  activeProject: { name: string } | null = { name: 'ups-project' },
) => {
  mockUseWorkingProject.mockReturnValue({
    status,
    projects,
    activeProject,
    selectProject: jest.fn(),
  } as ReturnType<typeof useWorkingProject>);
};

describe('useExternalModelsNamespace', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseParams.mockReturnValue({ namespace: undefined });
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [{ name: 'mod-arch-project' }],
      namespacesLoaded: true,
      preferredNamespace: { name: 'mod-arch-project' },
      namespacesLoadError: undefined,
    } as ReturnType<typeof useNamespaceSelector>);
    mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
      typeof useIsAreaAvailable
    >);
    setWorkingProjectState(WorkingProjectStatusValue.Listed);
  });

  it('uses UPS route project as namespace source', () => {
    mockUseParams.mockReturnValue({ namespace: 'ups-project' });

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      urlNamespace: 'ups-project',
      resolvedNamespace: 'ups-project',
      namespacesLoaded: true,
      isRouteInvalid: false,
      shouldRedirect: false,
    });
  });

  it('redirects a namespace-less UPS route to the active project', () => {
    mockUseParams.mockReturnValue({ namespace: undefined });

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      resolvedNamespace: 'ups-project',
      shouldRedirect: true,
      isRouteInvalid: false,
    });
  });

  it('marks an unknown UPS route project invalid', () => {
    mockUseParams.mockReturnValue({ namespace: 'missing-project' });

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      resolvedNamespace: undefined,
      isRouteInvalid: true,
      namespacesLoaded: true,
    });
  });

  it('does not resolve an unknown explicit URL project to the active project while listing is unavailable', () => {
    mockUseParams.mockReturnValue({ namespace: 'unlisted-project' });
    setWorkingProjectState(
      WorkingProjectStatusValue.ListingUnavailable,
      [{ name: 'active-project' }],
      { name: 'active-project' },
    );

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      urlNamespace: 'unlisted-project',
      resolvedNamespace: undefined,
      isRouteInvalid: false,
      shouldRedirect: false,
    });
  });

  it('resolves a known URL project while listing is unavailable', () => {
    mockUseParams.mockReturnValue({ namespace: 'remembered-project' });
    setWorkingProjectState(
      WorkingProjectStatusValue.ListingUnavailable,
      [{ name: 'remembered-project' }, { name: 'active-project' }],
      { name: 'active-project' },
    );

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      urlNamespace: 'remembered-project',
      resolvedNamespace: 'remembered-project',
      isRouteInvalid: false,
      shouldRedirect: false,
    });
  });

  it('returns UPS empty-list and no-selection states', () => {
    setWorkingProjectState(WorkingProjectStatusValue.EmptyList, [], null);
    const emptyResult = renderHook(() => useExternalModelsNamespace(), { wrapper }).result;
    expect(emptyResult.current.noProjects).toBe(true);

    setWorkingProjectState(
      WorkingProjectStatusValue.NoProjectSelected,
      [{ name: 'ups-project' }],
      null,
    );
    const noSelectionResult = renderHook(() => useExternalModelsNamespace(), {
      wrapper,
    }).result;
    expect(noSelectionResult.current.noProjectSelected).toBe(true);
    expect(noSelectionResult.current.namespacesLoaded).toBe(false);
  });

  it('does not redirect while UPS has no selected project or is unavailable', () => {
    setWorkingProjectState(
      WorkingProjectStatusValue.NoProjectSelected,
      [{ name: 'ups-project' }],
      null,
    );
    const noSelectionResult = renderHook(() => useExternalModelsNamespace(), { wrapper }).result;
    expect(noSelectionResult.current.shouldRedirect).toBe(false);

    setWorkingProjectState(WorkingProjectStatusValue.ProjectSourceError, [], null);
    const errorResult = renderHook(() => useExternalModelsNamespace(), { wrapper }).result;
    expect(errorResult.current.shouldRedirect).toBe(false);
  });

  it('returns UPS project source errors', () => {
    setWorkingProjectState(WorkingProjectStatusValue.ProjectSourceError, [], null);

    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current.namespacesLoadError?.message).toBe('Unable to load projects');
    expect(result.current.namespacesLoaded).toBe(false);
  });

  it('uses legacy host projects and redirects to the resolved project', () => {
    mockUseParams.mockReturnValue({ namespace: undefined });

    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    const { result } = renderHook(() => useExternalModelsNamespace(), { wrapper });

    expect(result.current).toMatchObject({
      resolvedNamespace: 'legacy-project',
      shouldRedirect: true,
      namespacesLoaded: true,
      isRouteInvalid: false,
    });
  });

  it('uses Modular Arch namespaces when host projects are unavailable', () => {
    mockUseNamespaceSelector.mockReturnValue({
      namespaces: [{ name: 'mod-arch-project' }],
      namespacesLoaded: true,
      preferredNamespace: { name: 'mod-arch-project' },
      namespacesLoadError: undefined,
    } as ReturnType<typeof useNamespaceSelector>);

    const hostUnavailableWrapper = ({ children }: { children: React.ReactNode }) => (
      <ProjectsContext.Provider
        value={
          {
            projects: [],
            preferredProject: null,
            loaded: false,
            loadError: new Error('Not in project provider'),
          } as never
        }
      >
        {children}
      </ProjectsContext.Provider>
    );

    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    const { result } = renderHook(() => useExternalModelsNamespace(), {
      wrapper: hostUnavailableWrapper,
    });

    expect(result.current.resolvedNamespace).toBe('mod-arch-project');
  });
});
