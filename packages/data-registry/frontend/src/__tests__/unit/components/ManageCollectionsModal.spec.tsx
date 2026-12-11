import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import ManageCollectionsModal from '~/app/components/ManageCollectionsModal';
import * as dataRegistryApi from '~/app/api/dataRegistry';
import { useAssets } from '~/app/hooks/useAssets';
import { useCollections } from '~/app/hooks/useCollections';
import { DataRegistryApiError } from '~/app/api/dataRegistry';
import { grantedRegistryAccess, registryPermissionDeniedMessage } from '~/app/utilities/access';

jest.mock('~/app/hooks/useAssets', () => ({
  useAssets: jest.fn(),
}));
jest.mock('~/app/hooks/useCollections', () => ({
  useCollections: jest.fn(),
}));
jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  createCollection: jest.fn(),
  renameCollection: jest.fn(),
  updateCollectionProperties: jest.fn(),
}));
jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useSettings: jest.fn(),
}));

const mockUseAssets = jest.mocked(useAssets);
const mockUseCollections = jest.mocked(useCollections);
const mockCreateCollection = jest.mocked(dataRegistryApi.createCollection);
const mockRenameCollection = jest.mocked(dataRegistryApi.renameCollection);
const mockUpdateCollectionProperties = jest.mocked(dataRegistryApi.updateCollectionProperties);
const mockUseSettings = jest.mocked(require('mod-arch-core').useSettings);

