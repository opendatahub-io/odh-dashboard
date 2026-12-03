import React, { useMemo } from 'react';
import {
  Bullseye,
  Content,
  Flex,
  FlexItem,
  PageSection,
  Spinner,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import { Navigate, useSearchParams } from 'react-router-dom';
import { loadRemote } from '@module-federation/runtime';
import { LazyCodeRefComponent } from '@odh-dashboard/plugin-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  toProjectRouteLocation,
  useWorkingProjectRouteSync,
} from '@odh-dashboard/plugin-core/routing';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { getStoredPreferredProject } from '@odh-dashboard/ui-core/context/getStoredPreferredProject';
import { ProjectIconWithSize } from '@odh-dashboard/internal/concepts/projects/ProjectIconWithSize';
import { IconSize } from '@odh-dashboard/internal/types';
import ProjectSelectorNavigator from '@odh-dashboard/ui-core/components/projectSelector/ProjectSelectorNavigator';
import { WORKSPACE_QUERY_PARAM } from '@odh-dashboard/internal/routes/pipelines/mlflow';
import { MCP_REGISTRY_BASENAME, mcpRegistryBaseRoute } from './const';
import useHostRouteSync from './useHostRouteSync';
import MLflowUnavailable from '../shared/MLflowUnavailable';
import NoProjectsEmptyState from '../shared/NoProjectsEmptyState';

const LoadingState: React.FC = () => (
  <PageSection hasBodyWrapper={false}>
    <Bullseye>
      <Spinner />
    </Bullseye>
  </PageSection>
);

const MlflowMcpRegistryTabContent: React.FC = () => {
  const [searchParams] = useSearchParams();
  const workspace = searchParams.get(WORKSPACE_QUERY_PARAM) ?? '';
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const {
    projects,
    preferredProject,
    loaded: projectsLoaded,
    loadError: projectsLoadError,
  } = React.useContext(ProjectsContext);
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
  } = useWorkingProject();
  const effectiveProjects = isUnifiedProjectSelectorEnabled
    ? workingProjects.map(({ name }) => ({ metadata: { name } }))
    : projects;
  const effectiveWorkspace = isUnifiedProjectSelectorEnabled
    ? workspace || activeProject?.name || ''
    : workspace;
  const getProjectLocation = React.useCallback(
    (projectName: string) => toProjectRouteLocation(mcpRegistryBaseRoute(projectName)),
    [],
  );
  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: workspace || undefined,
    projects: workingProjects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectLocation: isUnifiedProjectSelectorEnabled ? getProjectLocation : undefined,
    registerProjectRouteSync,
  });
  const hasInvalidWorkspace =
    isUnifiedProjectSelectorEnabled &&
    Boolean(workspace) &&
    !workingProjects.some(({ name }) => name === workspace);
  const storedProject = getStoredPreferredProject(projects);
  const syncHostRoute = useHostRouteSync();

  const loadWrapper = useMemo(
    () => () =>
      loadRemote<{ default: React.ComponentType }>('mlflowEmbedded/MlflowMcpRegistryWrapper')
        .then((mod) => mod ?? { default: MLflowUnavailable })
        .catch(() => ({ default: MLflowUnavailable })),
    [],
  );

  if (!projectsLoaded && !projectsLoadError) {
    return <LoadingState />;
  }

  if (effectiveProjects.length === 0) {
    return (
      <PageSection hasBodyWrapper={false}>
        <NoProjectsEmptyState
          message="To register an MCP server, first create a project."
          testId="mcp-registry-no-projects-empty-state"
          getRedirectPath={mcpRegistryBaseRoute}
        />
      </PageSection>
    );
  }

  if (hasInvalidWorkspace) {
    return (
      <PageSection hasBodyWrapper={false}>
        <NoProjectsEmptyState
          message={`Project ${workspace} was not found.`}
          testId="mcp-registry-invalid-project"
          getRedirectPath={mcpRegistryBaseRoute}
        />
      </PageSection>
    );
  }

  if (!workspace && isUnifiedProjectSelectorEnabled && activeProject) {
    return <Navigate to={mcpRegistryBaseRoute(activeProject.name)} replace />;
  }

  if (!effectiveWorkspace && effectiveProjects.length > 0) {
    const defaultProject = isUnifiedProjectSelectorEnabled
      ? { metadata: { name: activeProject?.name ?? effectiveProjects[0].metadata.name } }
      : storedProject ?? preferredProject ?? projects[0];
    return <Navigate to={mcpRegistryBaseRoute(defaultProject.metadata.name)} replace />;
  }

  return (
    <>
      <PageSection hasBodyWrapper={false}>
        <Stack hasGutter>
          <StackItem>
            <Content component="p">
              Browse and manage registered MCP servers and access bindings.
            </Content>
          </StackItem>
          {!isUnifiedProjectSelectorEnabled ? (
            <StackItem>
              <Flex
                spaceItems={{ default: 'spaceItemsXs' }}
                alignItems={{ default: 'alignItemsCenter' }}
              >
                <ProjectIconWithSize size={IconSize.XXL} />
                <Flex
                  spaceItems={{ default: 'spaceItemsSm' }}
                  alignItems={{ default: 'alignItemsCenter' }}
                >
                  <FlexItem>
                    <Content>Project</Content>
                  </FlexItem>
                  <FlexItem>
                    <ProjectSelectorNavigator
                      getRedirectPath={mcpRegistryBaseRoute}
                      queryParamNamespace={WORKSPACE_QUERY_PARAM}
                    />
                  </FlexItem>
                </Flex>
              </Flex>
            </StackItem>
          ) : null}
        </Stack>
      </PageSection>
      <LazyCodeRefComponent
        key={effectiveWorkspace}
        component={loadWrapper}
        props={{ basename: MCP_REGISTRY_BASENAME, onBreadcrumbChange: syncHostRoute }}
        fallback={<LoadingState />}
      />
    </>
  );
};

export default MlflowMcpRegistryTabContent;
