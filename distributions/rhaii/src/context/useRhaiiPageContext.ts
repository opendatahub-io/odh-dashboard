import * as React from 'react';
import type { TrackingPageContext } from '@odh-dashboard/analytics/types';
import { useExtensions } from '@odh-dashboard/plugin-core';
import {
  isRouteExtension,
  isTabRoutePageExtension,
  isTabRouteTabExtension,
} from '@odh-dashboard/plugin-core/extension-points';
import { matchRoutes } from 'react-router-dom';

type RoutePageContext = Pick<TrackingPageContext, 'path' | 'title'>;

export const useRhaiiPageContext = (pathname: string): RoutePageContext | undefined => {
  const tabPages = useExtensions(isTabRoutePageExtension);
  const tabs = useExtensions(isTabRouteTabExtension);
  const routes = useExtensions(isRouteExtension);

  return React.useMemo(() => {
    const tabRoutes = tabPages.flatMap(({ properties: page }) => [
      { path: page.href, context: { path: page.href, title: page.title } },
      ...tabs
        .filter(({ properties: tab }) => tab.pageId === page.id)
        .map(({ properties: tab }) => {
          const path = `${page.href}/${tab.id}`;
          return { path: `${path}/*`, context: { path, title: tab.singleTabTitle ?? tab.title } };
        }),
    ]);
    // Group tab content and standalone child routes such as the deployment wizard under its tab.
    const tabMatch = matchRoutes(tabRoutes, pathname)?.[0]?.route;
    if (tabMatch) {
      return tabMatch.context;
    }

    const route = matchRoutes(
      routes.map(({ properties }) => properties),
      pathname,
    )?.[0]?.route;
    return route && route.path !== '/'
      ? { path: route.path, title: route.id ?? route.path }
      : undefined;
  }, [pathname, routes, tabPages, tabs]);
};
