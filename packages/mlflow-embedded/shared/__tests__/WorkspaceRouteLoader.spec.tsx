import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import useIsMlflowCRAvailable from '@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable';
import WorkspaceRouteLoader from '../WorkspaceRouteLoader';

type CapturedNoProjectsProps = { getRedirectPath: (namespace: string) => string };
let capturedNoProjectsProps: CapturedNoProjectsProps | undefined;
jest.mock('../NoProjectsEmptyState', () => ({
  __esModule: true,
  default: (props: CapturedNoProjectsProps) => {
    capturedNoProjectsProps = props;
    return null;
  },
}));

jest.mock('@odh-dashboard/internal/concepts/mlflow/hooks/useIsMlflowCRAvailable', () => ({
  __esModule: true,
  default: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { UNIFIED_PROJECT_SELECTOR: 'unified-project-selector' },
  useIsAreaAvailable: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core/context/WorkingProjectContext', () => ({
  useWorkingProject: jest.fn(),
}));
jest.mock('@odh-dashboard/plugin-core/routing', () => ({
  toProjectRouteLocation: (route: string) => {
    const url = new URL(route, 'http://localhost');
    return { pathname: url.pathname, search: url.search, hash: url.hash };
  },
  useWorkingProjectRouteSync: jest.fn(),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ApplicationsPage: ({
    emptyStatePage,
    loaded,
  }: {
    emptyStatePage?: React.ReactNode;
    loaded: boolean;
  }) => <>{loaded ? emptyStatePage : <div data-testid="workspace-loading" />}</>,
}));

jest.mock('@odh-dashboard/internal/pages/pipelines/global/PipelineCoreProjectSelector', () => ({
  __esModule: true,
  default: () => null,
}));

const mockUseIsMlflowCRAvailable = jest.mocked(useIsMlflowCRAvailable);
const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseWorkingProject = jest.mocked(useWorkingProject);

const renderLoader = (
  projects: ProjectKind[],
  props: Pick<
    React.ComponentProps<typeof WorkspaceRouteLoader>,
    'getRedirectPath' | 'getNoProjectsRedirectPath'
  >,
  PageComponent: React.ComponentType = () => null,
) =>
  render(
    <MemoryRouter initialEntries={['/ai-hub/skills/@acme/code-review?version=2']}>
      <ProjectsContext.Provider
        value={{
          projects,
          modelServingProjects: projects,
          nonActiveProjects: [],
          preferredProject: null,
          updatePreferredProject: () => undefined,
          waitForProject: () => Promise.resolve(),
          loaded: true,
          loadError: undefined,
        }}
      >
        <WorkspaceRouteLoader
          title="Skills"
          noProjectsMessage="To use skills, first create a project."
          noProjectsTestId="no-projects"
          PageComponent={PageComponent}
          {...props}
        />
      </ProjectsContext.Provider>
    </MemoryRouter>,
  );

const renderWithoutProjects = (
  props: Pick<
    React.ComponentProps<typeof WorkspaceRouteLoader>,
    'getRedirectPath' | 'getNoProjectsRedirectPath'
  >,
  PageComponent: React.ComponentType = () => null,
) => renderLoader([], props, PageComponent);

