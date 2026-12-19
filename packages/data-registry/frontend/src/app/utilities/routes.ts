import type { ConnectionRef } from '~/app/types';
import type { RegistryAsset } from '~/app/hooks/useAssets';

export const DATA_REGISTRY_BROWSE_PATH = '/ai-hub/data/browse';
export const GLOBAL_DATA_ASSETS_PATH = '/ai-hub/data/global-data-assets';

export const globalAssetDetailUrl = (asset: RegistryAsset, localProject?: string): string => {
  const detailPath = `${GLOBAL_DATA_ASSETS_PATH}/assets/${asset.assetType}/${encodeURIComponent(
    asset.collection,
  )}/${encodeURIComponent(asset.resourceName)}`;
  return localProject ? `${detailPath}?project=${encodeURIComponent(localProject)}` : detailPath;
};

export const browseUrl = (project?: string): string => {
  if (!project) {
    return DATA_REGISTRY_BROWSE_PATH;
  }
  return `${DATA_REGISTRY_BROWSE_PATH}?project=${encodeURIComponent(project)}`;
};

export const assetDetailUrl = (
  project: string,
  collection: string,
  name: string,
  assetType: 'table' | 'volume' = 'table',
): string =>
  `${DATA_REGISTRY_BROWSE_PATH}/assets/${assetType}/${encodeURIComponent(
    project,
  )}/${encodeURIComponent(collection)}/${encodeURIComponent(name)}`;

export const collectionDetailUrl = (project: string, collection: string): string =>
  `${DATA_REGISTRY_BROWSE_PATH}/collections/${encodeURIComponent(project)}/${encodeURIComponent(
    collection,
  )}`;

export const projectConnectionsUrl = (project: string): string =>
  `/projects/${encodeURIComponent(project)}?section=connections`;

export const projectDchConnectionsUrl = (project: string): string =>
  `/ai-hub/connections/connections?project=${encodeURIComponent(project)}`;

export const projectConnectionUrl = (project: string, connectionRef: ConnectionRef): string =>
  connectionRef.type === 'dch' ? projectDchConnectionsUrl(project) : projectConnectionsUrl(project);
