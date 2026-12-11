import {
  remainingConfirmedAssets,
  unexpectedCollectionAssets,
  type CollectionAssetRef,
} from '~/app/utilities/collectionUtils';

const table = (resourceName: string): CollectionAssetRef => ({ resourceName, assetType: 'table' });
const volume = (resourceName: string): CollectionAssetRef => ({
  resourceName,
  assetType: 'volume',
});

describe('collection asset confirmation helpers', () => {
  it('treats same-named table and volume as different assets', () => {
    const confirmed = [table('reports')];
    const current = [table('reports'), volume('reports')];

    expect(unexpectedCollectionAssets(confirmed, current)).toEqual([volume('reports')]);
    expect(remainingConfirmedAssets(confirmed, current)).toEqual([table('reports')]);
  });

  it('retries only assets that are still present', () => {
    const confirmed = [table('a'), volume('b')];
    const current = [volume('b')];

    expect(unexpectedCollectionAssets(confirmed, current)).toEqual([]);
    expect(remainingConfirmedAssets(confirmed, current)).toEqual([volume('b')]);
  });
});
