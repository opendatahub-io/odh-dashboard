import React from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { Breadcrumb, BreadcrumbItem } from '@patternfly/react-core';
import { ApplicationsPage, EmptyStateErrorMessage, InvalidProject } from '@odh-dashboard/ui-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import { AddProviderReferenceSource } from '~/app/types/event-tracking';
import ProjectChangeConfirmation from '~/app/components/ProjectChangeConfirmation';
import CreateExternalModelForm from './CreateExternalModel/CreateExternalModelForm';
import NoProjectsPage from './NoProjectsPage';
import { deploymentsExternalPath, getAddProviderReferenceSourceFromLocationState } from './const';

const CreateExternalModelPage: React.FC = () => {
  const location = useLocation();
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const {
    activeProject,
    projects,
    selectProject,
    registerProjectRouteSync,
    status: workingProjectStatus,
  } = useWorkingProject();
  const { externalProvidersLoaded, externalProvidersError } = useExternalModelsContext();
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

  const addProviderReferenceSource =
    getAddProviderReferenceSourceFromLocationState(location.state) ??
    AddProviderReferenceSource.TOOLBAR;

  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={deploymentsExternalPath(resolvedNamespace)} replace />;
  }

  const returnTo = deploymentsExternalPath(resolvedNamespace ?? '');
  const hasTerminalProjectState = isRouteInvalid || noProjects || noProjectSelected;
  const hasProjectSelectionState =
    isUnifiedProjectSelectorEnabled &&
    requiresWorkingProjectSelection(workingProjectStatus) &&
    workingProjectStatus !== WorkingProjectStatusValue.Loading;
  const loaded =
    hasTerminalProjectState ||
    hasProjectSelectionState ||
    (namespacesLoaded && (externalProvidersLoaded || !!externalProvidersError));

  return (
    <ApplicationsPage
      title="Add external model"
      description="Add a new external model to the MaaS gateway. External models can reference one or more providers."
      breadcrumb={
        <Breadcrumb>
          <BreadcrumbItem
            render={() => (
              <Link to={returnTo} data-testid="breadcrumb-external-models-link">
                External models
              </Link>
            )}
          />
          <BreadcrumbItem isActive>Add external model</BreadcrumbItem>
        </Breadcrumb>
      }
      loaded={loaded}
      empty={noProjects || noProjectSelected || isRouteInvalid}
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
        ) : (
          <NoProjectsPage />
        )
      }
      loadError={namespacesLoadError || externalProvidersError}
    >
      <ProjectChangeConfirmation
        getProjectPath={deploymentsExternalPath}
        description={(projectName) =>
          `Switching to ${projectName} will discard your progress in the external model form.`
        }
      />
      {!noProjects && !noProjectSelected && !isRouteInvalid && resolvedNamespace && (
        <CreateExternalModelForm
          namespace={resolvedNamespace}
          returnTo={returnTo}
          addProviderReferenceSource={addProviderReferenceSource}
        />
      )}
    </ApplicationsPage>
  );
};

export default CreateExternalModelPage;
