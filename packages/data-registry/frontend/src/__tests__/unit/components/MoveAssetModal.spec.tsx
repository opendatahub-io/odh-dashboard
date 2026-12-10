import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MoveAssetModal from '~/app/components/MoveAssetModal';
import { moveAsset } from '~/app/api/dataRegistry';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  moveAsset: jest.fn(),
}));

const mockMoveAsset = jest.mocked(moveAsset);

describe('MoveAssetModal', () => {
  const defaultProps = {
    isOpen: true,
    project: 'test-project',
    assetDisplayName: 'Customer orders',
    assetResourceName: 'customer-orders',
    sourceCollection: 'archive',
    collections: ['archive', 'default', 'orders-2026'],
    onClose: jest.fn(),
    onMoved: jest.fn(),
  };

  it('should explain the move in the description and show the current collection', () => {
    render(<MoveAssetModal {...defaultProps} />);

    expect(screen.getByRole('heading', { name: 'Move Customer orders' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Moving this asset removes it from archive and adds it to the destination collection. Its properties, connection, schema, and history are preserved.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('move-asset-current-collection')).toHaveValue('archive');
    expect(screen.queryByText('What move keeps')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-move-button')).toBeDisabled();
  });

  it('should use the resource name in the move API request', async () => {
    const user = userEvent.setup();
    mockMoveAsset.mockResolvedValue(mockAssetResponse({ name: 'customer-orders' }));
    render(<MoveAssetModal {...defaultProps} />);

    await user.selectOptions(screen.getByTestId('move-asset-destination'), 'default');
    await user.click(screen.getByTestId('confirm-move-button'));

    await waitFor(() => {
      expect(mockMoveAsset).toHaveBeenCalledWith(
        'test-project',
        'archive',
        'customer-orders',
        'default',
      );
    });
  });
});
