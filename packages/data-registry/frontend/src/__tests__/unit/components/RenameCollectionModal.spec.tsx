import React from 'react';
import { render, screen } from '@testing-library/react';
import RenameCollectionModal from '~/app/components/RenameCollectionModal';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  renameCollection: jest.fn(),
}));

describe('RenameCollectionModal', () => {
  const defaultProps = {
    isOpen: true,
    project: 'test-project',
    collectionName: 'orders-2026',
    onClose: jest.fn(),
    onRenamed: jest.fn(),
  };

  it('should explain the rename in the description instead of an info alert', () => {
    render(<RenameCollectionModal {...defaultProps} />);

    expect(screen.getByRole('heading', { name: 'Rename orders-2026' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Renaming this collection updates its name everywhere in the UI and changes its address. Assets, labels, connections, and permissions remain intact.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Current collection name')).toHaveValue('orders-2026');
    expect(screen.getByTestId('rename-collection-name-input')).toHaveValue('');
    expect(screen.queryByText('What rename changes')).not.toBeInTheDocument();
    expect(screen.getByTestId('confirm-rename-button')).toBeDisabled();
  });
});
