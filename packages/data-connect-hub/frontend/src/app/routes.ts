import { DeploymentMode } from 'mod-arch-core';
import { DEPLOYMENT_MODE } from '~/app/utilities/const';
import type { ConnectionAssetSummary } from '~/app/types';

const routeBase =
  DEPLOYMENT_MODE === DeploymentMode.Federated ? '/ai-hub/connections' : '/main-view';

export const connectionDetailsRoute = (connectionId: string, namespace: string): string =>
  `${routeBase}/connections/${encodeURIComponent(connectionId)}?project=${encodeURIComponent(
    namespace,
  )}`;

export const connectionsListingRoute = (): string => `${routeBase}/connections`;

export const connectionTypesListingRoute = (): string => `${routeBase}/connection-types`;
const detailRouteListingByParam: Record<string, string> = {
  connectionId: connectionsListingRoute(),
  connectionTypeId: connectionTypesListingRoute(),
};

export const getListingRouteForParams = (
  params: Readonly<Record<string, string | undefined>>,
): string | undefined =>
  Object.keys(params)
    .filter((paramName) => params[paramName] !== undefined)
    .map((paramName) => detailRouteListingByParam[paramName])
    .find(Boolean);

export const dataRegistryAssetDetailsRoute = (
  project: string,
  asset: Pick<ConnectionAssetSummary, 'asset_type' | 'collection' | 'name'>,
): string =>
  `/ai-hub/data/browse/assets/${asset.asset_type}/${encodeURIComponent(
    project,
  )}/${encodeURIComponent(asset.collection)}/${encodeURIComponent(asset.name)}`;

export const projectHomeRoute = (namespace: string): string | undefined =>
  DEPLOYMENT_MODE === DeploymentMode.Federated ? `/projects/${namespace}` : undefined;
