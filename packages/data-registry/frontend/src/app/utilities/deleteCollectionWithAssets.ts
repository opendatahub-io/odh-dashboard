import {
  deleteCollection,
  deleteGenericTable,
  deleteVolume,
  fetchAssets,
  fetchVolumes,
  isNotFoundError,
} from '~/app/api/dataRegistry';
import type { CollectionAssetRef } from '~/app/utilities/collectionUtils';

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : 'Unknown error';

const deleteOneAsset = (
  project: string,
  collection: string,
  asset: CollectionAssetRef,
): Promise<void> => {
  const { resourceName, assetType } = asset;
  // The declared union is only table | volume. Widen so a bad runtime value
  // still reaches default instead of being treated as a table.
  const runtimeAssetType: string = assetType;
  switch (runtimeAssetType) {
    case 'volume':
      return deleteVolume(project, collection, resourceName);
    case 'table':
      return deleteGenericTable(project, collection, resourceName);
    default:
      return Promise.reject(new Error(`Asset "${resourceName}" has an unknown type.`));
  }
};

export const listCollectionAssetRefs = async (
  project: string,
  collection: string,
): Promise<CollectionAssetRef[]> => {
  const [tables, volumes] = await Promise.all([
    fetchAssets(project, collection),
    fetchVolumes(project, collection),
  ]);
  return [
    ...tables.assets.map((asset) => ({
      resourceName: asset.name,
      assetType: 'table' as const,
    })),
    ...volumes.volumes.map((asset) => ({
      resourceName: asset.name,
      assetType: 'volume' as const,
    })),
  ];
};

/**
 * Delete the remaining confirmed assets, then the collection.
 * A 404 on an asset is treated as already gone. Any other asset failure stops
 * the loop and leaves the collection in place. There is no transaction.
 */
export const deleteCollectionWithAssets = async (
  project: string,
  collection: string,
  assets: CollectionAssetRef[],
): Promise<void> => {
  const deleted: string[] = [];
  for (const asset of assets) {
    try {
      await deleteOneAsset(project, collection, asset);
      deleted.push(asset.resourceName);
    } catch (error) {
      if (isNotFoundError(error)) {
        deleted.push(asset.resourceName);
        continue;
      }
      const reason = errorMessage(error);
      if (deleted.length === 0) {
        throw new Error(
          `Could not delete asset "${asset.resourceName}". The collection was not deleted. ${reason}`,
        );
      }
      throw new Error(
        `Deleted ${deleted.length} of ${assets.length} assets. Stopped at "${asset.resourceName}": ${reason} The collection was not deleted. Assets already removed stay removed.`,
      );
    }
  }

  try {
    await deleteCollection(project, collection);
  } catch (error) {
    const reason = errorMessage(error);
    if (assets.length === 0) {
      throw new Error(reason);
    }
    throw new Error(
      `All remaining assets were deleted, but the collection could not be removed: ${reason}`,
    );
  }
};
