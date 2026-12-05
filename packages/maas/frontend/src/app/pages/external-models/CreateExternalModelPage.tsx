import React from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import { Breadcrumb, BreadcrumbItem } from '@patternfly/react-core';
import { ApplicationsPage, useProjectChangeHandler } from '@odh-dashboard/ui-core';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { useExternalModelsContext } from '~/app/context/ExternalModelsContext';
import { useExternalModelsNamespace } from '~/app/hooks/useExternalModelsNamespace';
import { AddProviderReferenceSource } from '~/app/types/event-tracking';
import CreateExternalModelForm from './CreateExternalModel/CreateExternalModelForm';
import { deploymentsExternalPath, getAddProviderReferenceSourceFromLocationState } from './const';

type CreateExternalModelPageProps = {
  isUnifiedProjectSelectorEnabled?: boolean;
};

const CreateExternalModelPage: React.FC<CreateExternalModelPageProps> = ({
  isUnifiedProjectSelectorEnabled = false,
}) => {
  const location = useLocation();
  const navigate = useNavigate();
  const { activeProject, projects, selectProject, registerProjectRouteSync } = useWorkingProject();
  const { externalProvidersLoaded, externalProvidersError } = useExternalModelsContext();
  const { resolvedNamespace, namespacesLoaded, namespacesLoadError, shouldRedirect } =
    useExternalModelsNamespace(isUnifiedProjectSelectorEnabled);

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: resolvedNamespace,
    projects,
    selectProject,
    enabled: isUnifiedProjectSelectorEnabled,
    getProjectPath: deploymentsExternalPath,
    registerProjectRouteSync,
  });

  const addProviderReferenceSource =
    getAddProviderReferenceSourceFromLocationState(location.state) ??
    AddProviderReferenceSource.TOOLBAR;

  useProjectChangeHandler((nextProject) => ({
    description: `Switching to ${
      nextProject.displayName || nextProject.name
    } will discard your progress in the external model form.`,
    onConfirm: async () => {
      await selectProject(nextProject);
      navigate(deploymentsExternalPath(nextProject.name));
    },
  }));

  if (shouldRedirect && resolvedNamespace) {
    return <Navigate to={deploymentsExternalPath(resolvedNamespace)} replace />;
  }

  const returnTo = deploymentsExternalPath(resolvedNamespace ?? '');
  const loaded = namespacesLoaded && (externalProvidersLoaded || !!externalProvidersError);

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
      empty={false}
      loadError={namespacesLoadError || externalProvidersError}
    >
      {resolvedNamespace && (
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
