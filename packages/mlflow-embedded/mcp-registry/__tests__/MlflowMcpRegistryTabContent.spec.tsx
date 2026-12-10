import * as React from 'react';
import { render, screen } from '@testing-library/react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import MlflowMcpRegistryTabContent from '../MlflowMcpRegistryTabContent';

const mockNavigate = jest.fn();
let mockSearchParams = new URLSearchParams();

jest.mock('react-router-dom', () => ({
  ...jest.requireActual<typeof import('react-router-dom')>('react-router-dom'),
  useSearchParams: () => [mockSearchParams],
  Navigate: ({ to, replace }: { to: string; replace?: boolean }) => {
    mockNavigate(to, replace);
    return <div data-testid="navigate" />;
  },
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  toProjectRouteLocation: (route: string) => ({ pathname: route.split('?')[0], search: '' }),
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('@module-federation/runtime', () => ({ loadRemote: jest.fn() }));
jest.mock('../useHostRouteSync', () => ({ __esModule: true, default: () => jest.fn() }));
jest.mock('../../shared/MLflowUnavailable', () => ({ default: () => <div /> }));
jest.mock('../../shared/NoProjectsEmptyState', () => ({
  __esModule: true,
  default: ({ message, testId }: { message: string; testId: string }) => (
    <div data-testid={testId}>{message}</div>
  ),
}));
jest.mock('@odh-dashboard/ui-core/components/InvalidProject', () => ({
  __esModule: true,
  default: ({ namespace }: { namespace: string }) => (
    <div data-testid="invalid-project">Project {namespace} was not found.</div>
  ),
}));
jest.mock('@odh-dashboard/plugin-core', () => ({
  LazyCodeRefComponent: () => <div data-testid="lazy-wrapper" />,
}));
jest.mock('@odh-dashboard/internal/concepts/projects/ProjectIconWithSize', () => ({
  ProjectIconWithSize: () => <div />,
}));
jest.mock('@odh-dashboard/ui-core/components/projectSelector/ProjectSelectorNavigator', () => ({
  __esModule: true,
  default: () => <div data-testid="legacy-project-selector" />,
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);
const mockUseWorkingProjectRouteSync = jest.mocked(useWorkingProjectRouteSync);

const project = (name: string): ProjectKind => mockProjectK8sResource({ k8sName: name });

const renderTab = ({
  upsEnabled,
  workspace,
  projects = [project('project-a')],
  activeProject,
  workingProjects = activeProject ? [{ name: activeProject.name }] : [],
}: {
  upsEnabled: boolean;
  workspace?: string;
  projects?: ReturnType<typeof project>[];
  activeProject?: { name: string };
  workingProjects?: { name: string }[];
}) => {
  mockSearchParams = new URLSearchParams(workspace ? { workspace } : {});
  mockUseIsAreaAvailable.mockReturnValue({ status: upsEnabled } as ReturnType<
    typeof useIsAreaAvailable
  >);
  mockUseWorkingProject.mockReturnValue({
    activeProject: activeProject ?? null,
    projects: workingProjects,
    selectProject: jest.fn(),
    registerProjectRouteSync: jest.fn(),
    status: activeProject ? 'listed' : 'empty-list',
  });

  return render(
    <ProjectsContext.Provider
      value={{
        projects,
        modelServingProjects: projects,
        nonActiveProjects: [],
        preferredProject: projects[0] ?? null,
        updatePreferredProject: jest.fn(),
        waitForProject: () => Promise.resolve(),
        loaded: true,
        loadError: undefined,
      }}
    >
      <MlflowMcpRegistryTabContent />
    </ProjectsContext.Provider>,
  );
};

describe('MlflowMcpRegistryTabContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockSearchParams = new URLSearchParams();
  });

  it('should enable UPS route synchronization and mount the registry for a valid workspace', () => {
    renderTab({
      upsEnabled: true,
      workspace: 'project-a',
      activeProject: { name: 'project-a' },
    });

    expect(screen.getByTestId('lazy-wrapper')).toBeInTheDocument();
    expect(screen.queryByTestId('legacy-project-selector')).not.toBeInTheDocument();
    expect(mockUseWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({
        activeProjectName: 'project-a',
        routeProjectName: 'project-a',
        enabled: true,
        getProjectPath: expect.any(Function),
        preserveRouteState: false,
      }),
    );
  });

  it('should disable UPS route synchronization and show the legacy selector when UPS is disabled', () => {
    renderTab({ upsEnabled: false, workspace: 'project-a' });

    expect(screen.getByTestId('lazy-wrapper')).toBeInTheDocument();
    expect(screen.getByTestId('legacy-project-selector')).toBeInTheDocument();
    expect(mockUseWorkingProjectRouteSync).toHaveBeenCalledWith(
      expect.objectContaining({
        enabled: false,
        getProjectPath: undefined,
        preserveRouteState: false,
      }),
    );
  });

  it('should redirect a missing UPS workspace to the active project', () => {
    renderTab({ upsEnabled: true, activeProject: { name: 'project-a' } });

    expect(mockNavigate).toHaveBeenCalledWith(
      '/ai-hub/mcp-servers/registry?workspace=project-a',
      true,
    );
    expect(screen.queryByTestId('lazy-wrapper')).not.toBeInTheDocument();
  });

  it('should render the invalid-project state for a workspace that is not available', () => {
    renderTab({
      upsEnabled: true,
      workspace: 'missing-project',
      activeProject: { name: 'project-a' },
      workingProjects: [{ name: 'project-a' }],
    });

    expect(screen.getByTestId('invalid-project')).toHaveTextContent(
      'Project missing-project was not found.',
    );
    expect(screen.queryByTestId('mcp-registry-invalid-project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lazy-wrapper')).not.toBeInTheDocument();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('should show the no-projects state before validating a stale workspace', () => {
    renderTab({
      upsEnabled: true,
      workspace: 'deleted-project',
      projects: [],
      workingProjects: [],
    });

    expect(screen.getByTestId('mcp-registry-no-projects-empty-state')).toHaveTextContent(
      'To register an MCP server, first create a project.',
    );
    expect(screen.queryByTestId('mcp-registry-invalid-project')).not.toBeInTheDocument();
    expect(screen.queryByTestId('lazy-wrapper')).not.toBeInTheDocument();
  });
});
