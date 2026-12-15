import * as React from 'react';
import { EmptyState, EmptyStateBody, EmptyStateVariant } from '@patternfly/react-core';
import { ExclamationCircleIcon, SearchIcon } from '@patternfly/react-icons';
import { Navigate, Outlet, useLocation, useParams } from 'react-router-dom';
import { useWorkingProjectRouteSync } from '@odh-dashboard/plugin-core/routing';
import {
  requiresWorkingProjectSelection,
  useWorkingProject,
  WorkingProjectStatusValue,
  WorkingProjectStatusLabelValue,
  type ProjectIdentity,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { ApplicationsPage } from '@odh-dashboard/ui-core';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import { CollectionsContextProvider } from '~/app/context/CollectionsContext';
import EvalHubNoProjects from './EvalHubNoProjects';
import EvalHubInvalidProject from './EvalHubInvalidProject';
import EvalHubHeader from './EvalHubHeader';

type ApplicationPageProps = React.ComponentProps<typeof ApplicationsPage>;
type EmptyStateProps = 'emptyStatePage' | 'empty';

type EvalHubCoreLoaderProps = {
  getInvalidRedirectPath: (namespace: string) => string;
};

type ApplicationPageRenderState = Pick<ApplicationPageProps, EmptyStateProps>;

const EvalHubCoreLoader: React.FC<EvalHubCoreLoaderProps> = ({ getInvalidRedirectPath }) => {
  const { namespace } = useParams<{ namespace: string }>();
  const { pathname } = useLocation();
  const projectPath = namespace ? getInvalidRedirectPath(namespace).replace(/\/+$/, '') : '';
  const normalizedPathname = pathname.replace(/\/+$/, '');
  const isProjectListPage =
    !!projectPath &&
    (normalizedPathname === projectPath ||
      normalizedPathname === `${projectPath}/collections` ||
      (normalizedPathname.startsWith(`${projectPath}/collections/`) &&
        normalizedPathname.slice(`${projectPath}/collections/`.length).split('/').length === 1));
  const {
    activeProject,
    projects: workingProjects,
    selectProject,
    registerProjectRouteSync,
    status: workingProjectStatus,
  } = useWorkingProject();
  const { namespaces, namespacesLoaded, preferredNamespace } =
    useNamespaceSelectorWithPersistence();
  const isWorkingProjectLoading = workingProjectStatus === WorkingProjectStatusValue.Loading;
  // Standalone EvalHub mounts no WorkingProjectProvider, so it keeps the legacy namespace list.
  const isStandaloneMode = workingProjectStatus === WorkingProjectStatusValue.ProviderAbsent;
  const availableProjects: readonly ProjectIdentity[] = isStandaloneMode
    ? namespaces
    : workingProjects;
  const isProjectSourceUnavailable =
    workingProjectStatus === WorkingProjectStatusValue.ProjectSourceError;
  const hasNoProjects = isStandaloneMode
    ? namespaces.length === 0
    : workingProjectStatus === WorkingProjectStatusValue.EmptyList;
  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: namespace,
    projects: workingProjects,
    selectProject,
    enabled: !isStandaloneMode,
    getProjectPath: getInvalidRedirectPath,
    // List routes are project-independent; detail IDs and form selections are not.
    preserveRouteState: isProjectListPage,
    registerProjectRouteSync,
  });

  let renderStateProps: ApplicationPageRenderState & { children?: React.ReactNode };
  if (isWorkingProjectLoading) {
    renderStateProps = { empty: false };
  } else if (isProjectSourceUnavailable) {
    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <EmptyState
          titleText={WorkingProjectStatusLabelValue[workingProjectStatus]}
          headingLevel="h2"
          variant={EmptyStateVariant.lg}
          icon={ExclamationCircleIcon}
          data-testid="eval-hub-projects-unavailable"
        >
          <EmptyStateBody>Unable to load projects. Try again later.</EmptyStateBody>
        </EmptyState>
      ),
    };
  } else if (hasNoProjects) {
    renderStateProps = {
      empty: true,
      emptyStatePage: <EvalHubNoProjects />,
    };
  } else if (namespace) {
    const foundProject = availableProjects.find((n) => n.name === namespace);
    if (foundProject) {
      return (
        <CollectionsContextProvider key={namespace} namespace={namespace}>
          {/* Keying by namespace remounts the page on project switch so namespace-scoped
              page state (drawer selection, run selection, filters) cannot leak across projects */}
          <Outlet key={namespace} />
        </CollectionsContextProvider>
      );
    }

    renderStateProps = {
      empty: true,
      emptyStatePage: (
        <EvalHubInvalidProject namespace={namespace} getRedirectPath={getInvalidRedirectPath} />
      ),
    };
  } else {
    const shouldSelectProject =
      !isStandaloneMode && requiresWorkingProjectSelection(workingProjectStatus);
    if (shouldSelectProject) {
      renderStateProps = {
        empty: true,
        emptyStatePage: (
          <EmptyState
            titleText={WorkingProjectStatusLabelValue[workingProjectStatus]}
            headingLevel="h2"
            variant={EmptyStateVariant.lg}
            icon={SearchIcon}
            data-testid="eval-hub-select-project"
          >
            <EmptyStateBody>Choose a project from the project selector to continue.</EmptyStateBody>
          </EmptyState>
        ),
      };
    } else {
      const redirectNamespace = isStandaloneMode
        ? (preferredNamespace ?? namespaces[0])
        : activeProject;
      if (redirectNamespace) {
        return <Navigate to={getInvalidRedirectPath(redirectNamespace.name)} replace />;
      }
      renderStateProps = { empty: true, emptyStatePage: <EvalHubNoProjects /> };
    }
  }

  return (
    <ApplicationsPage
      {...renderStateProps}
      title={<EvalHubHeader title="Evaluations" />}
      description="Run evaluations on models, agents, and datasets to optimize performance."
      loaded={isStandaloneMode ? namespacesLoaded : !isWorkingProjectLoading}
      provideChildrenPadding
    />
  );
};

export default EvalHubCoreLoader;
