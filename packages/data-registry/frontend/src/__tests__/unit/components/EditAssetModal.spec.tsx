/* eslint-disable camelcase */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import EditAssetModal from '~/app/components/EditAssetModal';
import * as dataRegistryApi from '~/app/api/dataRegistry';
import * as connectionsHook from '~/app/hooks/useConnections';
import * as labelsHook from '~/app/hooks/useLabels';
import { mockDchConnection, mockRhaiConnection } from '~/__mocks__/mockConnection';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { mockVolumeInfo } from '~/__mocks__/mockVolumeInfo';
import { ConnectionRef } from '~/app/types';
import {
  grantedRegistryAccess,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
} from '~/app/utilities/access';

let mockDchWizardOnCreated:
  | ((
      connection: {
        metadata: { id: string };
        resource: { name: string; data_connection_type_id: string };
      },
      namespace: string,
    ) => void)
  | undefined;

jest.mock('@odh-dashboard/data-connect-hub/EmbeddableConnectionWizard', () => ({
  __esModule: true,
  default: ({
    isOpen,
    namespace,
    onCreated,
    onClose,
    onAvailabilityChange,
  }: {
    isOpen: boolean;
    namespace: string;
    onCreated?: (
      connection: {
        metadata: { id: string };
        resource: { name: string; data_connection_type_id: string };
      },
      namespace: string,
    ) => void;
    onClose?: () => void;
    onAvailabilityChange?: (availability: { status: 'unavailable'; reason: 'remote' }) => void;
  }) => {
    if (!isOpen) {
      return null;
    }
    mockDchWizardOnCreated = onCreated;
    return (
      <div data-testid="dch-connection-wizard">
        <span data-testid="dch-connection-wizard-namespace">{namespace}</span>
        <button
          type="button"
          data-testid="dch-connection-wizard-create"
          onClick={() => {
            onCreated?.(
              {
                metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
                resource: { name: 'New DCH connection', data_connection_type_id: 's3' },
              },
              namespace,
            );
            onClose?.();
          }}
        >
          Complete connection creation
        </button>
        <button
          type="button"
          data-testid="dch-connection-wizard-unavailable-trigger"
          onClick={() => onAvailabilityChange?.({ status: 'unavailable', reason: 'remote' })}
        >
          Mark wizard unavailable
        </button>
      </div>
    );
  },
}));

jest.mock('~/app/api/dataRegistry');
jest.mock('~/app/hooks/useConnections');
jest.mock('~/app/hooks/useLabels');

const mockUseConnections = jest.mocked(connectionsHook.useConnections);
const mockUseLabels = jest.mocked(labelsHook.useLabels);
const mockUpdateGenericTable = jest.mocked(dataRegistryApi.updateGenericTable);
const mockUpdateVolume = jest.mocked(dataRegistryApi.updateVolume);
const refreshConnections = jest.fn();
const dchConnection = mockDchConnection();
const rhaiConnection = mockRhaiConnection({ secret_name: 'minio-connection' });

const asset = mockAssetResponse({
  name: 'claims-data',
  labels: ['production'],
  connection_ref: { type: 'secret', secret_name: 'minio-connection' },
});

