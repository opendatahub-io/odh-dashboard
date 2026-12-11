import * as React from 'react';
import { Navigate, Outlet, useParams } from 'react-router-dom';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import EmptyStateErrorMessage from '@odh-dashboard/ui-core/components/EmptyStateErrorMessage';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import { ModelTrainingContextProvider } from './ModelTrainingContext';
import ModelTrainingNoProjects from '../components/ModelTrainingNoProjects';
import ModelTrainingProjectSelector from '../components/ModelTrainingProjectSelector';

type ApplicationPageProps = React.ComponentProps<typeof ApplicationsPage>;
type EmptyStateProps = 'emptyStatePage' | 'empty';

type ModelTrainingCoreLoaderProps = {
  getInvalidRedirectPath: (namespace: string) => string;
};

type ApplicationPageRenderState = Pick<ApplicationPageProps, EmptyStateProps>;

const ModelTrainingCoreLoader: React.FC<ModelTrainingCoreLoaderProps> = ({
  getInvalidRedirectPath,
}) => {
  const { namespace } = useParams<{ namespace: string }>();
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
    status: workingProjectStatus,
  } = useWorkingProject();
  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects: workingProjects,
    selectProject,
    enabled: true,
    getProjectPath: getInvalidRedirectPath,
    registerProjectRouteSync,
  });

  const hasInvalidWorkingProjectRoute =
    workingProjectStatus === WorkingProjectStatusValue.RouteInvalid;

  let renderStateProps: ApplicationPageRenderState & { children?: React.ReactNode };
  if (namespace && (workingProjects.length > 0 || hasInvalidWorkingProjectRoute)) {
    const foundProject = workingProjects.find(({ name }) => name === namespace);
    if (foundProject) {
      // Render the content
      return (
        <ModelTrainingContextProvider namespace={namespace}>
          <Outlet />
        </ModelTrainingContextProvider>
      );
    }

    // They ended up on a non-valid project path
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <InvalidProject namespace={namespace} getRedirectPath={getInvalidRedirectPath} />
      ),
    };
  } else if (workingProjects.length === 0) {
    renderStateProps = {
      empty: true,
      emptyStatePage: <ModelTrainingNoProjects />,
    };
  } else if (requiresWorkingProjectSelection(workingProjectStatus) || !activeProject) {
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <EmptyStateErrorMessage
          title="Select a project to begin"
          bodyText="Choose a project from the project selector to continue."
        />
      ),
    };
  } else {
    return <Navigate to={getInvalidRedirectPath(activeProject.name)} replace />;
  }

  return (
    <ApplicationsPage
      {...renderStateProps}
      title="Training jobs"
      description="Select a project to view its PyTorch training jobs. Monitor training progress and manage distributed training workloads across your data science projects."
      loaded
      headerContent={<ModelTrainingProjectSelector getRedirectPath={getInvalidRedirectPath} />}
      provideChildrenPadding
    />
  );
};

export default ModelTrainingCoreLoader;
