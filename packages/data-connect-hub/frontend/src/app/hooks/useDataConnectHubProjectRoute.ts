import * as React from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import {
  updateProjectQueryParam,
  type ProjectRouteLocation,
} from '@odh-dashboard/plugin-core/routing';
import { getListingRouteForParams } from '~/app/routes';

type UseDataConnectHubProjectRouteResult = {
  requestedProject: string;
  routeProjectName: string | undefined;
  getProjectLocation: (projectName: string) => ProjectRouteLocation;
};

export const useDataConnectHubProjectRoute = (
  activeProjectName?: string,
): UseDataConnectHubProjectRouteResult => {
  const location = useLocation();
  const params = useParams();
  const [searchParams] = useSearchParams();
  const requestedProject = searchParams.get('project') ?? '';
  const listingRoute = getListingRouteForParams(params);

  const routeProjectName = requestedProject || activeProjectName;
  const getProjectLocation = React.useCallback(
    (projectName: string): ProjectRouteLocation => ({
      ...(listingRoute
        ? { pathname: listingRoute() }
        : { pathname: location.pathname, hash: location.hash }),
      search: updateProjectQueryParam(location.search, 'project', projectName),
    }),
    [listingRoute, location.hash, location.pathname, location.search],
  );

  return { requestedProject, routeProjectName, getProjectLocation };
};
