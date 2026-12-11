import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DeleteCollectionModal from '~/app/components/DeleteCollectionModal';
import { DataRegistryApiError } from '~/app/api/dataRegistry';
import {
  grantedRegistryAccess,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
  UNABLE_TO_CHECK_PERMISSIONS_MESSAGE,
} from '~/app/utilities/access';
import {
  deleteCollectionWithAssets,
  listCollectionAssetRefs,
} from '~/app/utilities/deleteCollectionWithAssets';
import type { CollectionInfo } from '~/app/hooks/useCollections';
import type { CollectionAssetRef } from '~/app/utilities/collectionUtils';

jest.mock('~/app/utilities/deleteCollectionWithAssets', () => ({
  deleteCollectionWithAssets: jest.fn(),
  listCollectionAssetRefs: jest.fn(),
}));

const mockDeleteCollectionWithAssets = jest.mocked(deleteCollectionWithAssets);
const mockListCollectionAssetRefs = jest.mocked(listCollectionAssetRefs);

describe('DeleteCollectionModal', () => {
  const emptyCollection: CollectionInfo = {
    name: 'empty-collection',
    description: 'Empty',
    assetNames: [],
    assets: [],
    tableCount: 0,
    volumeCount: 0,
  };
  const populatedAssets: CollectionAssetRef[] = [{ resourceName: 'asset-1', assetType: 'table' }];
  const populatedCollection: CollectionInfo = {
    ...emptyCollection,
    name: 'analytics',
    assetNames: ['asset-1'],
    assets: populatedAssets,
    tableCount: 1,
  };
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    project: 'test-project',
    collection: emptyCollection,
    access: grantedRegistryAccess(),
    onDeleted: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockListCollectionAssetRefs.mockReset();
    mockDeleteCollectionWithAssets.mockReset();
    mockListCollectionAssetRefs.mockResolvedValue([]);
    mockDeleteCollectionWithAssets.mockResolvedValue(undefined);
  });

  it('allows deleting an empty collection without confirmation text', async () => {
    const user = userEvent.setup();
    render(<DeleteCollectionModal {...defaultProps} />);

    expect(screen.getByRole('heading', { name: /Delete empty-collection\?/ })).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-delete-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-delete-button')).toBeEnabled();

    await user.click(screen.getByTestId('confirm-delete-button'));

    await waitFor(() => {
      expect(mockListCollectionAssetRefs).toHaveBeenCalledWith('test-project', 'empty-collection');
      expect(mockDeleteCollectionWithAssets).toHaveBeenCalledWith(
        'test-project',
        'empty-collection',
        [],
      );
      expect(defaultProps.onDeleted).toHaveBeenCalled();
      expect(defaultProps.onClose).toHaveBeenCalled();
    });
  });

  it('keeps the delete dialog open until the collection list refresh completes', async () => {
    const user = userEvent.setup();
    let finishRefresh: (() => void) | undefined;
    const onDeleted = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          finishRefresh = resolve;
        }),
    );
    const onClose = jest.fn();
    render(<DeleteCollectionModal {...defaultProps} onDeleted={onDeleted} onClose={onClose} />);

    await user.click(screen.getByTestId('confirm-delete-button'));

    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('delete-collection-modal')).toBeInTheDocument();

    finishRefresh?.();
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('closes after deletion when the collection list refresh fails', async () => {
    const user = userEvent.setup();
    const onDeleted = jest.fn().mockRejectedValue(new Error('Refresh failed'));
    const onClose = jest.fn();
    render(<DeleteCollectionModal {...defaultProps} onDeleted={onDeleted} onClose={onClose} />);

    await user.click(screen.getByTestId('confirm-delete-button'));

    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(mockDeleteCollectionWithAssets).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Refresh failed')).not.toBeInTheDocument();
  });

  it('requires typing DELETE before removing a collection that still has registry records', async () => {
    const user = userEvent.setup();
    mockListCollectionAssetRefs.mockResolvedValue(populatedAssets);
    render(<DeleteCollectionModal {...defaultProps} collection={populatedCollection} />);

    expect(
      screen.getByRole('heading', { name: /Delete analytics and its assets\?/ }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('confirm-delete-button')).toBeDisabled();

    await user.type(screen.getByTestId('confirm-delete-input'), 'DELETE');
    expect(screen.getByTestId('confirm-delete-button')).toBeEnabled();

    await user.click(screen.getByTestId('confirm-delete-button'));

    await waitFor(() => {
      expect(mockDeleteCollectionWithAssets).toHaveBeenCalledWith(
        'test-project',
        'analytics',
        populatedAssets,
      );
    });
  });

  it('retries only remaining confirmed assets after a partial failure', async () => {
    const user = userEvent.setup();
    const assets: CollectionAssetRef[] = [
      { resourceName: 'asset-a', assetType: 'table' },
      { resourceName: 'asset-b', assetType: 'volume' },
    ];
    mockListCollectionAssetRefs
      .mockResolvedValueOnce(assets)
      .mockResolvedValueOnce(assets)
      .mockResolvedValueOnce([assets[1]]);
    mockDeleteCollectionWithAssets
      .mockRejectedValueOnce(new Error('Stopped at "asset-b"'))
      .mockResolvedValueOnce(undefined);

    render(
      <DeleteCollectionModal
        {...defaultProps}
        collection={{
          ...populatedCollection,
          assetNames: ['asset-a', 'asset-b'],
          assets,
          tableCount: 1,
          volumeCount: 1,
        }}
      />,
    );

    await user.type(screen.getByTestId('confirm-delete-input'), 'DELETE');
    await user.click(screen.getByTestId('confirm-delete-button'));
    expect(await screen.findByText('Stopped at "asset-b"')).toBeInTheDocument();
    expect(mockDeleteCollectionWithAssets).toHaveBeenCalledWith(
      'test-project',
      'analytics',
      assets,
    );

    await user.click(screen.getByTestId('confirm-delete-button'));
    await waitFor(() => {
      expect(mockDeleteCollectionWithAssets).toHaveBeenLastCalledWith('test-project', 'analytics', [
        { resourceName: 'asset-b', assetType: 'volume' },
      ]);
    });
  });

  it('skips asset deletes and only deletes the collection when none of the confirmed assets remain', async () => {
    const user = userEvent.setup();
    mockListCollectionAssetRefs
      .mockResolvedValueOnce(populatedAssets)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([]);
    mockDeleteCollectionWithAssets
      .mockRejectedValueOnce(new Error('collection could not be removed'))
      .mockResolvedValueOnce(undefined);

    render(<DeleteCollectionModal {...defaultProps} collection={populatedCollection} />);

    await user.type(screen.getByTestId('confirm-delete-input'), 'DELETE');
    await user.click(screen.getByTestId('confirm-delete-button'));
    expect(await screen.findByText(/collection could not be removed/)).toBeInTheDocument();

    await user.click(screen.getByTestId('confirm-delete-button'));
    await waitFor(() => {
      expect(mockDeleteCollectionWithAssets).toHaveBeenLastCalledWith(
        'test-project',
        'analytics',
        [],
      );
    });
  });

  it('does not delete when a new asset appears after confirmation', async () => {
    const user = userEvent.setup();
    mockListCollectionAssetRefs.mockResolvedValue([
      { resourceName: 'asset-1', assetType: 'table' },
      { resourceName: 'asset-2', assetType: 'table' },
    ]);

    render(<DeleteCollectionModal {...defaultProps} collection={populatedCollection} />);

    await user.type(screen.getByTestId('confirm-delete-input'), 'DELETE');
    await user.click(screen.getByTestId('confirm-delete-button'));

    expect(
      await screen.findByText(/Collection contents changed after this confirmation/),
    ).toBeInTheDocument();
    expect(mockDeleteCollectionWithAssets).not.toHaveBeenCalled();
  });

  it('shows a collection delete failure and keeps the dialog open', async () => {
    const user = userEvent.setup();
    mockDeleteCollectionWithAssets.mockRejectedValue(
      new DataRegistryApiError('Collection is not empty', 409),
    );
    render(<DeleteCollectionModal {...defaultProps} />);

    await user.click(screen.getByTestId('confirm-delete-button'));

    expect(await screen.findByText('Collection is not empty')).toBeInTheDocument();
    expect(defaultProps.onDeleted).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it('explains a rejected delete and keeps the dialog open', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    mockDeleteCollectionWithAssets.mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
    render(
      <DeleteCollectionModal {...defaultProps} access={{ ...grantedRegistryAccess(), refresh }} />,
    );

    await user.click(screen.getByTestId('confirm-delete-button'));

    expect(
      await screen.findByText(registryPermissionDeniedMessage('delete', 'this collection')),
    ).toBeInTheDocument();
    expect(defaultProps.onDeleted).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });

  it('shows why delete is unavailable and does not delete', () => {
    render(
      <DeleteCollectionModal
        {...defaultProps}
        access={{ create: true, patch: true, delete: false, loaded: true, refresh: jest.fn() }}
      />,
    );

    expect(screen.getByTestId('registry-submit-notice')).toHaveTextContent(
      registryPermissionTooltip('delete', 'this collection'),
    );
    const deleteButton = screen.getByTestId('confirm-delete-button');
    expect(deleteButton).toBeDisabled();
    fireEvent.click(deleteButton);
    expect(mockDeleteCollectionWithAssets).not.toHaveBeenCalled();
  });

  it('offers retry when the permission lookup fails', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    render(
      <DeleteCollectionModal
        {...defaultProps}
        access={{
          create: false,
          patch: false,
          delete: false,
          loaded: false,
          error: new Error('lookup failed'),
          refresh,
        }}
      />,
    );

    expect(screen.getByTestId('registry-access-error')).toHaveTextContent(
      UNABLE_TO_CHECK_PERMISSIONS_MESSAGE,
    );
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(refresh).toHaveBeenCalled();
    expect(mockDeleteCollectionWithAssets).not.toHaveBeenCalled();
  });
});
