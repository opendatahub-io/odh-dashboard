import React from 'react';
import { render, screen } from '@testing-library/react';
import MoveAssetModal from '~/app/components/MoveAssetModal';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  moveAsset: jest.fn(),
}));

describe('MoveAssetModal', () => {
  const defaultProps = {
    isOpen: true,
    project: 'test-project',
    assetName: 'customer-orders',
    sourceCollection: 'archive',
    collections: ['archive', 'default', 'orders-2026'],
    onClose: jest.fn(),
    onMoved: jest.fn(),
  };

  it('should explain the move in the description and show the current collection', () => {
    render(<MoveAssetModal {...defaultProps} />);

    expect(screen.getByRole('heading', { name: 'Move customer-orders' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Moving this asset removes it from archive and adds it to the destination collection. Its properties, connection, schema, and history are preserved.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId('move-asset-current-collection')).toHaveValue('archive');
    expect(screen.queryByText('What move keeps')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-move-button')).toBeDisabled();
  });
});
