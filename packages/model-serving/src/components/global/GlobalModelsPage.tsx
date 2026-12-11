import React from 'react';
import { ApplicationsPage, ProjectsContext } from '@odh-dashboard/ui-core';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { LazyCodeRefComponent, useExtensions } from '@odh-dashboard/plugin-core';
import { isDetailTabExtension } from '@odh-dashboard/plugin-core/extension-points';
import { ExtensibleDetailTabs } from '@odh-dashboard/plugin-core/helpers/ui';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { Bullseye, Spinner, PageSection, Content } from '@patternfly/react-core';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import GlobalDeploymentsView from './GlobalDeploymentsView';
import {
  getProjectsByName,
  getSelectedWorkingProject,
  isInvalidWorkingProjectRoute,
  isWorkingProjectRouteSelectionPending,
} from './utils';
import {
  DEPLOYMENTS_LEGACY_EXTERNAL_TAB_SEGMENT,
  deploymentsExternalPath,
  deploymentsInternalPath,
  deploymentsLegacyPath,
  getDeploymentsProjectPath,
  getLegacyNamespaceFromPath,
  isExternalDeploymentsPath,
  DEPLOYMENTS_BASE_PATH,
  DEPLOYMENTS_EXTERNAL_SEGMENT,
  DEPLOYMENTS_INTERNAL_SEGMENT,
} from './deploymentsPaths';
import { ModelDeploymentsProvider } from '../../concepts/ModelDeploymentsContext';
import { resolveMultiProjectPlatformOverride } from '../../concepts/resolvePlatformOverride';
import {
  isModelServingPlatformExtension,
  isModelServingPlatformGlobalModelsPage,
} from '../../../extension-points';

/** Keep in sync with MaaS odhExtensions GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP. */
export const GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP = 'model-serving.global-deployments';
const INTERNAL_MODELS_TAB_ID = 'internal-models';
const EXTERNAL_MODELS_TAB_ID = 'external-models';
const DEPLOYMENTS_PAGE_DESCRIPTION =
  'View and manage the health and performance of deployed models. ';

type GlobalModelsPageContentProps = {
  hidePageDescription?: boolean;
  hasDeploymentSubTabs?: boolean;
  getProjectPath: (projectName: string) => string;
};

const GlobalModelsProjectRouteSync: React.FC<{
  hasDeploymentSubTabs: boolean;
}> = ({ hasDeploymentSubTabs }) => {
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { namespace } = useParams();
  const location = useLocation();
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
  } = useWorkingProject();

  const getProjectPath = React.useCallback(
    (projectName: string) =>
      getDeploymentsProjectPath(projectName, hasDeploymentSubTabs, location.pathname),
    [hasDeploymentSubTabs, location.pathname],
  );

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects: workingProjects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectPath,
    registerProjectRouteSync,
  });

  return null;
};

const GlobalModelsPageContent: React.FC<GlobalModelsPageContentProps> = ({
  hidePageDescription = false,
  hasDeploymentSubTabs = false,
  getProjectPath,
}) => {
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const availablePlatforms = useExtensions(isModelServingPlatformExtension);
  const globalPageExtensions = useExtensions(isModelServingPlatformGlobalModelsPage);
  const { projects, loaded: projectsLoaded, preferredProject } = React.useContext(ProjectsContext);
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();
  const { namespace } = useParams();
  const navigate = useNavigate();

  const routeProjects = React.useMemo(
    () =>
      isUnifiedProjectSelectorEnabled
        ? workingProjects
        : projects.map(({ metadata }) => ({ name: metadata.name })),
    [isUnifiedProjectSelectorEnabled, projects, workingProjects],
  );

  const projectsByName = React.useMemo(
    () => getProjectsByName(projects, routeProjects),
    [projects, routeProjects],
  );

  const isRouteProjectSelectionPending = isWorkingProjectRouteSelectionPending(
    isUnifiedProjectSelectorEnabled,
    namespace,
    activeProject?.name,
    workingProjectStatus,
  );
  const isWorkingProjectSourceError =
    isUnifiedProjectSelectorEnabled &&
    workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError;

  const isInvalidProjectRoute = isInvalidWorkingProjectRoute(
    isUnifiedProjectSelectorEnabled,
    namespace,
    workingProjects.map((project) => project.name),
    workingProjectStatus,
  );

  const projectsToShow = React.useMemo(() => {
    if (isRouteProjectSelectionPending) {
      return [];
    }
    if (isUnifiedProjectSelectorEnabled) {
      return getSelectedWorkingProject(
        namespace,
        activeProject?.name,
        routeProjects,
        projectsByName,
      );
    }
    if (preferredProject) {
      return [preferredProject];
    }
    if (namespace) {
      return projects.filter((project) => project.metadata.name === namespace);
    }
    return projects;
  }, [
    isUnifiedProjectSelectorEnabled,
    isRouteProjectSelectionPending,
    activeProject,
    namespace,
    projectsByName,
    preferredProject,
    projects,
    routeProjects,
  ]);

  React.useEffect(() => {
    if (hasDeploymentSubTabs && isExternalDeploymentsPath(location.pathname)) {
      return;
    }

    const redirectProjectName = isUnifiedProjectSelectorEnabled
      ? activeProject?.name
      : preferredProject?.metadata.name;

    if (!namespace && redirectProjectName) {
      navigate(getProjectPath(redirectProjectName), { replace: true });
    }
  }, [
    activeProject,
    getProjectPath,
    hasDeploymentSubTabs,
    isUnifiedProjectSelectorEnabled,
    namespace,
    preferredProject,
    navigate,
  ]);

  const globalPageOverride = React.useMemo(
    () =>
      resolveMultiProjectPlatformOverride(projectsToShow, availablePlatforms, globalPageExtensions),
    [projectsToShow, availablePlatforms, globalPageExtensions],
  );

  if (isInvalidProjectRoute && namespace) {
    return (
      <ApplicationsPage
        loaded
        empty
        emptyStatePage={<InvalidProject namespace={namespace} getRedirectPath={getProjectPath} />}
      />
    );
  }

  if (globalPageOverride) {
    return (
      <LazyCodeRefComponent
        component={globalPageOverride.properties.component}
        fallback={
          <Bullseye>
            <Spinner />
          </Bullseye>
        }
      />
    );
  }

  return (
    <ModelDeploymentsProvider
      key={projectsToShow.map((project) => project.metadata.name).join(',')}
      projects={projectsToShow}
    >
      <GlobalDeploymentsView
        projects={projectsToShow}
        projectsLoaded={
          (projectsLoaded || isWorkingProjectSourceError) &&
          !isRouteProjectSelectionPending &&
          !(
            isUnifiedProjectSelectorEnabled &&
            workingProjectStatus === WorkingProjectStatusValue.Loading
          )
        }
        hidePageDescription={hidePageDescription}
        useSubTabPaths={hasDeploymentSubTabs}
      />
    </ModelDeploymentsProvider>
  );
};

const GlobalModelsPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { namespace } = useParams();
  const tabExtensions = useExtensions(isDetailTabExtension);

  const deploymentTabExtensions = React.useMemo(
    () =>
      tabExtensions.filter((ext) => ext.properties.group === GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP),
    [tabExtensions],
  );

  const hasDeploymentSubTabs = deploymentTabExtensions.length > 0;

  const getProjectPath = React.useCallback(
    (projectName: string) =>
      getDeploymentsProjectPath(projectName, hasDeploymentSubTabs, location.pathname),
    [hasDeploymentSubTabs, location.pathname],
  );

  React.useEffect(() => {
    if (hasDeploymentSubTabs) {
      const legacyNamespace = getLegacyNamespaceFromPath(location.pathname);
      if (legacyNamespace) {
        navigate(deploymentsInternalPath(legacyNamespace), { replace: true });
        return;
      }

      if (location.pathname.includes(`/${DEPLOYMENTS_LEGACY_EXTERNAL_TAB_SEGMENT}`)) {
        navigate(deploymentsExternalPath(namespace), { replace: true });
      }
      return;
    }

    const subTabInternalMatch = location.pathname.match(
      new RegExp(`^${DEPLOYMENTS_BASE_PATH}/${DEPLOYMENTS_INTERNAL_SEGMENT}(?:/([^/]+))?$`),
    );
    if (subTabInternalMatch) {
      navigate(deploymentsLegacyPath(subTabInternalMatch[1]), { replace: true });
      return;
    }

    const subTabExternalMatch = location.pathname.match(
      new RegExp(`^${DEPLOYMENTS_BASE_PATH}/${DEPLOYMENTS_EXTERNAL_SEGMENT}(?:/([^/]+))?$`),
    );
    if (subTabExternalMatch) {
      navigate(deploymentsLegacyPath(subTabExternalMatch[1]), { replace: true });
    }
  }, [hasDeploymentSubTabs, location.pathname, namespace, navigate]);

  const onSelect = React.useCallback(
    (tabKey: string, options?: { replace?: boolean }) => {
      if (tabKey === EXTERNAL_MODELS_TAB_ID) {
        navigate(deploymentsExternalPath(namespace), { replace: options?.replace });
        return;
      }
      navigate(deploymentsInternalPath(namespace), { replace: options?.replace });
    },
    [namespace, navigate],
  );

  if (!hasDeploymentSubTabs) {
    return (
      <>
        <GlobalModelsProjectRouteSync hasDeploymentSubTabs={false} />
        <GlobalModelsPageContent getProjectPath={getProjectPath} />
      </>
    );
  }

  const activeKey = isExternalDeploymentsPath(location.pathname)
    ? EXTERNAL_MODELS_TAB_ID
    : INTERNAL_MODELS_TAB_ID;

  return (
    <>
      <GlobalModelsProjectRouteSync hasDeploymentSubTabs={hasDeploymentSubTabs} />
      <PageSection hasBodyWrapper={false}>
        <Content component="p" data-testid="app-page-description">
          {DEPLOYMENTS_PAGE_DESCRIPTION}
        </Content>
      </PageSection>
      <ExtensibleDetailTabs
        activeKey={activeKey}
        onSelect={onSelect}
        isSubtab
        mountOnEnter
        unmountOnExit
        tabContentIsFilled={false}
        staticTabs={[
          {
            id: INTERNAL_MODELS_TAB_ID,
            title: 'Internal models',
            content: (
              <GlobalModelsPageContent
                hidePageDescription
                hasDeploymentSubTabs
                getProjectPath={getProjectPath}
              />
            ),
          },
        ]}
        extensionTabs={deploymentTabExtensions}
        group={GLOBAL_DEPLOYMENTS_DETAIL_TAB_GROUP}
        ariaLabel="Deployments sub-tabs"
        testId="global-deployments-sub-tabs"
      />
    </>
  );
};

export default GlobalModelsPage;
