import React from 'react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { Breadcrumb, BreadcrumbItem } from '@patternfly/react-core';
import { ApplicationsPage, EmptyStateErrorMessage, InvalidProject } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import ProjectChangeConfirmation from '~/app/components/ProjectChangeConfirmation';
import CreateExternalModelForm from './CreateExternalModel/CreateExternalModelForm';
import { deploymentsExternalPath } from './const';
import NoProjectsPage from './NoProjectsPage';

const EditExternalModelPage: React.FC = () => {
  const { modelName = '' } = useParams<{ modelName: string }>();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject, projects, selectProject, registerProjectRouteSync } = useWorkingProject();
  const { externalProvidersLoaded, externalProvidersError, externalModels, externalModelsLoaded } =
    useExternalModelsContext();
  const {
    resolvedNamespace,
    urlNamespace,
    namespacesLoaded,
    namespacesLoadError,
    shouldRedirect,
    noProjects,
    noProjectSelected,
    isRouteInvalid,
  } = useExternalModelsNamespace();

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: urlNamespace,
    projects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectPath: deploymentsExternalPath,
    registerProjectRouteSync,
  });

  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={deploymentsExternalPath(resolvedNamespace)} replace />;
  }

  const returnTo = deploymentsExternalPath(resolvedNamespace ?? '');
  const loaded =
    namespacesLoaded &&
    externalModelsLoaded &&
    (externalProvidersLoaded || !!externalProvidersError);
  const externalModel = externalModels.find((model) => model.name === modelName);
  const displayName = externalModel?.displayName ?? modelName;
  const hasTerminalProjectState = noProjects || noProjectSelected || isRouteInvalid;
  const modelNotFound = loaded && !hasTerminalProjectState && !externalModel;

  return (
    <ApplicationsPage
      title="Edit external model"
      description={
        <>
          Update the configuration for <strong>{displayName}</strong>.
        </>
      }
      breadcrumb={
        <Breadcrumb>
          <BreadcrumbItem
            render={() => (
              <Link to={returnTo} data-testid="breadcrumb-external-models-link">
                External models
              </Link>
            )}
          />
          <BreadcrumbItem isActive>{`Edit ${displayName}`}</BreadcrumbItem>
        </Breadcrumb>
      }
      loaded={
        loaded || hasTerminalProjectState || !!(namespacesLoadError || externalProvidersError)
      }
      empty={hasTerminalProjectState || (loaded && !externalModel)}
      emptyStatePage={
        isRouteInvalid ? (
          <InvalidProject
            namespace={urlNamespace}
            getRedirectPath={deploymentsExternalPath}
            syncWorkingProject
          />
        ) : noProjectSelected ? (
          <EmptyStateErrorMessage
            title="Select a project to begin"
            bodyText="Choose a project from the project selector to continue."
          />
        ) : modelNotFound ? (
          <EmptyStateErrorMessage
            title="External model not found"
            bodyText="The requested external model could not be found in this project."
          />
        ) : (
          <NoProjectsPage />
        )
      }
      loadError={namespacesLoadError || externalProvidersError}
      errorMessage="Unable to load external model."
    >
      <ProjectChangeConfirmation
        getProjectPath={deploymentsExternalPath}
        description={(projectName: string) =>
          `Switching to ${projectName} will discard your progress in the external model form.`
        }
      />
      {!hasTerminalProjectState && resolvedNamespace && externalModel && (
        <CreateExternalModelForm
          key={`${resolvedNamespace}/${externalModel.name}`}
          namespace={resolvedNamespace}
          returnTo={returnTo}
          externalModel={externalModel}
        />
      )}
    </ApplicationsPage>
  );
};

export default EditExternalModelPage;
