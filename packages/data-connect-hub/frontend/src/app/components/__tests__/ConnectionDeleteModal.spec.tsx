import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deleteConnection } from '~/app/api/dch';
import ConnectionDeleteModal from '~/app/components/ConnectionDeleteModal';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import type { Connection } from '~/app/types';

jest.mock('~/app/api/dch', () => ({
  deleteConnection: jest.fn(),
}));
jest.mock('~/app/hooks/useConnectionAssets');
jest.mock('@odh-dashboard/ui-core', () => ({
  DeleteModal: ({
    children,
    deleteName,
    error,
    onClose,
    onDelete,
    isSubmitDisabled,
  }: {
    children: React.ReactNode;
    deleteName: string;
    error?: Error;
    onClose: () => void;
    onDelete: () => void;
    isSubmitDisabled?: boolean;
  }) => (
    <div data-testid="delete-modal">
      <span>{deleteName}</span>
      {children}
      {error && <span>{error.message}</span>}
      <button
        type="button"
        data-testid="delete-confirm"
        onClick={onDelete}
        disabled={isSubmitDisabled}
      >
        Confirm delete
      </button>
      <button type="button" data-testid="delete-close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

const mockDeleteConnection = jest.mocked(deleteConnection);
const mockUseConnectionAssets = jest.mocked(useConnectionAssets);

const connection: Connection = {
  metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
  resource: {
    name: 'warehouse',
    data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
    format: 'tabular',
    credentials_ref: { secret: 'warehouse' },
  },
  status: { state: 'ready' },
};

const renderModal = (callbacks?: Partial<React.ComponentProps<typeof ConnectionDeleteModal>>) =>
  render(
    <ConnectionDeleteModal
      connection={connection}
      namespace="test-project"
      onClose={jest.fn()}
      {...callbacks}
    />,
  );

describe('ConnectionDeleteModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseConnectionAssets.mockReturnValue([
      [],
      true,
      undefined,
      jest.fn(() => Promise.resolve([])),
    ]);
  });

  it('deletes the connection and reports success', async () => {
    const user = userEvent.setup();
    const deleteRequest = jest.fn(() => Promise.resolve());
    const onSuccess = jest.fn();
    const onClose = jest.fn();
    mockDeleteConnection.mockImplementation(() => deleteRequest);

    renderModal({ onSuccess, onClose });
    await user.click(screen.getByTestId('delete-confirm'));

    await waitFor(() => {
      expect(deleteRequest).toHaveBeenCalledWith(
        {},
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(onSuccess).toHaveBeenCalledTimes(1);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('renders the error and reports failure', async () => {
    const user = userEvent.setup();
    const deleteRequest = jest.fn(() => Promise.reject(new Error('delete failed')));
    const onSuccess = jest.fn();
    const onError = jest.fn();
    const onClose = jest.fn();
    mockDeleteConnection.mockImplementation(() => deleteRequest);

    renderModal({ onSuccess, onError, onClose });
    await user.click(screen.getByTestId('delete-confirm'));

    await waitFor(() => {
      expect(screen.getByText('delete failed')).toBeTruthy();
      expect(onError).toHaveBeenCalledWith(new Error('delete failed'));
    });
    expect(onSuccess).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores a successful delete that resolves after unmount', async () => {
    const user = userEvent.setup();
    let resolveDelete: () => void = () => undefined;
    const pendingDelete = new Promise<void>((resolve) => {
      resolveDelete = resolve;
    });
    const deleteRequest = jest.fn(() => pendingDelete);
    const onSuccess = jest.fn();
    const onError = jest.fn();
    const onClose = jest.fn();
    mockDeleteConnection.mockImplementation(() => deleteRequest);

    const { unmount } = renderModal({ onSuccess, onError, onClose });
    await user.click(screen.getByTestId('delete-confirm'));
    unmount();

    await act(async () => {
      resolveDelete();
      await pendingDelete;
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('ignores a failed delete that rejects after unmount', async () => {
    const user = userEvent.setup();
    let rejectDelete: (reason?: unknown) => void = () => undefined;
    const pendingDelete = new Promise<void>((_resolve, reject) => {
      rejectDelete = reject;
    });
    const deleteRequest = jest.fn(() => pendingDelete);
    const onSuccess = jest.fn();
    const onError = jest.fn();
    const onClose = jest.fn();
    mockDeleteConnection.mockImplementation(() => deleteRequest);

    const { unmount } = renderModal({ onSuccess, onError, onClose });
    await user.click(screen.getByTestId('delete-confirm'));
    unmount();

    await act(async () => {
      rejectDelete(new Error('delete failed'));
      await pendingDelete.catch(() => undefined);
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
  it('lists linked data assets in an expandable section when assets exist', async () => {
    const user = userEvent.setup();
    mockUseConnectionAssets.mockReturnValue([
      [
        {
          uuid: '0b703375-87ac-4cba-8db9-74ceb474c16c',
          name: 'customers',
          display_name: 'Customers',
          asset_type: 'table',
          format: 'csv',
          collection: 'default',
        },
        {
          uuid: '1b703375-87ac-4cba-8db9-74ceb474c16d',
          name: 'source-documents',
          display_name: 'Source Documents',
          asset_type: 'volume',
          format: 'documents',
          collection: 'archive',
        },
      ],
      true,
      undefined,
      jest.fn(() => Promise.resolve([])),
    ]);

    renderModal();

    expect(screen.getByText('Show 2 linked data assets')).toBeTruthy();

    await user.click(screen.getByText('Show 2 linked data assets'));

    expect(screen.getByText('Hide 2 linked data assets')).toBeTruthy();
    expect(screen.getByText('Customers')).toBeTruthy();
    expect(screen.getByText('Source Documents')).toBeTruthy();
  });

  it('hides the linked assets section when the lookup fails', () => {
    mockUseConnectionAssets.mockReturnValue([
      [],
      false,
      new Error('registry unavailable'),
      jest.fn(() => Promise.resolve([])),
    ]);

    renderModal();

    expect(screen.queryByTestId('connected-assets-expandable')).toBeNull();
    expect(screen.queryByTestId('connected-assets-loading')).toBeNull();
    expect(screen.getByTestId('delete-confirm')).toHaveProperty('disabled', false);
  });

  it('shows an inline warning when connected assets cannot be loaded', () => {
    mockUseConnectionAssets.mockReturnValue([
      [],
      false,
      new Error('registry unavailable'),
      jest.fn(() => Promise.resolve([])),
    ]);

    renderModal();

    expect(screen.getByTestId('connected-assets-error').textContent).toContain(
      'Unable to load connected assets',
    );
    expect(screen.queryByTestId('connected-assets-loading')).toBeNull();
    expect(screen.queryByTestId('connected-assets-expandable')).toBeNull();
    expect(screen.getByTestId('delete-confirm')).toHaveProperty('disabled', false);
  });

  it('disables deletion while connected assets are loading', () => {
    mockUseConnectionAssets.mockReturnValue([
      [],
      false,
      undefined,
      jest.fn(() => Promise.resolve([])),
    ]);

    renderModal();

    expect(screen.getByTestId('connected-assets-loading').textContent).toContain(
      'Checking for connected assets',
    );
    expect(screen.getByTestId('delete-confirm')).toHaveProperty('disabled', true);
  });

  it('uses singular wording for one linked asset', async () => {
    const user = userEvent.setup();
    mockUseConnectionAssets.mockReturnValue([
      [
        {
          uuid: '0b703375-87ac-4cba-8db9-74ceb474c16c',
          name: 'customers',
          display_name: 'Customers',
          asset_type: 'table',
          format: 'csv',
          collection: 'default',
        },
      ],
      true,
      undefined,
      jest.fn(() => Promise.resolve([])),
    ]);

    renderModal();
    await user.click(screen.getByText('Show 1 linked data asset'));

    expect(screen.getByText('Hide 1 linked data asset')).toBeTruthy();
  });
});
