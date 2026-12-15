/* eslint-disable camelcase */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RegisterDataModal from '~/app/components/RegisterDataModal';
import * as dataRegistryApi from '~/app/api/dataRegistry';
import * as connectionsHook from '~/app/hooks/useConnections';
import * as labelsHook from '~/app/hooks/useLabels';
import * as trackingHook from '~/app/hooks/useDataRegistryTrackEvent';
import { mockDchConnection, mockRhaiConnection } from '~/__mocks__/mockConnection';
import {
  grantedRegistryAccess,
  registryPermissionDeniedMessage,
  registryPermissionTooltip,
} from '~/app/utilities/access';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { mockVolumeInfo } from '~/__mocks__/mockVolumeInfo';

let mockDchWizardOnCreated:
  | ((
      connection: {
        metadata: { id: string };
        resource: { name: string; data_connection_type_id: string };
      },
      namespace: string,
    ) => void | Promise<void>)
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
    ) => void | Promise<void>;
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
        <button type="button" data-testid="dch-connection-wizard-close" onClick={onClose}>
          Cancel connection creation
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
jest.mock('~/app/hooks/useDataRegistryTrackEvent');

const mockCreateVolume = jest.mocked(dataRegistryApi.createVolume);
const mockCreateGenericTable = jest.mocked(dataRegistryApi.createGenericTable);
const mockUseConnections = jest.mocked(connectionsHook.useConnections);
const mockUseLabels = jest.mocked(labelsHook.useLabels);
const mockTrackEvent = jest.fn();

const mockConnections = [
  mockRhaiConnection(),
  mockRhaiConnection({
    secret_name: 'my-uri-connection',
    name: 'My URI Connection',
    connectionType: 'uri',
  }),
];
const mockRefreshConnections = jest.fn();

