import React from 'react';
import { jest } from '@jest/globals';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { deleteConnection, getConnectionAssets } from '~/app/api/dch';
import ConnectionDeleteModal from '~/app/components/ConnectionDeleteModal';
import { useDataRegistry } from '~/app/hooks/useDataRegistry';
import type { Connection, ConnectionAssetSummary } from '~/app/types';

jest.mock('~/app/api/dch', () => ({
  deleteConnection: jest.fn(),
  getConnectionAssets: jest.fn(),
}));
jest.mock('~/app/hooks/useDataRegistry');

const mockDeleteConnection = jest.mocked(deleteConnection);
const mockGetConnectionAssets = jest.mocked(getConnectionAssets);
const mockUseDataRegistry = jest.mocked(useDataRegistry);
const assetsRequest = jest.fn<ReturnType<typeof getConnectionAssets>>();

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

const confirmDelete = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByTestId('delete-modal-input'), connection.resource.name);
  expect((screen.getByTestId('delete-button') as HTMLButtonElement).disabled).toBe(false);
  await user.click(screen.getByTestId('delete-button'));
};

const linkedAssets = (): ConnectionAssetSummary[] => [
  {
    uuid: 'table-id',
    name: 'sales-table',
    display_name: 'Sales table',
    owner: 'data-team',
    asset_type: 'table',
    format: 'parquet',
    collection: 'sales',
  },
  {
    uuid: 'volume-id',
    name: 'documents',
    display_name: '',
    owner: 'data-team',
    asset_type: 'volume',
    format: 'documents',
    collection: 'archive',
  },
];

