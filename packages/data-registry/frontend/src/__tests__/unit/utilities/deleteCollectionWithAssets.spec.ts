import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { mockVolumeInfo } from '~/__mocks__/mockVolumeInfo';
import {
  deleteCollection,
  deleteGenericTable,
  deleteVolume,
  fetchAssets,
  fetchVolumes,
} from '~/app/api/dataRegistry';
import {
  deleteCollectionWithAssets,
  listCollectionAssetRefs,
} from '~/app/utilities/deleteCollectionWithAssets';
import type { CollectionAssetRef } from '~/app/utilities/collectionUtils';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  deleteCollection: jest.fn(),
  deleteGenericTable: jest.fn(),
  deleteVolume: jest.fn(),
  fetchAssets: jest.fn(),
  fetchVolumes: jest.fn(),
}));

const mockDeleteCollection = jest.mocked(deleteCollection);
const mockDeleteGenericTable = jest.mocked(deleteGenericTable);
const mockDeleteVolume = jest.mocked(deleteVolume);
const mockFetchAssets = jest.mocked(fetchAssets);
const mockFetchVolumes = jest.mocked(fetchVolumes);

describe('deleteCollectionWithAssets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteCollection.mockResolvedValue(undefined);
    mockDeleteGenericTable.mockResolvedValue(undefined);
    mockDeleteVolume.mockResolvedValue(undefined);
  });

  it('deletes every asset before the collection', async () => {
    await deleteCollectionWithAssets('project', 'analytics', [
      { resourceName: 'claims', assetType: 'table' },
      { resourceName: 'docs', assetType: 'volume' },
    ]);

    expect(mockDeleteGenericTable).toHaveBeenCalledWith('project', 'analytics', 'claims');
    expect(mockDeleteVolume).toHaveBeenCalledWith('project', 'analytics', 'docs');
    expect(mockDeleteCollection).toHaveBeenCalledWith('project', 'analytics');
    expect(mockDeleteGenericTable.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteVolume.mock.invocationCallOrder[0],
    );
    expect(mockDeleteVolume.mock.invocationCallOrder[0]).toBeLessThan(
      mockDeleteCollection.mock.invocationCallOrder[0],
    );
  });

  it('does not delete the collection when an asset delete fails', async () => {
    mockDeleteVolume.mockRejectedValue(new Error('volume denied'));

    await expect(
      deleteCollectionWithAssets('project', 'analytics', [
        { resourceName: 'claims', assetType: 'table' },
        { resourceName: 'docs', assetType: 'volume' },
      ]),
    ).rejects.toThrow(/Stopped at "docs".*collection was not deleted/);

    expect(mockDeleteGenericTable).toHaveBeenCalledTimes(1);
    expect(mockDeleteCollection).not.toHaveBeenCalled();
  });

  it('rejects an unknown asset type and leaves the collection in place', async () => {
    const asset = {
      resourceName: 'mystery',
      assetType: 'blob',
    } as unknown as CollectionAssetRef;

    await expect(deleteCollectionWithAssets('project', 'analytics', [asset])).rejects.toThrow(
      'Asset "mystery" has an unknown type.',
    );

    expect(mockDeleteGenericTable).not.toHaveBeenCalled();
    expect(mockDeleteVolume).not.toHaveBeenCalled();
    expect(mockDeleteCollection).not.toHaveBeenCalled();
  });

  it('leaves the collection in place when its delete fails after the assets are gone', async () => {
    mockDeleteCollection.mockRejectedValue(new Error('still not empty'));

    await expect(
      deleteCollectionWithAssets('project', 'analytics', [
        { resourceName: 'claims', assetType: 'table' },
      ]),
    ).rejects.toThrow(/collection could not be removed/);

    expect(mockDeleteGenericTable).toHaveBeenCalledTimes(1);
  });

  it('treats a missing asset as already deleted and continues', async () => {
    mockDeleteGenericTable.mockRejectedValue(new Error('status code 404: Not Found'));

    await deleteCollectionWithAssets('project', 'analytics', [
      { resourceName: 'claims', assetType: 'table' },
      { resourceName: 'docs', assetType: 'volume' },
    ]);

    expect(mockDeleteGenericTable).toHaveBeenCalledTimes(1);
    expect(mockDeleteVolume).toHaveBeenCalledWith('project', 'analytics', 'docs');
    expect(mockDeleteCollection).toHaveBeenCalledTimes(1);
  });
});

describe('listCollectionAssetRefs', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetchAssets.mockResolvedValue({ assets: [mockAssetResponse({ name: 'claims' })] });
    mockFetchVolumes.mockResolvedValue({ volumes: [mockVolumeInfo({ name: 'docs' })] });
  });

  it('lists live tables and volumes for a collection', async () => {
    await expect(listCollectionAssetRefs('project', 'analytics')).resolves.toEqual([
      { resourceName: 'claims', assetType: 'table' },
      { resourceName: 'docs', assetType: 'volume' },
    ]);
    expect(mockFetchAssets).toHaveBeenCalledWith('project', 'analytics');
    expect(mockFetchVolumes).toHaveBeenCalledWith('project', 'analytics');
  });
});