describe('WorkspaceRouteLoader', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    capturedNoProjectsProps = undefined;
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: true, loaded: true, error: false });
    mockUseIsAreaAvailable.mockReturnValue({ status: false } as ReturnType<
      typeof useIsAreaAvailable
    >);
    mockUseWorkingProject.mockReturnValue({
      projects: [],
      activeProject: null,
      selectProject: jest.fn(),
      registerProjectRouteSync: jest.fn(() => jest.fn()),
      status: 'listed',
    } as ReturnType<typeof useWorkingProject>);
  });

  it('should render MLflow setup before project creation when MLflow is unavailable', () => {
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: false, loaded: true, error: false });

    renderWithoutProjects(
      { getRedirectPath: (namespace) => `/page?workspace=${namespace}` },
      () => <div data-testid="mlflow-page" />,
    );

    expect(screen.getByTestId('mlflow-page')).toBeInTheDocument();
    expect(capturedNoProjectsProps).toBeUndefined();
  });

  it('should wait for MLflow availability before showing the no-projects state', () => {
    mockUseIsMlflowCRAvailable.mockReturnValue({ available: false, loaded: false, error: false });

    renderWithoutProjects({ getRedirectPath: (namespace) => `/page?workspace=${namespace}` });

    expect(screen.getByTestId('workspace-loading')).toBeInTheDocument();
    expect(capturedNoProjectsProps).toBeUndefined();
  });

  it('should send a project created from the no-projects state to getNoProjectsRedirectPath', () => {
    const getRedirectPath = jest.fn((namespace: string) => `/skill?workspace=${namespace}`);
    const getNoProjectsRedirectPath = (namespace: string) => `/catalog?workspace=${namespace}`;
    renderWithoutProjects({ getRedirectPath, getNoProjectsRedirectPath });

    expect(capturedNoProjectsProps?.getRedirectPath('new-project')).toBe(
      '/catalog?workspace=new-project',
    );
    expect(getRedirectPath).not.toHaveBeenCalled();
  });

  it('should fall back to getRedirectPath for the no-projects state', () => {
    const getRedirectPath = (namespace: string) => `/page?workspace=${namespace}`;
    renderWithoutProjects({ getRedirectPath });

    expect(capturedNoProjectsProps?.getRedirectPath).toBe(getRedirectPath);
  });

  describe('UPS routing states', () => {
    const projects = [
      { apiVersion: 'v1', kind: 'Project', metadata: { name: 'project-a' } },
      { apiVersion: 'v1', kind: 'Project', metadata: { name: 'project-b' } },
    ] as ProjectKind[];
    const getRedirectPath = (name: string) => `/agent-traces?workspace=${name}`;

    beforeEach(() => {
      mockUseIsAreaAvailable.mockReturnValue({ status: true } as ReturnType<
        typeof useIsAreaAvailable
      >);
      mockUseWorkingProject.mockReturnValue({
        projects: projects.map(({ metadata }) => ({ name: metadata.name })),
        activeProject: { name: 'project-a' },
        selectProject: jest.fn(),
        registerProjectRouteSync: jest.fn(() => jest.fn()),
        status: 'listed',
      } as ReturnType<typeof useWorkingProject>);
    });

    it('should redirect to active project when workspace is missing', () => {
      renderLoader(projects, { getRedirectPath }, () => null);
      expect(screen.queryByTestId('workspace-loading')).not.toBeInTheDocument();
    });

    it('should render the page for a valid UPS workspace', () => {
      render(
        <MemoryRouter initialEntries={['/agent-traces?workspace=project-a']}>
          <ProjectsContext.Provider
            value={{
              projects,
              modelServingProjects: projects,
              nonActiveProjects: [],
              preferredProject: projects[0],
              updatePreferredProject: jest.fn(),
              waitForProject: () => Promise.resolve(),
              loaded: true,
              loadError: undefined,
            }}
          >
            <WorkspaceRouteLoader
              title="Agent traces"
              getRedirectPath={getRedirectPath}
              noProjectsMessage="Create a project"
              noProjectsTestId="no-projects"
              PageComponent={() => <div data-testid="page" />}
            />
          </ProjectsContext.Provider>
        </MemoryRouter>,
      );
      expect(screen.getByTestId('page')).toBeInTheDocument();
    });

    it('should render invalid-project state for an unknown UPS workspace', () => {
      render(
        <MemoryRouter initialEntries={['/agent-traces?workspace=missing']}>
          <ProjectsContext.Provider
            value={{
              projects,
              modelServingProjects: projects,
              nonActiveProjects: [],
              preferredProject: projects[0],
              updatePreferredProject: jest.fn(),
              waitForProject: () => Promise.resolve(),
              loaded: true,
              loadError: undefined,
            }}
          >
            <WorkspaceRouteLoader
              title="Agent traces"
              getRedirectPath={getRedirectPath}
              noProjectsMessage="Create a project"
              noProjectsTestId="no-projects"
              PageComponent={() => <div data-testid="page" />}
            />
          </ProjectsContext.Provider>
        </MemoryRouter>,
      );
      expect(screen.queryByTestId('page')).not.toBeInTheDocument();
    });
  });
});
