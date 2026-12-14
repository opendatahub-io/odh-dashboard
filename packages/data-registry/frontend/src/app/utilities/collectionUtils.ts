import { DEFAULT_COLLECTION_NAME } from '~/app/utilities/collectionConstants';

export type CollectionAssetRef = {
  resourceName: string;
  assetType: 'table' | 'volume';
};

export const collectionAssetKey = (asset: CollectionAssetRef): string =>
  `${asset.assetType}:${asset.resourceName}`;

export const unexpectedCollectionAssets = (
  confirmed: CollectionAssetRef[],
  current: CollectionAssetRef[],
): CollectionAssetRef[] => {
  const confirmedKeys = new Set(confirmed.map(collectionAssetKey));
  return current.filter((asset) => !confirmedKeys.has(collectionAssetKey(asset)));
};

export const remainingConfirmedAssets = (
  confirmed: CollectionAssetRef[],
  current: CollectionAssetRef[],
): CollectionAssetRef[] => {
  const currentKeys = new Set(current.map(collectionAssetKey));
  return confirmed.filter((asset) => currentKeys.has(collectionAssetKey(asset)));
};

export const COLLECTION_NAME_MAX_LENGTH = 63;
export const COLLECTION_NAME_REGEX = /^[a-z0-9][a-z0-9-]*[a-z0-9]$|^[a-z0-9]$/;

export const collectionNameError = (value: string): string => {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length > COLLECTION_NAME_MAX_LENGTH) {
    return 'Name must be 63 characters or fewer.';
  }
  if (!COLLECTION_NAME_REGEX.test(trimmed)) {
    return 'Name must contain only lowercase letters, numbers, and hyphens.';
  }
  return '';
};

export const collectionRenameError = (value: string, currentName: string): string => {
  const formatError = collectionNameError(value);
  if (formatError) {
    return formatError;
  }
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed === currentName) {
    return 'Enter a different name.';
  }
  if (trimmed === DEFAULT_COLLECTION_NAME) {
    return 'The default collection already exists.';
  }
  return '';
};

export const parseCollectionDescription = (
  properties: Record<string, string>,
  project: string,
  collection: string,
): string => {
  const nsKey = `_ns_${project}_${collection}`;
  if (properties[nsKey]) {
    try {
      const nsData = JSON.parse(properties[nsKey]);
      return nsData.description || '';
    } catch {
      return properties.description || '';
    }
  }
  return properties.description || '';
};