describe('ConnectionDeleteModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseDataRegistry.mockReturnValue(true);
    assetsRequest.mockReset();
    assetsRequest.mockResolvedValue({ assets: [] });
    mockGetConnectionAssets.mockReturnValue(assetsRequest);
  });

  it('should expand and collapse linked assets from the parent without fetching again', async () => {
    const user = userEvent.setup();
    renderModal({ connectionAssets: [linkedAssets(), true, undefined] });

    const toggle = screen.getByRole('button', { name: 'Show 2 linked data assets' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    await user.click(toggle);

    expect(
      screen
        .getByRole('button', { name: 'Hide 2 linked data assets' })
        .getAttribute('aria-expanded'),
    ).toBe('true');
    const list = within(screen.getByRole('list'));
    expect(list.getAllByRole('listitem')).toHaveLength(2);
    expect(list.getByText('Sales table (Data Registry)')).toBeTruthy();
    expect(list.getByText('documents (Data Registry)')).toBeTruthy();
    expect(list.queryByRole('link')).toBeNull();
    expect(mockGetConnectionAssets).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Hide 2 linked data assets' }));
    expect(
      screen
        .getByRole('button', { name: 'Show 2 linked data assets' })
        .getAttribute('aria-expanded'),
    ).toBe('false');
  });

  it('should render fetched assets with a singular count', async () => {
    assetsRequest.mockResolvedValue({ assets: linkedAssets().slice(0, 1) });
    const user = userEvent.setup();
    renderModal();

    await user.click(await screen.findByRole('button', { name: 'Show 1 linked data asset' }));

    expect(screen.getByText('Sales table (Data Registry)')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Hide 1 linked data asset' })).toBeTruthy();
  });

  it('should update the supplied lookup state without starting another request', () => {
    const props = { connection, namespace: 'test-project', onClose: jest.fn() };
    const { rerender } = render(
      <ConnectionDeleteModal {...props} connectionAssets={[[], false, undefined]} />,
    );

    expect(screen.getByText('Loading linked data assets')).toBeTruthy();
    expect(screen.queryByText('No registered assets use this connection.')).toBeNull();

    rerender(
      <ConnectionDeleteModal {...props} connectionAssets={[linkedAssets(), true, undefined]} />,
    );

    expect(screen.getByRole('button', { name: 'Show 2 linked data assets' })).toBeTruthy();
    expect(screen.queryByText('Loading linked data assets')).toBeNull();
    expect(mockGetConnectionAssets).not.toHaveBeenCalled();
  });

  it('should show the empty state only after a successful empty lookup', async () => {
    renderModal();

    expect(await screen.findByText('No registered assets use this connection.')).toBeTruthy();
    expect(screen.queryByTestId('connection-delete-linked-assets')).toBeNull();
    expect(screen.queryByText('Loading linked data assets')).toBeNull();
  });

  it('should keep failed lookups separate from an empty result and deletion errors', async () => {
    assetsRequest.mockRejectedValue(new Error('Registry unavailable'));
    renderModal();

    const warning = (await screen.findByRole('status')).textContent;
    expect(warning).toContain('Unable to check linked data assets.');
    expect(warning).toContain('This connection may still have linked data assets.');
    expect(warning).toContain('You can still delete this connection.');
    expect(screen.queryByText('No registered assets use this connection.')).toBeNull();
    expect(screen.queryByTestId('connection-delete-linked-assets')).toBeNull();
    expect(screen.queryByTestId('delete-model-error-message-alert')).toBeNull();
  });

  it('should show permission guidance and allow deletion when the lookup is forbidden', async () => {
    const user = userEvent.setup();
    const onSuccess = jest.fn();
    const deleteRequest = jest.fn(() => Promise.resolve());
    mockDeleteConnection.mockReturnValue(deleteRequest);
    assetsRequest.mockRejectedValue(Object.assign(new Error('Access forbidden'), { status: 403 }));
    renderModal({ onSuccess });

    expect((await screen.findByRole('status')).textContent).toContain(
      'You do not have permission to view linked Data Registry assets. Contact your administrator.',
    );
    expect(screen.queryByText('No registered assets use this connection.')).toBeNull();
    await confirmDelete(user);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(deleteRequest).toHaveBeenCalledWith({}, 'test-project', connection.metadata.id);
  });

  it('should preserve confirmation and allow deletion with linked assets', async () => {
    const user = userEvent.setup();
    const deleteRequest = jest.fn(() => Promise.resolve());
    mockDeleteConnection.mockReturnValue(deleteRequest);
    const onSuccess = jest.fn();
    renderModal({ connectionAssets: [linkedAssets(), true, undefined], onSuccess });

    expect((screen.getByTestId('delete-button') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/Additional active workloads/)).toBeTruthy();
    await confirmDelete(user);

    await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
    expect(deleteRequest).toHaveBeenCalledTimes(1);
  });

  it('should close the modal without waiting for the asset lookup', async () => {
    const user = userEvent.setup();
    assetsRequest.mockReturnValue(new Promise(() => undefined));
    const onClose = jest.fn();
    renderModal({ onClose });

    await user.click(screen.getByTestId('cancel-button'));

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockDeleteConnection).not.toHaveBeenCalled();
  });

  it('should fetch assets on mount when the parent does not supply lookup state', async () => {
    renderModal();

    expect(screen.getByTestId('delete-modal')).toBeTruthy();
    await waitFor(() => {
      expect(assetsRequest).toHaveBeenCalledWith(
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
        'test-project',
        connection.metadata.id,
      );
    });
  });

  it.each([
    [[], false, undefined],
    [[], true, undefined],
    [[], false, new Error('Registry unavailable')],
  ] as const)(
    'should reuse parent lookup state without fetching: %j',
    async (assets, loaded, error) => {
      renderModal({ connectionAssets: [[...assets], loaded, error] });

      await act(async () => {
        await Promise.resolve();
      });

      expect(screen.getByTestId('delete-modal')).toBeTruthy();
      expect(mockGetConnectionAssets).not.toHaveBeenCalled();
    },
  );

  it('should skip the lookup when Data Registry is disabled', async () => {
    mockUseDataRegistry.mockReturnValue(false);

    renderModal();
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('delete-modal')).toBeTruthy();
    expect(mockGetConnectionAssets).not.toHaveBeenCalled();
    expect(screen.queryByTestId('connection-delete-linked-assets')).toBeNull();
    expect(screen.queryByText('Loading linked data assets')).toBeNull();
    expect(screen.queryByText('No registered assets use this connection.')).toBeNull();
  });

  it.each(['pending', 'failed'])(
    'should allow deletion while the asset lookup is %s',
    async (state) => {
      const user = userEvent.setup();
      const onSuccess = jest.fn();
      const onError = jest.fn();
      const deleteRequest = jest.fn(() => Promise.resolve());
      mockDeleteConnection.mockReturnValue(deleteRequest);
      if (state === 'pending') {
        assetsRequest.mockReturnValue(new Promise(() => undefined));
      } else {
        assetsRequest.mockRejectedValue(new Error('Registry unavailable'));
      }

      renderModal({ onSuccess, onError });
      expect(screen.getByTestId('delete-modal')).toBeTruthy();
      await confirmDelete(user);

      await waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(1));
      expect(deleteRequest).toHaveBeenCalledWith({}, 'test-project', connection.metadata.id);
      expect(onError).not.toHaveBeenCalled();
      expect(screen.queryByText('Registry unavailable')).toBeNull();
    },
  );

  it('should cancel the asset lookup when the modal unmounts', () => {
    assetsRequest.mockReturnValue(new Promise(() => undefined));
    const { unmount } = renderModal();
    const signal = assetsRequest.mock.calls[0][0].signal;

    unmount();

    expect(signal?.aborted).toBe(true);
  });

  it('deletes the connection and reports success', async () => {
    const user = userEvent.setup();
    const deleteRequest = jest.fn(() => Promise.resolve());
    const onSuccess = jest.fn();
    const onClose = jest.fn();
    mockDeleteConnection.mockImplementation(() => deleteRequest);

    renderModal({ onSuccess, onClose });
    await confirmDelete(user);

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
    await confirmDelete(user);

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
    await confirmDelete(user);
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
    await confirmDelete(user);
    unmount();

    await act(async () => {
      rejectDelete(new Error('delete failed'));
      await pendingDelete.catch(() => undefined);
    });

    expect(onSuccess).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