describe('EditAssetModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDchWizardOnCreated = undefined;
    refreshConnections.mockResolvedValue([]);
    mockUseConnections.mockReturnValue([[], true, undefined, refreshConnections, []]);
    mockUseLabels.mockReturnValue([['gold', 'team a', 'production'], true, undefined, jest.fn()]);
    const actualApi = jest.requireActual<typeof dataRegistryApi>('~/app/api/dataRegistry');
    jest.mocked(dataRegistryApi.is403Error).mockImplementation(actualApi.is403Error);
    jest.mocked(dataRegistryApi.isConflictError).mockImplementation(actualApi.isConflictError);
  });

  it('should hide while opening project label management and restore on return', async () => {
    const user = userEvent.setup();
    let returnToEdit: (() => void) | undefined;
    const onManageLabels = jest.fn((onReturnToEdit?: () => void) => {
      returnToEdit = onReturnToEdit;
    });

    const TestHarness: React.FC = () => {
      const [isOpen, setIsOpen] = React.useState(true);

      return (
        <EditAssetModal
          isOpen={isOpen}
          asset={asset}
          assetKind="table"
          access={grantedRegistryAccess()}
          project="test-project"
          collection="analytics"
          name="claims-data"
          onClose={jest.fn()}
          onSaved={jest.fn()}
          onManageLabels={() => {
            setIsOpen(false);
            onManageLabels(() => setIsOpen(true));
          }}
        />
      );
    };

    render(<TestHarness />);

    expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Manage labels' }));

    expect(onManageLabels).toHaveBeenCalledWith(expect.any(Function));
    await waitFor(() => expect(screen.queryByTestId('edit-asset-modal')).not.toBeInTheDocument());

    act(() => returnToEdit?.());
    await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());
  });

  it('should preserve unsaved values when label management refreshes the same asset', async () => {
    const user = userEvent.setup();
    let returnToEdit: (() => void) | undefined;
    const onManageLabels = jest.fn((onReturnToEdit?: () => void) => {
      returnToEdit = onReturnToEdit;
    });

    const TestHarness: React.FC = () => {
      const [isOpen, setIsOpen] = React.useState(true);
      const [currentAsset, setCurrentAsset] = React.useState(asset);

      return (
        <EditAssetModal
          isOpen={isOpen}
          asset={currentAsset}
          assetKind="table"
          access={grantedRegistryAccess()}
          project="test-project"
          collection="analytics"
          name="claims-data"
          onClose={jest.fn()}
          onSaved={jest.fn()}
          onManageLabels={() => {
            setIsOpen(false);
            setCurrentAsset({ ...asset, description: 'server-refreshed-description' });
            onManageLabels(() => setIsOpen(true));
          }}
        />
      );
    };

    render(<TestHarness />);

    const description = screen.getByTestId('data-description-input');
    await user.clear(description);
    await user.type(description, 'edited locally');
    await user.click(screen.getByRole('button', { name: 'Manage labels' }));

    returnToEdit?.();
    await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());
    expect(screen.getByTestId('data-description-input')).toHaveValue('edited locally');
  });

  it('should synchronize labels when refreshed labels were not edited locally', async () => {
    const user = userEvent.setup();
    let returnToEdit: (() => void) | undefined;
    const assetWithDeletedLabel = { ...asset, labels: ['production', 'to-be-deleted'] };
    const onManageLabels = jest.fn((onReturnToEdit?: () => void) => {
      returnToEdit = onReturnToEdit;
    });

    const TestHarness: React.FC = () => {
      const [isOpen, setIsOpen] = React.useState(true);
      const [currentAsset, setCurrentAsset] = React.useState(assetWithDeletedLabel);

      return (
        <EditAssetModal
          isOpen={isOpen}
          asset={currentAsset}
          assetKind="table"
          access={grantedRegistryAccess()}
          project="test-project"
          collection="analytics"
          name="claims-data"
          onClose={jest.fn()}
          onSaved={jest.fn()}
          onManageLabels={() => {
            setIsOpen(false);
            setCurrentAsset({ ...assetWithDeletedLabel, labels: ['production'] });
            onManageLabels(() => setIsOpen(true));
          }}
        />
      );
    };

    render(<TestHarness />);

    expect(within(screen.getByTestId('data-labels-input-1')).getByRole('combobox')).toHaveValue(
      'to-be-deleted',
    );
    await user.click(screen.getByRole('button', { name: 'Manage labels' }));

    act(() => returnToEdit?.());
    await waitFor(() => expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument());
    expect(screen.queryByTestId('data-labels-input-1')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('data-labels-input-0')).getByRole('combobox')).toHaveValue(
      'production',
    );
  });

  it('should keep an uncommitted label edit out of the update', async () => {
    const user = userEvent.setup();
    mockUpdateGenericTable.mockResolvedValue(undefined);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    const labelInput = within(screen.getByTestId('data-labels-input-0')).getByRole('combobox');
    await user.clear(labelInput);
    await user.type(labelInput, 'uncommitted-label');
    await user.click(screen.getByTestId('data-description-input'));

    expect(labelInput).toHaveValue('production');

    await user.click(screen.getByTestId('edit-asset-save'));

    await waitFor(() => expect(mockUpdateGenericTable).toHaveBeenCalled());
    expect(mockUpdateGenericTable.mock.calls[0][3]).not.toHaveProperty('add_labels');
    expect(mockUpdateGenericTable.mock.calls[0][3]).not.toHaveProperty('remove_labels');
  });

  it('should create and select a DCH connection while editing an asset', async () => {
    const user = userEvent.setup();
    const createdConnection = mockDchConnection({
      id: '550e8400-e29b-41d4-a716-446655440001',
      name: 'New DCH connection',
    });
    mockUpdateGenericTable.mockResolvedValue(undefined);
    refreshConnections.mockResolvedValue([createdConnection]);
    mockUseConnections.mockReturnValue([[rhaiConnection], true, undefined, refreshConnections, []]);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('create-connection-button'));
    expect(screen.getByTestId('dch-connection-wizard-namespace')).toHaveTextContent('test-project');
    await user.click(screen.getByTestId('dch-connection-wizard-create'));

    await waitFor(() => expect(refreshConnections).toHaveBeenCalled());
    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');

    await user.click(screen.getByTestId('edit-asset-save'));

    await waitFor(() => expect(mockUpdateGenericTable).toHaveBeenCalled());
    expect(mockUpdateGenericTable.mock.calls[0][3].connection_ref).toEqual({
      type: 'dch',
      id: '550e8400-e29b-41d4-a716-446655440001',
    });
  });

  it('should keep a newly created DCH connection selected while refresh is pending or fails', async () => {
    const user = userEvent.setup();
    let rejectConnectionRefresh: (reason?: unknown) => void = () => undefined;
    refreshConnections.mockImplementation(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectConnectionRefresh = reject;
        }),
    );
    mockUseConnections.mockReturnValue([[rhaiConnection], true, undefined, refreshConnections, []]);

    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-create'));

    await waitFor(() => expect(refreshConnections).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');

    await act(async () => {
      rejectConnectionRefresh(new Error('Connection refresh failed'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');
  });

  it('should retry an unavailable embedded DCH wizard without losing edit data', async () => {
    const user = userEvent.setup();
    mockUseConnections.mockReturnValue([[rhaiConnection], true, undefined, refreshConnections, []]);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    const description = screen.getByTestId('data-description-input');
    await user.clear(description);
    await user.type(description, 'Updated while retrying');
    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-unavailable-trigger'));

    expect(screen.queryByTestId('dch-connection-wizard')).not.toBeInTheDocument();
    expect(screen.getByTestId('dch-connection-wizard-unavailable')).toHaveTextContent(
      'Data Connect Hub is unavailable.',
    );
    await user.click(screen.getByTestId('dch-connection-wizard-retry'));

    expect(screen.getByTestId('dch-connection-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('data-description-input')).toHaveValue('Updated while retrying');
  });

  it('should ignore a connection callback from before retrying the DCH wizard', async () => {
    const user = userEvent.setup();
    mockUseConnections.mockReturnValue([[rhaiConnection], true, undefined, refreshConnections, []]);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('create-connection-button'));
    const staleOnCreated = mockDchWizardOnCreated;
    expect(staleOnCreated).toBeDefined();

    await user.click(screen.getByTestId('dch-connection-wizard-unavailable-trigger'));
    await user.click(screen.getByTestId('dch-connection-wizard-retry'));
    const currentOnCreated = mockDchWizardOnCreated;
    expect(currentOnCreated).toBeDefined();
    expect(currentOnCreated).not.toBe(staleOnCreated);

    await act(async () => {
      staleOnCreated?.(
        {
          metadata: { id: '550e8400-e29b-41d4-a716-446655440002' },
          resource: { name: 'Stale DCH connection', data_connection_type_id: 's3' },
        },
        'test-project',
      );
    });

    expect(screen.getByTestId('dch-connection-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('data-connection-toggle')).not.toHaveTextContent(
      'Stale DCH connection',
    );
  });

  it('should ignore DCH connection creation that completes after editing is cancelled', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    mockUseConnections.mockReturnValue([[rhaiConnection], true, undefined, refreshConnections, []]);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={onClose}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('create-connection-button'));
    const lateOnCreated = mockDchWizardOnCreated;
    expect(lateOnCreated).toBeDefined();

    await user.click(screen.getByTestId('edit-asset-cancel'));
    await act(async () => {
      await lateOnCreated?.(
        {
          metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
          resource: { name: 'Late DCH connection', data_connection_type_id: 's3' },
        },
        'test-project',
      );
    });

    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('dch-connection-wizard')).not.toBeInTheDocument();
    expect(screen.getByTestId('data-connection-toggle')).not.toHaveTextContent(
      'Late DCH connection',
    );
  });

  it('should keep the edit modal open when Escape is pressed in the DCH wizard', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={onClose}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('create-connection-button'));
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('edit-asset-modal')).toBeInTheDocument();
    expect(screen.getByTestId('data-description-input')).toHaveValue(
      'A test table for unit testing',
    );
  });

  it('should hide DCH connection creation while editing when lookup falls back to RHOAI', async () => {
    mockUseConnections.mockReturnValue([
      [rhaiConnection],
      true,
      undefined,
      refreshConnections,
      [
        {
          code: 'DCH_FALLBACK',
          message: 'Some connections could not be loaded. Showing available connections.',
        },
      ],
    ]);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    expect(screen.queryByTestId('create-connection-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('My S3 Connection');
  });

  it('should update the display name without changing the resource name', async () => {
    const user = userEvent.setup();
    mockUpdateGenericTable.mockResolvedValue(undefined);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={grantedRegistryAccess()}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    expect(screen.getByTestId('data-resource-name-input')).toHaveValue('claims-data');
    expect(screen.getByTestId('data-resource-name-input')).toHaveAttribute('readonly');
    fireEvent.change(screen.getByTestId('data-name-input'), {
      target: { value: 'Claims data (curated)' },
    });
    await user.click(screen.getByTestId('edit-asset-save'));

    await waitFor(() => expect(mockUpdateGenericTable).toHaveBeenCalled());
    expect(mockUpdateGenericTable).toHaveBeenCalledWith(
      'test-project',
      'analytics',
      'claims-data',
      expect.objectContaining({ display_name: 'Claims data (curated)' }),
    );
  });

  describe.each(['table', 'volume'] as const)('%s connection updates', (kind) => {
    const update = kind === 'table' ? mockUpdateGenericTable : mockUpdateVolume;
    const renderWithConnection = (connectionRef: ConnectionRef) => {
      const props = {
        assetKind: kind,
        access: grantedRegistryAccess(),
        project: 'test-project',
        collection: 'analytics',
        name: 'claims-data',
        onClose: jest.fn(),
        onSaved: jest.fn(),
      };
      return render(
        kind === 'table' ? (
          <EditAssetModal
            {...props}
            asset={mockAssetResponse({ connection_ref: connectionRef, columns: [] })}
          />
        ) : (
          <EditAssetModal {...props} asset={mockVolumeInfo({ connection_ref: connectionRef })} />
        ),
      );
    };

    beforeEach(() => {
      jest.clearAllMocks();
      refreshConnections.mockResolvedValue([dchConnection]);
      mockUseConnections.mockReturnValue([
        [dchConnection],
        true,
        undefined,
        refreshConnections,
        [],
      ]);
    });

    it('keeps an unresolved saved reference when the user edits other fields', async () => {
      const user = userEvent.setup();
      mockUseConnections.mockReturnValue([
        [],
        false,
        new Error('DCH is unavailable'),
        refreshConnections,
        [],
      ]);
      renderWithConnection(rhaiConnection);

      expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent(
        'Connection unavailable',
      );
      await user.type(screen.getByTestId('data-description-input'), ' Updated');
      await user.click(screen.getByTestId('edit-asset-save'));

      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][3]).not.toHaveProperty('connection_ref');
      expect(refreshConnections).not.toHaveBeenCalled();
    });

    it('replaces a saved reference only after confirming the selected connection', async () => {
      const user = userEvent.setup();
      renderWithConnection(rhaiConnection);
      await user.click(screen.getByTestId('data-connection-toggle'));
      await user.click(
        within(screen.getByTestId(`connection-option-dch:${dchConnection.id}`)).getByRole('option'),
      );
      await user.click(screen.getByTestId('edit-asset-save'));

      await waitFor(() => expect(update).toHaveBeenCalled());
      expect(update.mock.calls[0][3].connection_ref).toEqual({
        type: 'dch',
        id: dchConnection.id,
      });
      expect(refreshConnections).toHaveBeenCalledTimes(1);
    });

    it('resolves a saved DCH reference using its current display name', () => {
      renderWithConnection({ type: 'dch', id: dchConnection.id });
      expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('Production data');
    });

    it('blocks a replacement if refresh cannot confirm the selected connection', async () => {
      const user = userEvent.setup();
      refreshConnections.mockRejectedValue(new Error('Unable to confirm the selected connection'));
      renderWithConnection(rhaiConnection);
      await user.click(screen.getByTestId('data-connection-toggle'));
      await user.click(
        within(screen.getByTestId(`connection-option-dch:${dchConnection.id}`)).getByRole('option'),
      );
      await user.click(screen.getByTestId('edit-asset-save'));

      await waitFor(() =>
        expect(screen.getByTestId('edit-asset-error')).toHaveTextContent('Unable to confirm'),
      );
      expect(update).not.toHaveBeenCalled();
    });
  });

  it('attaches an existing label without creating it when the user can only patch', async () => {
    const user = userEvent.setup();
    mockUpdateGenericTable.mockResolvedValue(undefined);
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={{ create: false, patch: true, delete: false, loaded: true, refresh: jest.fn() }}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    await user.click(screen.getByTestId('data-add-label-button'));
    await user.click(within(screen.getByTestId('data-labels-input-1')).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'gold' }));
    await user.click(screen.getByTestId('edit-asset-save'));

    await waitFor(() => expect(mockUpdateGenericTable).toHaveBeenCalled());
    expect(dataRegistryApi.createLabel).not.toHaveBeenCalled();
    expect(mockUpdateGenericTable.mock.calls[0][3].add_labels).toEqual(['gold']);
  });

  it('keeps the edit draft open when creating a new label is forbidden', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    const onSaved = jest.fn();
    const { DataRegistryApiError } =
      jest.requireActual<typeof dataRegistryApi>('~/app/api/dataRegistry');
    jest
      .mocked(dataRegistryApi.createLabel)
      .mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={{ ...grantedRegistryAccess(), refresh }}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={onSaved}
      />,
    );

    await user.type(screen.getByTestId('data-description-input'), 'unsaved description');
    await user.click(screen.getByTestId('data-add-label-button'));
    await user.type(
      within(screen.getByTestId('data-labels-input-1')).getByRole('combobox'),
      'finance',
    );
    await user.click(await screen.findByText('Create "finance"'));
    await user.click(screen.getByTestId('edit-asset-save'));

    expect(
      await screen.findByText(registryPermissionDeniedMessage('create', 'a label')),
    ).toBeInTheDocument();
    expect(mockUpdateGenericTable).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect((screen.getByTestId('data-description-input') as HTMLTextAreaElement).value).toContain(
      'unsaved description',
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('shows why save is unavailable and does not save', () => {
    render(
      <EditAssetModal
        isOpen
        asset={asset}
        assetKind="table"
        access={{ create: true, patch: false, delete: true, loaded: true, refresh: jest.fn() }}
        project="test-project"
        collection="analytics"
        name="claims-data"
        onClose={jest.fn()}
        onSaved={jest.fn()}
      />,
    );

    expect(screen.getByTestId('registry-submit-notice')).toHaveTextContent(
      registryPermissionTooltip('edit', 'this data asset'),
    );
    const saveButton = screen.getByTestId('edit-asset-save');
    expect(saveButton).toBeDisabled();
    fireEvent.click(saveButton);
    expect(mockUpdateGenericTable).not.toHaveBeenCalled();
  });
});
