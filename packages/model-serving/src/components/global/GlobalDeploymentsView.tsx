import React from 'react';
import { ApplicationsPage, ProjectObjectType, ProjectsContext } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { byName, type ProjectKind } from '@odh-dashboard/k8s-core';
import { useNavigate, useParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { Alert, List, ListItem } from '@patternfly/react-core';
import { GlobalNoModelsView } from './GlobalNoModelsView';
import GlobalDeploymentsTable from './GlobalDeploymentsTable';
import ModelServingProjectSelection from './ModelServingProjectSelection';
import NoProjectsPage from './NoProjectsPage';
import GlobalModelsLoading from './GlobalModelsLoading';
import { deploymentsInternalPath, deploymentsLegacyPath } from './deploymentsPaths';
import { getWorkingProjectLoadError } from './utils';
import { ModelDeploymentsContext } from '../../concepts/ModelDeploymentsContext';
import { useModelServingDeployMethods } from '../../concepts/useModelServingDeployMethods';
import EmptyModelServingPlatform from '../projectDetails/EmptyModelServingPlatform';
import DeploymentsBannerSlot from '../deployments/DeploymentsBannerSlot';

type GlobalDeploymentsViewProps = {
  projects: ProjectKind[];
  projectsLoaded: boolean;
  hidePageDescription?: boolean;
  useSubTabPaths?: boolean;
};

export const shouldShowGlobalDeploymentsEmptyState = ({
  isUnifiedProjectSelectorEnabled,
  hasDeploymentErrors,
  availableProjectsCount,
  isLoading,
  hasDeployments,
  hasDeployMethods,
}: {
  isUnifiedProjectSelectorEnabled: boolean;
  hasDeploymentErrors: boolean;
  availableProjectsCount: number;
  isLoading: boolean;
  hasDeployments: boolean;
  hasDeployMethods: boolean;
}): boolean => {
  const shouldSuppressEmptyStateForErrors = isUnifiedProjectSelectorEnabled && hasDeploymentErrors;

  return (
    !shouldSuppressEmptyStateForErrors &&
    (availableProjectsCount === 0 || (!isLoading && !hasDeployments) || !hasDeployMethods)
  );
};

const GlobalDeploymentsView: React.FC<GlobalDeploymentsViewProps> = ({
  projects,
  projectsLoaded,
  hidePageDescription = false,
  useSubTabPaths = false,
}) => {
  const { preferredProject } = React.useContext(ProjectsContext);
  const {
    activeProject,
    projects: workingProjects,
    status: workingProjectStatus,
  } = useWorkingProject();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const loadingDescription = isUnifiedProjectSelectorEnabled
    ? 'Loading deployments for the selected project.'
    : 'Retrieving model data from all projects in the cluster. This can take a few minutes.';
  const availableProjects = isUnifiedProjectSelectorEnabled ? workingProjects : projects;
  const navigate = useNavigate();

  const { hasDeployMethods } = useModelServingDeployMethods();
  const {
    deployments,
    loaded: deploymentsLoaded,
    errors: deploymentsErrors,
  } = React.useContext(ModelDeploymentsContext);
  const hasDeployments = deployments && deployments.length > 0;
  const isLoading = !deploymentsLoaded || !projectsLoaded;
  const projectsLoadError = getWorkingProjectLoadError(
    isUnifiedProjectSelectorEnabled,
    workingProjectStatus,
  );
  const hasDeploymentErrors = Boolean(deploymentsErrors?.length);
  const isEmpty = shouldShowGlobalDeploymentsEmptyState({
    isUnifiedProjectSelectorEnabled,
    hasDeploymentErrors,
    availableProjectsCount: availableProjects.length,
    isLoading,
    hasDeployments: Boolean(hasDeployments),
    hasDeployMethods,
  });

  const { projects: modelProjects } = React.useContext(ModelDeploymentsContext);
  const { namespace: modelNamespace } = useParams<{ namespace: string }>();
  const currentProject = modelProjects?.find(byName(modelNamespace));

  const pageDescription = hidePageDescription
    ? undefined
    : 'View and manage the health and performance of deployed models. ';

  const deploymentErrorsAlert =
    hasDeploymentErrors && deploymentsErrors ? (
      <Alert
        variant="danger"
        isInline
        title="Error encountered while loading deployments"
        isExpandable
        data-testid="error-loading-deployments"
      >
        <List>
          {deploymentsErrors.map((error) => (
            <ListItem key={error.message}>{error.message}</ListItem>
          ))}
        </List>
      </Alert>
    ) : null;

  const getDeploymentsPath = React.useCallback(
    (ns: string) => (useSubTabPaths ? deploymentsInternalPath(ns) : deploymentsLegacyPath(ns)),
    [useSubTabPaths],
  );

  return (
    <>
      {useSubTabPaths && !isUnifiedProjectSelectorEnabled && (
        <ModelServingProjectSelection getRedirectPath={getDeploymentsPath} />
      )}
      {deploymentErrorsAlert}
      <ApplicationsPage
        loaded={!isLoading}
        loadingContent={
          <GlobalModelsLoading
            title="Loading"
            description={loadingDescription}
            onCancel={() => {
              const redirectProjectName = isUnifiedProjectSelectorEnabled
                ? activeProject?.name
                : preferredProject?.metadata.name ?? projects[0]?.metadata.name;
              if (redirectProjectName) {
                navigate(getDeploymentsPath(redirectProjectName));
              }
            }}
          />
        }
        loadError={projectsLoadError}
        empty={isEmpty}
        emptyStatePage={
          availableProjects.length === 0 ? (
            <NoProjectsPage />
          ) : !hasDeployMethods ? (
            <EmptyModelServingPlatform />
          ) : (
            <GlobalNoModelsView project={currentProject ?? undefined} />
          )
        }
        description={pageDescription}
        noTitle // rendered inside a TabRoutePage which provides the title
        noHeader={useSubTabPaths}
        title={<TitleWithIcon title="Deployments" objectType={ProjectObjectType.deployedModels} />}
        headerContent={
          useSubTabPaths || isUnifiedProjectSelectorEnabled ? undefined : (
            <ModelServingProjectSelection getRedirectPath={getDeploymentsPath} />
          )
        }
        removeChildrenTopPadding={useSubTabPaths}
        provideChildrenPadding
      >
        <DeploymentsBannerSlot />
        <GlobalDeploymentsTable deployments={deployments ?? []} loaded />
      </ApplicationsPage>
    </>
  );
};

export default GlobalDeploymentsView;
