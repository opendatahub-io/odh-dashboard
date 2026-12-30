import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ProjectsContext } from '@odh-dashboard/ui-core';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { byName } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  Bullseye,
  Button,
  EmptyStateActions,
  EmptyStateFooter,
  EmptyStateBody,
  EmptyState,
  Spinner,
} from '@patternfly/react-core';
import { ExclamationCircleIcon } from '@patternfly/react-icons';
import ModelDeploymentWizard from './ModelDeploymentWizard';
import { ModelDeploymentsProvider } from '../../concepts/ModelDeploymentsContext';
import { useAvailableClusterPlatforms } from '../../concepts/useAvailableClusterPlatforms';
import { useProjectServingPlatform } from '../../concepts/useProjectServingPlatform';

const ErrorContent: React.FC<{ error: Error }> = ({ error }) => {
  return (
    <Bullseye>
      <EmptyState
        headingLevel="h4"
        icon={ExclamationCircleIcon}
        titleText="Unable to load model deployment wizard"
      >
        <EmptyStateBody>{error.message}</EmptyStateBody>
        <EmptyStateFooter>
          <EmptyStateActions>
            <Button
              variant="primary"
              component={(props: React.ComponentProps<'a'>) => (
                <Link {...props} to="/ai-hub/models/deployments/" />
              )}
            >
              Return to deployments
            </Button>
          </EmptyStateActions>
        </EmptyStateFooter>
      </EmptyState>
    </Bullseye>
  );
};

export const ModelDeploymentWizardPage: React.FC = () => {
  const location = useLocation();

  // Extract state from navigation
  const existingData = location.state?.initialData;
  const existingDeployment = location.state?.existingDeployment;
  const returnRoute = location.state?.returnRoute;
  const cancelReturnRoute = location.state?.cancelReturnRoute ?? returnRoute;
  const isUnifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const { activeProject, projects: workingProjects } = useWorkingProject();
  const resolvedProjectName =
    location.state?.projectName ??
    (isUnifiedProjectSelectorEnabled ? activeProject?.name : undefined);
  // refreshKey is used to force the wizard to re-mount when refreshing with updated deployment data
  const refreshKey: number | undefined = location.state?.refreshKey;

  const { projects, loaded: projectsLoaded } = React.useContext(ProjectsContext);
  const currentProject = React.useMemo(() => {
    if (!resolvedProjectName) {
      return undefined;
    }

    if (isUnifiedProjectSelectorEnabled) {
      return workingProjects.find(({ name }) => name === resolvedProjectName)?.project;
    }

    return projects.find(byName(resolvedProjectName));
  }, [isUnifiedProjectSelectorEnabled, projects, resolvedProjectName, workingProjects]);

  const { clusterPlatforms, clusterPlatformsLoaded, clusterPlatformsError } =
    useAvailableClusterPlatforms();
  const { activePlatform } = useProjectServingPlatform(currentProject, clusterPlatforms);
  const projectsReady = isUnifiedProjectSelectorEnabled ? Boolean(currentProject) : projectsLoaded;

  if (!projectsReady || !clusterPlatformsLoaded) {
    return (
      <Bullseye>
        <Spinner />
      </Bullseye>
    );
  }

  if (clusterPlatformsError) {
    return (
      <ErrorContent
        error={
          new Error(
            !currentProject
              ? `Project ${resolvedProjectName ?? ''} not found.`
              : !activePlatform
              ? 'No model serving platform is configured for this project.'
              : 'Unable to edit model deployment.',
          )
        }
      />
    );
  }

  return (
    <ModelDeploymentsProvider projects={currentProject ? [currentProject] : []}>
      <ModelDeploymentWizard
        key={`${resolvedProjectName ?? ''}-${refreshKey ?? ''}`}
        project={currentProject}
        title={existingDeployment ? 'Edit model deployment' : 'Deploy a model'}
        primaryButtonText={existingDeployment ? 'Update deployment' : 'Deploy model'}
        description={
          existingDeployment
            ? 'Update your model deployment configuration.'
            : 'Configure deployment options for this model version.'
        }
        initialFormDataFromNav={existingData}
        existingDeployment={existingDeployment}
        returnRoute={returnRoute}
        cancelReturnRoute={cancelReturnRoute}
      />
    </ModelDeploymentsProvider>
  );
};