describe('RegisterDataModal', () => {
  const defaultProps = {
    isOpen: true,
    onClose: jest.fn(),
    project: 'test-project',
    collections: ['collection-1', 'collection-2'],
    onCreated: jest.fn(),
    onManageCollections: jest.fn(),
    onManageLabels: jest.fn(),
    access: grantedRegistryAccess(),
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockDchWizardOnCreated = undefined;
    jest.mocked(trackingHook.useDataRegistryTrackEvent).mockReturnValue(mockTrackEvent);
    mockRefreshConnections.mockResolvedValue(mockConnections);
    mockUseConnections.mockReturnValue([
      mockConnections,
      true,
      undefined,
      mockRefreshConnections,
      [],
    ]);
    mockUseLabels.mockReturnValue([['gold', 'team a', 'production'], true, undefined, jest.fn()]);
    const actualApi = jest.requireActual<typeof dataRegistryApi>('~/app/api/dataRegistry');
    jest.mocked(dataRegistryApi.is403Error).mockImplementation(actualApi.is403Error);
    jest.mocked(dataRegistryApi.isConflictError).mockImplementation(actualApi.isConflictError);
  });

  it('should render modal with all form fields', () => {
    render(<RegisterDataModal {...defaultProps} />);

    expect(screen.getByText('Create data asset')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Data asset details' })).toBeTruthy();
    expect(screen.getByTestId('data-project-input')).toHaveValue('test-project');
    expect(screen.getByTestId('data-name-input')).toBeTruthy();
    expect(screen.getByTestId('data-description-input')).toBeTruthy();
    expect(screen.getByTestId('asset-type-toggle')).toBeTruthy();
    expect(screen.getByTestId('data-format-toggle')).toBeTruthy();
    expect(screen.getByTestId('data-collection-toggle')).toBeTruthy();
    expect(screen.getByTestId('data-path-input')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Asset type info' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Personally identifiable information details' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Key-value pairs')).toBeInTheDocument();
    expect(
      screen.getByText('Optionally define custom properties using key-value pairs.'),
    ).toBeInTheDocument();
    expect(
      screen
        .getByTestId('data-collection-toggle')
        .closest('.pf-v6-c-form__group')
        ?.querySelector('.pf-v6-c-form__label-required'),
    ).toHaveTextContent('*');
  });

  it('should default to Structured asset type and format', () => {
    render(<RegisterDataModal {...defaultProps} />);

    const assetTypeToggle = screen.getByTestId('asset-type-toggle');
    expect(assetTypeToggle.textContent).toBe('Structured');
    expect(screen.getByTestId('data-format-toggle').textContent).toBe('Other structured');
    expect(assetTypeToggle.className).not.toContain('pf-m-disabled');
  });

  it('should show asset type options in alphabetical order', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));

    const assetTypeOptions = screen.getAllByTestId(/asset-type-(structured|unstructured)/);
    expect(assetTypeOptions[0]).toBe(screen.getByTestId('asset-type-structured'));
    expect(assetTypeOptions[1]).toBe(screen.getByTestId('asset-type-unstructured'));
  });

  it('should track explicit create-form selections and deduplicate labels case-insensitively', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Structured'));
    await user.click(screen.getByTestId('data-format-toggle'));
    await user.click(screen.getByText('Apache Parquet'));
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('data-connection-toggle'));
    await user.click(screen.getByText('My S3 Connection'));

    await user.click(screen.getByTestId('data-add-label-button'));
    await user.type(
      within(screen.getByTestId('data-labels-input-0')).getByRole('combobox'),
      'Finance',
    );
    await user.click(await screen.findByText('Create "Finance"'));
    await user.click(screen.getByTestId('data-add-label-button'));
    await user.type(
      within(screen.getByTestId('data-labels-input-1')).getByRole('combobox'),
      'finance',
    );
    await user.click(await screen.findByRole('option', { name: 'Finance' }));

    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Asset Type Selected',
      properties: { assetType: 'structured', project: 'test-project' },
    });
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Format Selected',
      properties: { format: 'parquet', project: 'test-project' },
    });
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Collection Selection Changed',
      properties: {
        initialCollection: 'none',
        selectedCollection: 'custom',
        project: 'test-project',
      },
    });
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Connection Selected',
      properties: { project: 'test-project' },
    });
    expect(
      mockTrackEvent.mock.calls.filter(([event]) => event.eventName === 'Data Label Added'),
    ).toHaveLength(1);
  });

  it('should show schema section for the default structured type', () => {
    render(<RegisterDataModal {...defaultProps} />);

    expect(screen.getByText('Schema')).toBeInTheDocument();
    expect(screen.getByTestId('add-schema-column')).toBeInTheDocument();
  });

  it('should hide schema section when switching to unstructured type', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));

    expect(screen.queryByText('Schema')).toBeNull();
    expect(screen.queryByTestId('add-schema-column')).toBeNull();
  });

  it('should switch format options when changing asset type', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    const formatToggle = screen.getByTestId('data-format-toggle');
    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    expect(screen.getByTestId('data-format-toggle').textContent).toBe('Other unstructured');

    await user.click(formatToggle);
    expect(screen.getByRole('option', { name: 'Documents' })).toBeTruthy();
    expect(screen.queryByText('Apache Iceberg')).toBeNull();
    await user.click(screen.getByRole('option', { name: 'Documents' }));

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Structured'));
    expect(screen.getByTestId('data-format-toggle').textContent).toBe('Other structured');
  });

  it('should show validation error when submitting without name', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(screen.getByText('Data asset name is required')).toBeTruthy();
    });

    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  it('should show validation error when submitting without collection', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'test-asset');
    await user.tab();

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(screen.getByText('Collection is required')).toBeTruthy();
    });

    expect(mockCreateVolume).not.toHaveBeenCalled();
  });

  it('should derive and allow editing the resource name independently', async () => {
    const user = userEvent.setup();
    mockCreateGenericTable.mockResolvedValue(
      mockAssetResponse({ name: 'claims-custom', display_name: 'Claims Déjà Vu' }),
    );
    render(<RegisterDataModal {...defaultProps} />);

    const displayNameInput = screen.getByTestId('data-name-input');
    await user.type(displayNameInput, 'Claims Déjà Vu');
    expect(screen.getByText(/The resource name will be/)).toHaveTextContent('claims-deja-vu');

    await user.click(screen.getByTestId('data-edit-resource-name'));
    const resourceNameInput = screen.getByTestId('data-resource-name-input');
    await user.type(displayNameInput, ' Updated');
    expect(resourceNameInput).toHaveValue('claims-deja-vu-updated');
    await user.clear(resourceNameInput);
    await user.type(resourceNameInput, 'claims-custom');
    await user.click(screen.getByRole('button', { name: 'Hide resource name' }));
    expect(screen.queryByTestId('data-resource-name-input')).toBeNull();
    await user.clear(displayNameInput);
    await user.type(displayNameInput, 'Final Claims Name');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateGenericTable).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'claims-custom',
        display_name: 'Final Claims Name',
        format: 'other',
      });
    });
  });

  it('should validate a customized resource name while typing and explain the field', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'Customer orders');
    await user.click(screen.getByTestId('data-edit-resource-name'));
    const resourceNameInput = screen.getByTestId('data-resource-name-input');

    await user.clear(resourceNameInput);
    await user.type(resourceNameInput, 'a'.repeat(31));
    expect(resourceNameInput).toHaveAttribute('aria-invalid', 'true');
    expect(resourceNameInput).toHaveFocus();

    await user.type(resourceNameInput, '{backspace}');
    await waitFor(() => expect(resourceNameInput).not.toHaveAttribute('aria-invalid', 'true'));

    await user.click(screen.getByRole('button', { name: 'Resource name help' }));
    expect(
      await screen.findByText(
        'The resource name is the immutable technical identifier used in API paths and integrations. It is generated from the data asset name and cannot be changed after registration.',
      ),
    ).toBeInTheDocument();
  });

  it('should submit as volume when asset type is unstructured', async () => {
    const user = userEvent.setup();
    mockCreateVolume.mockResolvedValue(mockVolumeInfo({ name: 'test-volume' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.type(screen.getByTestId('data-name-input'), 'test-volume');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateVolume).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'test-volume',
        display_name: 'test-volume',
        format: 'other',
      });
    });

    expect(mockCreateGenericTable).not.toHaveBeenCalled();
    expect(defaultProps.onCreated).toHaveBeenCalled();
    expect(defaultProps.onClose).toHaveBeenCalled();
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Registered',
      properties: {
        success: true,
        assetType: 'unstructured',
        format: 'other',
        hasConnection: false,
        hasCollection: true,
        labelCount: 0,
        project: 'test-project',
      },
    });
  });

  it('should submit as generic table when asset type is structured', async () => {
    const user = userEvent.setup();
    mockCreateGenericTable.mockResolvedValue(mockAssetResponse({ name: 'test-table' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'test-table');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateGenericTable).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'test-table',
        display_name: 'test-table',
        format: 'other',
      });
    });

    expect(mockCreateVolume).not.toHaveBeenCalled();
    expect(defaultProps.onCreated).toHaveBeenCalled();
  });

  it('should display error message on submission failure', async () => {
    const user = userEvent.setup();
    mockCreateVolume.mockRejectedValue(new Error('API error 409: Asset already exists'));

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.type(screen.getByTestId('data-name-input'), 'existing-asset');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(screen.getByText('Error registering data asset')).toBeTruthy();
      expect(screen.getByText('API error 409: Asset already exists')).toBeTruthy();
    });

    expect(defaultProps.onCreated).not.toHaveBeenCalled();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Registered',
      properties: {
        success: false,
        assetType: 'unstructured',
        format: 'other',
        hasConnection: false,
        hasCollection: true,
        labelCount: 0,
        project: 'test-project',
        error: 'http_409',
      },
    });
  });

  it('should reset form fields on close', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'test-name');

    await user.click(screen.getByText('Cancel'));
    expect(defaultProps.onClose).toHaveBeenCalled();
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Registration Canceled',
      properties: { cancelMethod: 'cancel_button', project: 'test-project' },
    });
  });

  it('should classify close-X as cancellation and leave collection management out of the funnel', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByRole('button', { name: 'Manage collections' }));
    expect(defaultProps.onManageCollections).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).not.toHaveBeenCalledWith({
      eventName: 'Data Registration Canceled',
      properties: { cancelMethod: 'close_x', project: 'test-project' },
    });

    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(defaultProps.onClose).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Registration Canceled',
      properties: { cancelMethod: 'close_x', project: 'test-project' },
    });
  });

  it('should show "Create new collection" in collection dropdown', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-collection-toggle'));
    expect(screen.getByText('Create new collection')).toBeTruthy();
  });

  it('should open project label management from the organization section', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByRole('button', { name: 'Manage labels' }));

    expect(defaultProps.onManageLabels).toHaveBeenCalled();
  });

  it('should disable project label management when no callback is provided', () => {
    render(<RegisterDataModal {...defaultProps} onManageLabels={undefined} />);

    expect(screen.getByRole('button', { name: 'Manage labels' })).toBeDisabled();
  });

  it('should preserve form values while the modal is temporarily hidden', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'asset-under-construction');

    rerender(<RegisterDataModal {...defaultProps} isOpen={false} />);
    rerender(<RegisterDataModal {...defaultProps} isOpen />);

    expect(screen.getByTestId('data-name-input')).toHaveValue('asset-under-construction');
  });

  it('should preserve the custom resource-name editor across collection management', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<RegisterDataModal {...defaultProps} />);

    const displayNameInput = screen.getByTestId('data-name-input');
    await user.type(displayNameInput, 'Customer orders');
    await user.click(screen.getByTestId('data-edit-resource-name'));
    await user.clear(screen.getByTestId('data-resource-name-input'));
    await user.type(screen.getByTestId('data-resource-name-input'), 'orders-custom');

    await user.click(screen.getByRole('button', { name: 'Manage collections' }));
    rerender(<RegisterDataModal {...defaultProps} isOpen={false} />);
    rerender(<RegisterDataModal {...defaultProps} isOpen />);

    expect(screen.getByTestId('data-resource-name-input')).toHaveValue('orders-custom');
    await user.clear(displayNameInput);
    await user.type(displayNameInput, 'Final orders name');
    expect(screen.getByTestId('data-resource-name-input')).toHaveValue('orders-custom');
  });

  it('should reveal an invalid hidden resource name when registration is attempted', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'Customer orders');
    await user.click(screen.getByTestId('data-edit-resource-name'));
    await user.clear(screen.getByTestId('data-resource-name-input'));
    await user.type(screen.getByTestId('data-resource-name-input'), 'INVALID_NAME');
    await user.click(screen.getByRole('button', { name: 'Hide resource name' }));
    expect(screen.queryByTestId('data-resource-name-input')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('register-data-submit'));

    expect(await screen.findByTestId('data-resource-name-input')).toHaveValue('INVALID_NAME');
    expect(
      screen.getByText(
        'Must start and end with a letter or number. Valid characters include lowercase letters, numbers, and hyphens (-).',
      ),
    ).toBeInTheDocument();
    expect(mockCreateGenericTable).not.toHaveBeenCalled();
  });

  it('should keep added labels as editable rows with remove controls', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-add-label-button'));
    const labelInput = within(screen.getByTestId('data-labels-input-0')).getByRole('combobox');
    await user.type(labelInput, 'production');

    expect(labelInput).toHaveValue('production');
    expect(screen.getByTestId('data-label-remove-0')).toBeInTheDocument();

    await user.click(screen.getByTestId('data-label-remove-0'));
    expect(screen.queryByTestId('data-labels-input-0')).not.toBeInTheDocument();
  });

  it('should offer existing labels and allow new labels through typeahead', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-add-label-button'));
    const labelInput = within(screen.getByTestId('data-labels-input-0')).getByRole('combobox');
    await user.click(labelInput);

    expect(screen.getByRole('option', { name: 'gold' })).toBeInTheDocument();
    await user.click(screen.getByRole('option', { name: 'gold' }));
    expect(labelInput).toHaveValue('gold');

    await user.clear(labelInput);
    await user.type(labelInput, 'team b');
    const createOption = await screen.findByText('Create "team b"');
    await user.click(createOption);
    expect(labelInput).toHaveValue('team b');
  });

  it('should not submit an uncommitted label typed into the typeahead', async () => {
    const user = userEvent.setup();
    mockCreateVolume.mockResolvedValue(mockVolumeInfo({ name: 'test-volume' }));
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.click(screen.getByTestId('data-add-label-button'));
    const labelInput = within(screen.getByTestId('data-labels-input-0')).getByRole('combobox');
    await user.type(labelInput, 'uncommitted-label');
    await user.click(screen.getByTestId('data-name-input'));

    expect(labelInput).toHaveValue('');

    await user.type(screen.getByTestId('data-name-input'), 'test-volume');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => expect(mockCreateVolume).toHaveBeenCalled());
    expect(mockCreateVolume.mock.calls[0][2]).not.toHaveProperty('labels');
  });

  it('should use a minus control for custom property rows', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-add-custom-property'));

    expect(screen.getByTestId('data-custom-property-remove-0')).toBeInTheDocument();
  });

  it('should show one set of headers above custom property fields', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-add-custom-property'));
    await user.click(screen.getByTestId('data-add-custom-property'));

    expect(screen.getByTestId('data-custom-property-headers')).toBeInTheDocument();
    expect(screen.getAllByText('Key', { exact: true })).toHaveLength(1);
    expect(screen.getAllByText('Value', { exact: true })).toHaveLength(1);
    expect(screen.getByTestId('data-custom-property-key-0')).toHaveAttribute('aria-label', 'Key 1');
    expect(screen.getByTestId('data-custom-property-key-1')).toHaveAttribute('aria-label', 'Key 2');
    expect(screen.getByTestId('data-custom-property-value-0')).toHaveAttribute(
      'aria-label',
      'Value 1',
    );
    expect(screen.getByTestId('data-custom-property-value-1')).toHaveAttribute(
      'aria-label',
      'Value 2',
    );
    expect(screen.getByTestId('data-custom-property-key-0')).toHaveAttribute('placeholder', 'Key');
    expect(screen.getByTestId('data-custom-property-value-0')).toHaveAttribute(
      'placeholder',
      'Value',
    );
  });

  it('should display available connections in dropdown', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('data-connection-toggle'));
    expect(screen.getByText('My S3 Connection')).toBeTruthy();
    expect(screen.getByText('My URI Connection')).toBeTruthy();
  });

  it('should keep RHOAI display metadata out of the selectable connections', async () => {
    const user = userEvent.setup();
    const dchConnection = mockDchConnection();
    const rhaiDisplayConnection = mockRhaiConnection({
      secret_name: 'legacy-rhai-connection',
      name: 'Legacy RHOAI connection',
    });
    mockUseConnections.mockReturnValue([
      [dchConnection],
      true,
      undefined,
      mockRefreshConnections,
      [],
      [dchConnection, rhaiDisplayConnection],
    ]);

    render(<RegisterDataModal {...defaultProps} />);
    await user.click(screen.getByTestId('data-connection-toggle'));

    expect(screen.getByTestId(`connection-option-dch:${dchConnection.id}`)).toBeInTheDocument();
    expect(screen.queryByText('Legacy RHOAI connection')).not.toBeInTheDocument();
  });

  it('should create and select a DCH connection for the data asset', async () => {
    const user = userEvent.setup();
    const createdConnection = mockDchConnection({
      id: '550e8400-e29b-41d4-a716-446655440001',
      name: 'New DCH connection',
    });
    mockRefreshConnections.mockResolvedValue([...mockConnections, createdConnection]);
    mockCreateGenericTable.mockResolvedValue(mockAssetResponse({ name: 'dch-asset' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('create-connection-button'));
    expect(screen.getByTestId('dch-connection-wizard-namespace')).toHaveTextContent('test-project');

    await user.click(screen.getByTestId('dch-connection-wizard-create'));

    await waitFor(() => expect(mockRefreshConnections).toHaveBeenCalled());
    expect(screen.queryByTestId('dch-connection-wizard')).toBeNull();
    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');

    await user.type(screen.getByTestId('data-name-input'), 'dch-asset');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() =>
      expect(mockCreateGenericTable).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'dch-asset',
        display_name: 'dch-asset',
        format: 'other',
        connection_ref: { type: 'dch', id: createdConnection.id },
      }),
    );
  });

  it('should keep a newly created DCH connection selected while refresh is pending or fails', async () => {
    const user = userEvent.setup();
    let rejectConnectionRefresh: (reason?: unknown) => void = () => undefined;
    mockRefreshConnections.mockImplementation(
      () =>
        new Promise<never>((_resolve, reject) => {
          rejectConnectionRefresh = reject;
        }),
    );

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-create'));

    await waitFor(() => expect(mockRefreshConnections).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');

    await act(async () => {
      rejectConnectionRefresh(new Error('Connection refresh failed'));
      await Promise.resolve();
    });

    expect(screen.getByTestId('data-connection-toggle')).toHaveTextContent('New DCH connection');
  });

  it('should retry an unavailable embedded DCH wizard without losing registration data', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'asset-that-needs-a-connection');
    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-unavailable-trigger'));

    expect(screen.queryByTestId('dch-connection-wizard')).toBeNull();
    expect(screen.getByTestId('dch-connection-wizard-unavailable')).toHaveTextContent(
      'Data Connect Hub is unavailable.',
    );
    expect(screen.queryByTestId('create-connection-button')).not.toBeInTheDocument();
    await user.click(screen.getByTestId('dch-connection-wizard-retry'));

    expect(screen.getByTestId('dch-connection-wizard')).toBeInTheDocument();
    expect(screen.getByTestId('data-name-input')).toHaveValue('asset-that-needs-a-connection');
  });

  it('should ignore a connection callback from before retrying the DCH wizard', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('create-connection-button'));
    const staleOnCreated = mockDchWizardOnCreated;
    expect(staleOnCreated).toBeDefined();

    await user.click(screen.getByTestId('dch-connection-wizard-unavailable-trigger'));
    await user.click(screen.getByTestId('dch-connection-wizard-retry'));
    const currentOnCreated = mockDchWizardOnCreated;
    expect(currentOnCreated).toBeDefined();
    expect(currentOnCreated).not.toBe(staleOnCreated);

    await act(async () => {
      await staleOnCreated?.(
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

  it('should keep registration data when the embedded DCH wizard is cancelled', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'asset-with-cancelled-connection');
    await user.type(screen.getByTestId('data-description-input'), 'Keep this description');
    await user.type(screen.getByTestId('data-path-input'), 'bucket/path');
    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-close'));

    expect(screen.queryByTestId('dch-connection-wizard')).not.toBeInTheDocument();
    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('data-name-input')).toHaveValue('asset-with-cancelled-connection');
    expect(screen.getByTestId('data-description-input')).toHaveValue('Keep this description');
    expect(screen.getByTestId('data-path-input')).toHaveValue('/bucket/path');
  });

  it('should keep the registration modal open when Escape is pressed in the DCH wizard', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'asset-with-open-wizard');
    await user.click(screen.getByTestId('create-connection-button'));
    fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });

    expect(defaultProps.onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('register-data-modal')).toBeInTheDocument();
    expect(screen.getByTestId('data-name-input')).toHaveValue('asset-with-open-wizard');
  });

  it('should ignore DCH connection creation that completes after registration is cancelled', async () => {
    const user = userEvent.setup();
    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('create-connection-button'));
    const lateOnCreated = mockDchWizardOnCreated;
    expect(lateOnCreated).toBeDefined();

    await user.click(screen.getByText('Cancel'));
    await act(async () => {
      await lateOnCreated?.(
        {
          metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
          resource: { name: 'Late DCH connection', data_connection_type_id: 's3' },
        },
        'test-project',
      );
    });

    expect(screen.getByTestId('data-connection-toggle')).not.toHaveTextContent(
      'Late DCH connection',
    );
  });

  it('should hide connection creation when the connection lookup falls back to RHOAI', async () => {
    const user = userEvent.setup();
    mockUseConnections.mockReturnValue([
      mockConnections,
      true,
      undefined,
      mockRefreshConnections,
      [
        {
          code: 'DCH_FALLBACK',
          message: 'Some connections could not be loaded. Showing available connections.',
        },
      ],
    ]);

    render(<RegisterDataModal {...defaultProps} />);

    expect(screen.queryByTestId('dch-connection-wizard-unavailable')).not.toBeInTheDocument();
    expect(screen.queryByTestId('create-connection-button')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('data-connection-toggle'));
    expect(screen.getByText('My S3 Connection')).toBeInTheDocument();
  });

  it('should keep Retry available if lookup fallback starts after the wizard reports an outage', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('create-connection-button'));
    await user.click(screen.getByTestId('dch-connection-wizard-unavailable-trigger'));

    mockUseConnections.mockReturnValue([
      mockConnections,
      true,
      undefined,
      mockRefreshConnections,
      [
        {
          code: 'DCH_FALLBACK',
          message: 'Some connections could not be loaded. Showing available connections.',
        },
      ],
    ]);
    rerender(<RegisterDataModal {...defaultProps} />);

    expect(screen.queryByTestId('create-connection-button')).not.toBeInTheDocument();
    expect(screen.getByTestId('dch-connection-wizard-unavailable')).toHaveTextContent(
      'Data Connect Hub is unavailable.',
    );
    expect(screen.getByTestId('dch-connection-wizard-retry')).toBeInTheDocument();
  });

  it('should include connection_ref when connection is selected for volume', async () => {
    const user = userEvent.setup();
    mockCreateVolume.mockResolvedValue(mockVolumeInfo({ name: 'test-volume' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.type(screen.getByTestId('data-name-input'), 'test-volume');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('data-connection-toggle'));
    await user.click(screen.getByText('My S3 Connection'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateVolume).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'test-volume',
        display_name: 'test-volume',
        format: 'other',
        connection_ref: { type: 'secret', secret_name: 'my-s3-connection' },
      });
    });
  });

  it('should include connection_ref when connection is selected for table', async () => {
    const user = userEvent.setup();
    mockCreateGenericTable.mockResolvedValue(mockAssetResponse({ name: 'test-table' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.type(screen.getByTestId('data-name-input'), 'test-table');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('data-connection-toggle'));
    await user.click(screen.getByText('My S3 Connection'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateGenericTable).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'test-table',
        display_name: 'test-table',
        format: 'other',
        connection_ref: { type: 'secret', secret_name: 'my-s3-connection' },
      });
    });
  });

  it.each(['volume', 'table'] as const)(
    'should confirm and save a selected DCH reference for a %s',
    async (kind) => {
      const user = userEvent.setup();
      const first = mockDchConnection();
      const selected = mockDchConnection({ id: '550e8400-e29b-41d4-a716-446655440002' });
      mockUseConnections.mockReturnValue([
        [first, selected],
        true,
        undefined,
        mockRefreshConnections,
        [],
      ]);
      mockRefreshConnections.mockResolvedValue([first, { ...selected, name: 'Renamed data' }]);
      mockCreateVolume.mockResolvedValue(mockVolumeInfo({ name: 'dch-asset' }));
      mockCreateGenericTable.mockResolvedValue(mockAssetResponse({ name: 'dch-asset' }));

      render(<RegisterDataModal {...defaultProps} />);
      if (kind === 'volume') {
        await user.click(screen.getByTestId('asset-type-toggle'));
        await user.click(screen.getByText('Unstructured'));
      }
      await user.type(screen.getByTestId('data-name-input'), 'dch-asset');
      await user.click(screen.getByTestId('data-collection-toggle'));
      await user.click(screen.getByText('collection-1'));
      await user.click(screen.getByTestId('data-connection-toggle'));
      await user.click(
        within(screen.getByTestId(`connection-option-dch:${selected.id}`)).getByRole('option'),
      );
      await user.click(screen.getByTestId('register-data-submit'));

      const create = kind === 'table' ? mockCreateGenericTable : mockCreateVolume;
      await waitFor(() => expect(create).toHaveBeenCalled());
      expect(create.mock.calls[0][2].connection_ref).toEqual({ type: 'dch', id: selected.id });
      expect(mockRefreshConnections).toHaveBeenCalledTimes(1);
    },
  );

  it('should prevent creation if the selected connection cannot be confirmed', async () => {
    const user = userEvent.setup();
    mockRefreshConnections.mockResolvedValue([]);
    render(<RegisterDataModal {...defaultProps} />);
    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.type(screen.getByTestId('data-name-input'), 'stale-asset');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('data-connection-toggle'));
    await user.click(screen.getByText('My S3 Connection'));
    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() =>
      expect(screen.getByText(/selected connection could not be confirmed/i)).toBeInTheDocument(),
    );
    expect(mockCreateVolume).not.toHaveBeenCalled();
    expect(mockCreateGenericTable).not.toHaveBeenCalled();
  });

  it('should not include default path "/" in request', async () => {
    const user = userEvent.setup();
    mockCreateVolume.mockResolvedValue(mockVolumeInfo({ name: 'minimal' }));

    render(<RegisterDataModal {...defaultProps} />);

    await user.click(screen.getByTestId('asset-type-toggle'));
    await user.click(screen.getByText('Unstructured'));
    await user.type(screen.getByTestId('data-name-input'), 'minimal');

    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(mockCreateVolume).toHaveBeenCalledWith('test-project', 'collection-1', {
        name: 'minimal',
        display_name: 'minimal',
        format: 'other',
      });
    });
  });

  it('posts only a newly created label and stops before the asset when that post is forbidden', async () => {
    const user = userEvent.setup();
    const refresh = jest.fn();
    const { DataRegistryApiError } =
      jest.requireActual<typeof dataRegistryApi>('~/app/api/dataRegistry');
    jest
      .mocked(dataRegistryApi.createLabel)
      .mockRejectedValue(new DataRegistryApiError('Forbidden', 403));

    render(
      <RegisterDataModal {...defaultProps} access={{ ...grantedRegistryAccess(), refresh }} />,
    );
    await user.type(screen.getByTestId('data-name-input'), 'labeled-table');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));
    await user.click(screen.getByTestId('data-add-label-button'));
    await user.type(
      within(screen.getByTestId('data-labels-input-0')).getByRole('combobox'),
      'Finance',
    );
    await user.click(await screen.findByText('Create "Finance"'));
    await user.click(screen.getByTestId('data-add-label-button'));
    await user.click(within(screen.getByTestId('data-labels-input-1')).getByRole('combobox'));
    await user.click(await screen.findByRole('option', { name: 'gold' }));
    await user.click(screen.getByTestId('register-data-submit'));

    await waitFor(() => {
      expect(dataRegistryApi.createLabel).toHaveBeenCalledTimes(1);
    });
    expect(dataRegistryApi.createLabel).toHaveBeenCalledWith('test-project', { name: 'Finance' });
    expect(mockCreateGenericTable).not.toHaveBeenCalled();
    expect(defaultProps.onCreated).not.toHaveBeenCalled();
    expect(
      screen.getByText(registryPermissionDeniedMessage('create', 'a label')),
    ).toBeInTheDocument();
    expect(screen.getByTestId('data-name-input')).toHaveValue('labeled-table');
    expect(refresh).toHaveBeenCalled();
  });

  it('does not register when create permission is missing', async () => {
    const user = userEvent.setup();
    render(
      <RegisterDataModal
        {...defaultProps}
        access={{
          create: false,
          patch: true,
          delete: true,
          loaded: true,
          refresh: jest.fn(),
        }}
      />,
    );
    await user.type(screen.getByTestId('data-name-input'), 'blocked-table');
    await user.click(screen.getByTestId('data-collection-toggle'));
    await user.click(screen.getByText('collection-1'));

    expect(screen.getByTestId('registry-submit-notice')).toHaveTextContent(
      registryPermissionTooltip('register', 'this data asset'),
    );
    const submitButton = screen.getByTestId('register-data-submit');
    expect(submitButton).toBeDisabled();
    fireEvent.click(submitButton);

    expect(mockCreateGenericTable).not.toHaveBeenCalled();
    expect(screen.getByTestId('data-name-input')).toHaveValue('blocked-table');
  });
});
