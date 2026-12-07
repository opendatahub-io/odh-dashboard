import React from 'react';
import { ApplicationsPage, ProjectObjectType, ProjectsContext } from '@odh-dashboard/ui-core';
import TitleWithIcon from '@odh-dashboard/ui-core/design/TitleWithIcon';
import { byName, type ProjectKind } from '@odh-dashboard/k8s-core';
import { useNavigate, useParams } from 'react-router-dom';
import { Alert, AlertActionLink, List, ListItem } from '@patternfly/react-core';

import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { useModelResourceApi } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { GlobalNoModelsView } from './GlobalNoModelsView';
import GlobalDeploymentsTable from './GlobalDeploymentsTable';
import ModelServingProjectSelection from './ModelServingProjectSelection';
import NoProjectsPage from './NoProjectsPage';
import GlobalModelsLoading from './GlobalModelsLoading';
import { deploymentsInternalPath, deploymentsLegacyPath } from './deploymentsPaths';
import {
  DeploymentAccessReviewError,
  ModelDeploymentsContext,
} from '../../concepts/ModelDeploymentsContext';
import { useModelServingDeployMethods } from '../../concepts/useModelServingDeployMethods';
import EmptyModelServingPlatform from '../projectDetails/EmptyModelServingPlatform';
import DeploymentsBannerSlot from '../deployments/DeploymentsBannerSlot';

type GlobalDeploymentsViewProps = {
  projects: ProjectKind[];
  projectsLoaded: boolean;
  hidePageDescription?: boolean;
  useSubTabPaths?: boolean;
};

const GlobalDeploymentsView: React.FC<GlobalDeploymentsViewProps> = ({
  projects,
  projectsLoaded,
  hidePageDescription = false,
  useSubTabPaths = false,
}) => {
  const { preferredProject } = React.useContext(ProjectsContext);
  const { discovery, retryDiscovery } = useModelResourceApi() ?? {};
  const discoveryPending = discovery?.status === 'pending';
  const discoveryMessage = discovery && 'message' in discovery ? discovery.message : undefined;
  const navigate = useNavigate();

  const { hasDeployMethods } = useModelServingDeployMethods();
  const {
    deployments,
    loaded: deploymentsLoaded,
    errors: deploymentsErrors,
  } = React.useContext(ModelDeploymentsContext);
  const hasDeployments = deployments && deployments.length > 0;
  const isLoading = discoveryPending || !deploymentsLoaded || !projectsLoaded;
  const isEmpty = projects.length === 0 || (!isLoading && !hasDeployments) || !hasDeployMethods;

  const { projects: modelProjects } = React.useContext(ModelDeploymentsContext);
  const { namespace: modelNamespace } = useParams<{ namespace: string }>();
  const currentProject = modelProjects?.find(byName(modelNamespace));

  const deploymentErrorMessages = Array.from(
    new Set(deploymentsErrors?.map((error) => error.message)),
  );
  const accessReviewErrors =
    deploymentsErrors?.filter((error) => error instanceof DeploymentAccessReviewError) ?? [];
  const retryAfterWatchError = deploymentsErrors?.some((error) => error instanceof K8sStatusError)
    ? retryDiscovery
    : undefined;
  const pageDescription = hidePageDescription
    ? undefined
    : 'View and manage the health and performance of deployed models. ';

  const deploymentErrorsAlert =
    deploymentErrorMessages.length > 0 ? (
      <Alert
        variant="danger"
        isInline
        title="Error encountered while loading deployments"
        isExpandable
        data-testid="error-loading-deployments"
        actionLinks={
          (retryAfterWatchError || accessReviewErrors.length > 0) && (
            <>
              {retryAfterWatchError && (
                <AlertActionLink onClick={retryAfterWatchError}>Retry discovery</AlertActionLink>
              )}
              {accessReviewErrors.length > 0 && (
                <AlertActionLink
                  onClick={() => accessReviewErrors.forEach((error) => error.retry())}
                >
                  Retry access checks
                </AlertActionLink>
              )}
            </>
          )
        }
      >
        <List>
          {deploymentErrorMessages.map((message) => (
            <ListItem key={message}>{message}</ListItem>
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
      {useSubTabPaths && <ModelServingProjectSelection getRedirectPath={getDeploymentsPath} />}
      {discoveryMessage ? (
        <Alert
          variant="warning"
          isInline
          title="LLM deployments unavailable"
          actionLinks={
            retryDiscovery && (
              <AlertActionLink onClick={retryDiscovery}>Retry discovery</AlertActionLink>
            )
          }
        >
          {discoveryMessage}
        </Alert>
      ) : (
        deploymentErrorsAlert
      )}
      <ApplicationsPage
        loaded={!isLoading}
        loadingContent={
          <GlobalModelsLoading
            title="Loading"
            description={
              discoveryPending
                ? 'Checking LLM deployment API availability.'
                : 'Retrieving model data from all projects in the cluster. This can take a few minutes.'
            }
            onCancel={() => {
              const redirectProject =
                preferredProject ?? (projects.length > 0 ? projects[0] : undefined);
              if (redirectProject) {
                navigate(getDeploymentsPath(redirectProject.metadata.name));
              }
            }}
          />
        }
        empty={isEmpty}
        emptyStatePage={
          discoveryMessage && !hasDeployMethods ? (
            <></>
          ) : projects.length === 0 ? (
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
          useSubTabPaths ? undefined : (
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
