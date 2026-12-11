import React from 'react';
import { EmptyState, EmptyStateBody } from '@patternfly/react-core';
import { useLocation, useSearchParams } from 'react-router-dom';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  updateProjectQueryParam,
  useWorkingProjectRouteSync,
  type ProjectRouteLocation,
} from '@odh-dashboard/plugin-core/routing';
import {
  useWorkingProject,
  WorkingProjectStatusValue,
} from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import ApplicationsPage from '~/app/components/ApplicationsPage';
import { guardrailsRoute } from '~/app/utilities/routes';

const UnifiedProjectRoute: React.FC<React.PropsWithChildren> = ({ children }) => {
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { activeProject, projects, selectProject, registerProjectRouteSync, status } =
    useWorkingProject();
  const isCatalogDetail = location.pathname.startsWith(`${guardrailsRoute}/catalog/`);
  const isCatalog =
    isCatalogDetail ||
    (location.pathname === guardrailsRoute &&
      !['configurations', 'servers'].includes(searchParams.get('tab') ?? ''));
  // Catalog links identify the template's platform namespace, not a working project.
  const requestedProject = isCatalogDetail ? '' : (searchParams.get('namespace') ?? '');
  const project = requestedProject || activeProject?.name || '';
  const getProjectLocation = React.useCallback(
    (name: string): ProjectRouteLocation => {
      if (isCatalogDetail) {
        return { pathname: location.pathname, search: location.search, hash: location.hash };
      }
      const search = new URLSearchParams(location.search);
      if (location.pathname.startsWith(`${guardrailsRoute}/servers/`)) {
        search.set('tab', 'servers');
      } else if (location.pathname.startsWith(`${guardrailsRoute}/configurations/`)) {
        search.set('tab', 'configurations');
      }
      return {
        pathname: guardrailsRoute,
        search: updateProjectQueryParam(search.toString(), 'namespace', name),
      };
    },
    [isCatalogDetail, location.pathname, location.search, location.hash],
  );

  useWorkingProjectRouteSync({
    activeProjectName: activeProject?.name,
    routeProjectName: project || undefined,
    projects,
    selectProject,
    registerProjectRouteSync,
    enabled: true,
    getProjectLocation,
  });

  const loading = status === WorkingProjectStatusValue.Loading;
  const unavailable =
    status === WorkingProjectStatusValue.ProjectSourceError ||
    status === WorkingProjectStatusValue.ProviderAbsent ||
    status === WorkingProjectStatusValue.ListingUnavailable;
  const invalidProject =
    requestedProject && !projects.some(({ name }) => name === requestedProject);

  // Platform templates remain browsable without a project; creation still uses
  // the selected project's existing access reviews.
  if ((!isCatalog || requestedProject) && (loading || unavailable || invalidProject || !project)) {
    let title = 'Select a project to begin';
    let message = 'Choose a project from the project selector to continue.';
    if (unavailable) {
      title = 'Projects unavailable';
      message = 'Your projects could not be loaded. Try again later.';
    } else if (invalidProject) {
      title = 'Project not found';
      message = `Project ${requestedProject} is not available. Choose a project from the project selector to continue.`;
    } else if (status === WorkingProjectStatusValue.EmptyList) {
      title = 'No projects';
    }
    return (
      <ApplicationsPage
        title="Guardrails"
        loaded={!loading}
        empty
        emptyStatePage={
          <EmptyState titleText={title} headingLevel="h2">
            <EmptyStateBody>{message}</EmptyStateBody>
          </EmptyState>
        }
      />
    );
  }

  return <React.Fragment key={project}>{children}</React.Fragment>;
};

const GuardrailsProjectLoader: React.FC<React.PropsWithChildren> = ({ children }) => {
  const enabled = useIsAreaAvailable(SupportedArea.UNIFIED_PROJECT_SELECTOR).status;
  return enabled ? <UnifiedProjectRoute>{children}</UnifiedProjectRoute> : <>{children}</>;
};

export default GuardrailsProjectLoader;
