import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DeleteCollectionModal from '~/app/components/DeleteCollectionModal';
import { DataRegistryApiError, deleteCollection } from '~/app/api/dataRegistry';
import { grantedRegistryAccess, registryPermissionDeniedMessage } from '~/app/utilities/access';
import type { CollectionInfo } from '~/app/hooks/useCollections';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  deleteCollection: jest.fn(),
}));

const mockDeleteCollection = jest.mocked(deleteCollection);

describe('DeleteCollectionModal', () => {
  const emptyCollection: CollectionInfo = {
    name: 'empty-collection',
    description: 'Empty',
    assetNames: [],
    tableCount: 0,
    volumeCount: 0,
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
  });

  it('allows deleting an empty collection without confirmation text', async () => {
    const user = userEvent.setup();
    mockDeleteCollection.mockResolvedValue(undefined);
    render(<DeleteCollectionModal {...defaultProps} />);

    expect(screen.getByRole('heading', { name: /Delete collection\?/ })).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent ===
            'The empty-collection collection will be deleted. It contains no data assets.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-delete-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-delete-button')).toBeEnabled();

    await user.click(screen.getByTestId('confirm-delete-button'));

    await waitFor(() => {
      expect(mockDeleteCollection).toHaveBeenCalledWith('test-project', 'empty-collection');
      expect(defaultProps.onDeleted).toHaveBeenCalled();
      expect(defaultProps.onClose).toHaveBeenCalled();
    });
  });

  it('blocks deleting a collection that contains assets', () => {
    render(
      <DeleteCollectionModal
        {...defaultProps}
        collection={{
          ...emptyCollection,
          assetNames: ['asset-1'],
          tableCount: 1,
        }}
      />,
    );

    expect(screen.getByText('Collection is not empty')).toBeInTheDocument();
    expect(screen.getByText('asset-1')).toBeInTheDocument();
    expect(screen.queryByTestId('confirm-delete-input')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-delete-button')).toBeDisabled();
  });

  it('keeps the non-empty conflict message for a 409', async () => {
    const user = userEvent.setup();
    mockDeleteCollection.mockRejectedValue(
      new DataRegistryApiError('Collection is not empty', 409),
    );
    render(<DeleteCollectionModal {...defaultProps} />);

    await user.click(screen.getByTestId('confirm-delete-button'));

    expect(
      await screen.findByText('Collection is not empty. Remove all assets before deleting.'),
    ).toBeInTheDocument();
    expect(defaultProps.onDeleted).not.toHaveBeenCalled();
  });

  it('explains a rejected delete and keeps the dialog open', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    mockDeleteCollection.mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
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
});