describe('ManageCollectionsModal', () => {
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    project: 'test-project',
    access: grantedRegistryAccess(),
    onRefresh: jest.fn(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseAssets.mockReturnValue([[], true, undefined, jest.fn(), ['default']]);
    mockUseCollections.mockReturnValue([
      [
        {
          name: 'default',
          description: '',
          assetNames: [],
          assets: [],
          tableCount: 0,
          volumeCount: 0,
        },
        {
          name: 'with-assets',
          description: '',
          assetNames: ['asset-1'],
          assets: [{ resourceName: 'asset-1', assetType: 'table' }],
          tableCount: 1,
          volumeCount: 0,
        },
      ],
      true,
      undefined,
      jest.fn(),
    ]);
    mockUseSettings.mockReturnValue({
      userSettings: { userId: 'test-user' },
      configSettings: null,
      loaded: true,
      loadError: undefined,
    });
  });

  it('loads project assets only while open so reopening starts with fresh data', () => {
    const { rerender } = render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} isOpen={false} />
      </MemoryRouter>,
    );

    expect(mockUseAssets).toHaveBeenLastCalledWith('');
    expect(mockUseCollections).toHaveBeenLastCalledWith('', [], ['default']);

    rerender(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} isOpen />
      </MemoryRouter>,
    );

    expect(mockUseAssets).toHaveBeenLastCalledWith('test-project');
    expect(mockUseCollections).toHaveBeenLastCalledWith('test-project', [], ['default']);
  });

  it('shows an inline collection row instead of opening a create modal', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();

    await user.click(screen.getByTestId('create-collection-button'));

    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.getByTestId('create-collection-row')).toBeInTheDocument();
    expect(screen.getByTestId('new-collection-name-input')).toBeInTheDocument();
    expect(screen.getByTestId('new-collection-description-input')).toBeInTheDocument();

    await user.click(screen.getByTestId('cancel-create-collection'));

    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('create-collection-row')).not.toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
  });

  it('cancels inline creation with Escape without closing the management dialog', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.keyboard('{Escape}');

    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('create-collection-row')).not.toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('create-collection-button'));
    await user.click(screen.getByTestId('new-collection-description-input'));
    await user.keyboard('{Escape}');

    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('create-collection-row')).not.toBeInTheDocument();
  });

  it('creates a collection from the inline row', async () => {
    const user = userEvent.setup();
    mockCreateCollection.mockResolvedValue({
      namespace: ['new-collection'],
      properties: {},
    });
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.type(screen.getByTestId('new-collection-name-input'), 'new-collection');
    await user.type(screen.getByTestId('new-collection-description-input'), 'A new collection');
    await user.click(screen.getByTestId('confirm-create-collection'));

    await waitFor(() => {
      expect(mockCreateCollection).toHaveBeenCalledWith('test-project', {
        namespace: ['new-collection'],
        properties: {
          description: 'A new collection',
          owner: 'test-user',
          created_at: expect.any(String), // eslint-disable-line camelcase
          created_by: 'test-user', // eslint-disable-line camelcase
        },
      });
    });
    expect(screen.queryByTestId('create-collection-row')).not.toBeInTheDocument();
    expect(defaultProps.onRefresh).toHaveBeenCalled();
  });

  it('shows validation feedback for an invalid inline collection name', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.type(screen.getByTestId('new-collection-name-input'), 'Invalid Name');

    expect(
      screen.getByText('Name must contain only lowercase letters, numbers, and hyphens.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('confirm-create-collection')).toBeDisabled();
  });

  it('shows a warning when the creator identity is unavailable', async () => {
    mockUseSettings.mockReturnValue({
      userSettings: { userId: '' },
      configSettings: null,
      loaded: true,
      loadError: undefined,
    });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));

    expect(screen.getByTestId('collection-identity-unavailable')).toHaveTextContent(
      'Refresh the page and try again before creating a collection.',
    );
    expect(screen.getByTestId('confirm-create-collection')).toBeDisabled();
  });

  it('keeps collection creation conflicts separate from refresh handling', async () => {
    const user = userEvent.setup();
    const onRefresh = jest.fn();
    mockCreateCollection.mockRejectedValue(new Error('API error 409: Collection already exists'));
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} onRefresh={onRefresh} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.type(screen.getByTestId('new-collection-name-input'), 'existing-collection');
    await user.click(screen.getByTestId('confirm-create-collection'));

    await waitFor(() => {
      expect(screen.getByTestId('manage-collections-action-error')).toHaveTextContent(
        'Collection "existing-collection" already exists.',
      );
    });
    expect(onRefresh).not.toHaveBeenCalled();
  });

  it('keeps creation errors separate from refresh errors', async () => {
    const user = userEvent.setup();
    const refreshError = new Error('List refresh failed');
    const collectionsRefresh = jest.fn().mockRejectedValue(refreshError);
    mockUseAssets.mockReturnValue([[], true, undefined, jest.fn(), ['default']]);
    mockUseCollections.mockReturnValue([
      [
        {
          name: 'default',
          description: '',
          assetNames: [],
          assets: [],
          tableCount: 0,
          volumeCount: 0,
        },
      ],
      true,
      undefined,
      collectionsRefresh,
    ]);
    mockCreateCollection.mockResolvedValue({
      namespace: ['new-collection'],
      properties: {},
    });

    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.type(screen.getByTestId('new-collection-name-input'), 'new-collection');
    await user.click(screen.getByTestId('confirm-create-collection'));

    await waitFor(() => {
      expect(screen.getByTestId('manage-collections-action-error')).toHaveTextContent(
        'Collection created, but the collection list could not be refreshed: List refresh failed',
      );
    });
    expect(mockCreateCollection).toHaveBeenCalled();
  });

  it('disables deletion for the default collection', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    const deleteButton = screen.getByTestId('collection-delete-default');
    expect(deleteButton).toBeDisabled();
    await user.hover(deleteButton);

    expect(await screen.findByText("You can't delete the default collection.")).toBeInTheDocument();
    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.queryByTestId('delete-collection-modal')).not.toBeInTheDocument();
  });

  it('keeps edit and delete actions in the same row and explains default limits on hover', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('collection-delete-with-assets')).toBeEnabled();
    expect(screen.getByTestId('collection-rename-with-assets')).toBeEnabled();
    expect(screen.getByTestId('collection-rename-default')).toBeDisabled();
    expect(screen.queryByText(/Storage files remain intact/)).not.toBeInTheDocument();
    expect(screen.getByTestId('collection-rename-with-assets').closest('td')).toBe(
      screen.getByTestId('collection-delete-with-assets').closest('td'),
    );
    expect(screen.getByTestId('collection-filter')).toHaveClass(
      'odh-data-registry-manage-collections__search',
    );

    await user.hover(screen.getByTestId('collection-rename-default'));
    expect(await screen.findByText("You can't rename the default collection.")).toBeInTheDocument();

    await user.hover(screen.getByTestId('collection-rename-with-assets'));
    expect(await screen.findByText('Edit')).toBeInTheDocument();

    await user.hover(screen.getByTestId('collection-delete-with-assets'));
    expect(
      await screen.findByText(
        'Delete collection and its registry records. Storage files remain intact.',
      ),
    ).toBeInTheDocument();
  });

  it('edits a collection name and description inline instead of opening a rename modal', async () => {
    const user = userEvent.setup();
    mockRenameCollection.mockResolvedValue({
      namespace: ['orders-2026'],
      properties: { description: 'Customer order records' },
    });
    mockUpdateCollectionProperties.mockResolvedValue({
      updated: ['description'],
      removed: [],
      missing: [],
    });

    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('collection-rename-with-assets'));

    expect(screen.queryByTestId('rename-collection-modal')).not.toBeInTheDocument();
    expect(screen.getByTestId('manage-collections-modal')).toBeInTheDocument();
    expect(screen.getByTestId('edit-collection-name-with-assets')).toBeInTheDocument();
    expect(screen.getByTestId('edit-collection-description-with-assets')).toBeInTheDocument();
    expect(
      screen.getByText(
        'Renaming this collection updates its name everywhere in the UI and changes its address. Assets, labels, connections, and permissions remain intact.',
      ),
    ).toBeInTheDocument();

    await user.clear(screen.getByTestId('edit-collection-name-with-assets'));
    await user.type(screen.getByTestId('edit-collection-name-with-assets'), 'orders-2026');
    await user.clear(screen.getByTestId('edit-collection-description-with-assets'));
    await user.type(
      screen.getByTestId('edit-collection-description-with-assets'),
      'Customer order records',
    );
    await user.click(screen.getByTestId('confirm-edit-collection-with-assets'));

    await waitFor(() => {
      expect(mockRenameCollection).toHaveBeenCalledWith(
        'test-project',
        'with-assets',
        'orders-2026',
      );
      expect(mockUpdateCollectionProperties).toHaveBeenCalledWith('test-project', 'orders-2026', {
        updates: { description: 'Customer order records' },
      });
    });
    expect(screen.queryByTestId('edit-collection-name-with-assets')).not.toBeInTheDocument();
  });

  it('keeps the renamed identity after a description save fails', async () => {
    const user = userEvent.setup();
    const onCollectionRenamed = jest.fn();
    mockRenameCollection.mockResolvedValue({
      namespace: ['orders-2026'],
      properties: {},
    });
    mockUpdateCollectionProperties
      .mockRejectedValueOnce(new Error('description save failed'))
      .mockResolvedValueOnce({
        updated: ['description'],
        removed: [],
        missing: [],
      });

    render(
      <MemoryRouter>
        <ManageCollectionsModal {...defaultProps} onCollectionRenamed={onCollectionRenamed} />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('collection-rename-with-assets'));
    await user.clear(screen.getByTestId('edit-collection-name-with-assets'));
    await user.type(screen.getByTestId('edit-collection-name-with-assets'), 'orders-2026');
    await user.clear(screen.getByTestId('edit-collection-description-with-assets'));
    await user.type(
      screen.getByTestId('edit-collection-description-with-assets'),
      'Customer order records',
    );
    await user.click(screen.getByTestId('confirm-edit-collection-with-assets'));

    expect(
      await screen.findByText(
        'Collection renamed to orders-2026, but its description was not saved.',
      ),
    ).toBeInTheDocument();
    expect(onCollectionRenamed).toHaveBeenCalledTimes(1);
    expect(onCollectionRenamed).toHaveBeenCalledWith('with-assets', 'orders-2026');
    expect(screen.getByTestId('edit-collection-name-with-assets')).toHaveValue('orders-2026');
    expect(mockUpdateCollectionProperties).toHaveBeenCalledWith('test-project', 'orders-2026', {
      updates: { description: 'Customer order records' },
    });

    await user.click(screen.getByTestId('confirm-edit-collection-with-assets'));

    await waitFor(() => {
      expect(mockUpdateCollectionProperties).toHaveBeenCalledTimes(2);
    });
    expect(mockRenameCollection).toHaveBeenCalledTimes(1);
    expect(onCollectionRenamed).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('edit-collection-name-with-assets')).not.toBeInTheDocument();
  });

  it('explains a forbidden collection create and keeps the draft', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    mockCreateCollection.mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
    render(
      <MemoryRouter>
        <ManageCollectionsModal
          {...defaultProps}
          access={{ ...grantedRegistryAccess(), refresh }}
        />
      </MemoryRouter>,
    );

    await user.click(screen.getByTestId('create-collection-button'));
    await user.type(screen.getByTestId('new-collection-name-input'), 'finance');
    await user.click(screen.getByTestId('confirm-create-collection'));

    expect(
      await screen.findByText(registryPermissionDeniedMessage('create', 'a collection')),
    ).toBeInTheDocument();
    expect(screen.getByTestId('new-collection-name-input')).toHaveValue('finance');
    expect(defaultProps.onRefresh).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
  });
});
