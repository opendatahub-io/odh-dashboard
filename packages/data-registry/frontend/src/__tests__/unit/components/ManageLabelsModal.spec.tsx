import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ManageLabelsModal from '~/app/components/ManageLabelsModal';
import { createLabel, DataRegistryApiError, deleteLabel } from '~/app/api/dataRegistry';
import { grantedRegistryAccess, registryPermissionDeniedMessage } from '~/app/utilities/access';
import { RegistryAsset } from '~/app/hooks/useAssets';

jest.mock('~/app/api/dataRegistry', () => ({
  ...jest.requireActual('~/app/api/dataRegistry'),
  createLabel: jest.fn(),
  deleteLabel: jest.fn(),
}));

const mockCreateLabel = jest.mocked(createLabel);
const mockDeleteLabel = jest.mocked(deleteLabel);

const mockAssets: RegistryAsset[] = [
  {
    name: 'claims-data',
    resourceName: 'claims-data',
    description: 'Claims processing data',
    format: 'parquet',
    assetType: 'table',
    location: 's3://bucket/claims',
    connectionRef: 'minio-connection',
    labels: ['production', 'shared-label'],
    collection: 'analytics',
    properties: {},
  },
  {
    name: 'raw-documents',
    resourceName: 'raw-documents',
    description: 'PDF documents',
    format: 'application/pdf',
    assetType: 'volume',
    location: 's3://bucket/docs',
    connectionRef: '',
    labels: ['source-docs', 'shared-label'],
    collection: 'guidelines',
    properties: {},
  },
  {
    name: 'embeddings',
    resourceName: 'embeddings',
    description: 'Vector embeddings',
    format: 'milvus',
    assetType: 'table',
    location: 'milvus://embeddings',
    connectionRef: '',
    labels: ['production'],
    collection: 'analytics',
    properties: {},
  },
];

const mockLabels = ['production', 'source-docs', 'shared-label', 'unused-label'];

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  project: 'test-project',
  labels: mockLabels,
  assets: mockAssets,
  access: grantedRegistryAccess(),
  onRefresh: jest.fn(),
};

const renderModal = (props?: Partial<React.ComponentProps<typeof ManageLabelsModal>>) =>
  render(<ManageLabelsModal {...defaultProps} {...props} />);

describe('ManageLabelsModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should render modal with title and description', () => {
    renderModal();
    expect(screen.getByText('Manage labels')).toBeTruthy();
    expect(
      screen.getByText(
        'View and manage this project’s labels. Optionally use labels to organize and filter your data assets.',
      ),
    ).toBeTruthy();
  });

  it('should not show an informational warning for label deletion', () => {
    renderModal();

    expect(screen.queryByTestId('manage-labels-delete-warning')).not.toBeInTheDocument();
  });

  it('should render all labels with outline variant', () => {
    renderModal();
    mockLabels.forEach((label) => {
      expect(screen.getByTestId(`label-row-${label}`)).toBeTruthy();
    });
  });

  it('should show associated assets for each label', () => {
    renderModal();
    const productionRow = screen.getByTestId('label-row-production');
    expect(productionRow.textContent).toContain('claims-data');
    expect(productionRow.textContent).toContain('embeddings');

    const sharedRow = screen.getByTestId('label-row-shared-label');
    expect(sharedRow.textContent).toContain('claims-data');
    expect(sharedRow.textContent).toContain('raw-documents');

    const unusedRow = screen.getByTestId('label-row-unused-label');
    expect(unusedRow.textContent).toContain('–');
  });

  it('should show label belonging to multiple assets', () => {
    renderModal();
    const sharedRow = screen.getByTestId('label-row-shared-label');
    expect(sharedRow.textContent).toContain('claims-data');
    expect(sharedRow.textContent).toContain('raw-documents');
  });

  it('should filter labels by name', () => {
    renderModal();
    const filter = screen.getByTestId('label-filter');
    fireEvent.change(filter.querySelector('input')!, { target: { value: 'prod' } });

    expect(screen.getByTestId('label-row-production')).toBeTruthy();
    expect(screen.queryByTestId('label-row-source-docs')).toBeNull();
    expect(screen.queryByTestId('label-row-shared-label')).toBeNull();
  });

  it('should show the creation empty state when there are no labels', () => {
    renderModal({ labels: [], assets: [] });

    expect(screen.getByTestId('labels-empty-state')).toBeInTheDocument();
    expect(screen.getByText('No labels yet')).toBeInTheDocument();
    expect(screen.queryByTestId('label-filter')).not.toBeInTheDocument();
    expect(screen.queryByTestId('labels-table')).not.toBeInTheDocument();
  });

  it('should keep the create flow available from the creation empty state', () => {
    renderModal({ labels: [], assets: [] });

    fireEvent.click(screen.getByTestId('create-label-button'));

    expect(screen.queryByTestId('labels-empty-state')).not.toBeInTheDocument();
    expect(screen.queryByTestId('label-filter')).not.toBeInTheDocument();
    expect(screen.getByTestId('labels-table')).toBeInTheDocument();
    expect(screen.getByTestId('create-label-row')).toBeInTheDocument();
  });

  it('should clear a stale filter before creating the first label', () => {
    const { rerender } = renderModal({ labels: ['old'], assets: [] });
    const filter = screen.getByTestId('label-filter');
    fireEvent.change(filter.querySelector('input')!, { target: { value: 'old' } });

    rerender(<ManageLabelsModal {...defaultProps} labels={[]} assets={[]} />);
    fireEvent.click(screen.getByTestId('create-label-button'));
    rerender(<ManageLabelsModal {...defaultProps} labels={['new-label']} assets={[]} />);

    expect(screen.getByTestId('label-row-new-label')).toBeInTheDocument();
  });

  it('should show a table no-results empty state when filtering finds no labels', () => {
    renderModal();
    const filter = screen.getByTestId('label-filter');
    fireEvent.change(filter.querySelector('input')!, { target: { value: 'missing' } });

    expect(screen.getByTestId('labels-no-results-state')).toBeInTheDocument();
    expect(screen.getByText('No results found')).toBeInTheDocument();
    expect(screen.getByTestId('label-filter')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Label' })).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('clear-label-filters'));
    expect(screen.getByTestId('label-row-production')).toBeInTheDocument();
  });

  it('should show create label row when create button is clicked', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('create-label-button'));
    expect(screen.getByTestId('create-label-row')).toBeTruthy();
    expect(screen.getByTestId('new-label-input')).toBeTruthy();
    expect(screen.getByTestId('confirm-create-label').getAttribute('disabled')).not.toBeNull();
  });

  it('should enable confirm button when label name is entered', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('create-label-button'));
    fireEvent.change(screen.getByTestId('new-label-input'), { target: { value: 'new-label' } });
    expect(screen.getByTestId('confirm-create-label').getAttribute('disabled')).toBeNull();
  });

  it('should call createLabel and refresh on confirm', async () => {
    mockCreateLabel.mockResolvedValue({ name: 'new-label' });
    renderModal();
    fireEvent.click(screen.getByTestId('create-label-button'));
    fireEvent.change(screen.getByTestId('new-label-input'), { target: { value: 'new-label' } });
    fireEvent.click(screen.getByTestId('confirm-create-label'));

    await waitFor(() => {
      expect(mockCreateLabel).toHaveBeenCalledWith('test-project', { name: 'new-label' });
      expect(defaultProps.onRefresh).toHaveBeenCalled();
    });
  });

  it('should cancel create label row', () => {
    renderModal();
    fireEvent.click(screen.getByTestId('create-label-button'));
    expect(screen.getByTestId('create-label-row')).toBeTruthy();
    fireEvent.click(screen.getByTestId('cancel-create-label'));
    expect(screen.queryByTestId('create-label-row')).toBeNull();
  });

  it('should call deleteLabel and refresh on trash icon click', async () => {
    mockDeleteLabel.mockResolvedValue(undefined);
    renderModal();
    fireEvent.click(screen.getByTestId('delete-label-production'));

    await waitFor(() => {
      expect(mockDeleteLabel).toHaveBeenCalledWith('test-project', 'production');
      expect(defaultProps.onRefresh).toHaveBeenCalled();
    });
  });

  it('should show error on delete failure', async () => {
    mockDeleteLabel.mockRejectedValue(new Error('Failed to delete label'));
    renderModal();
    fireEvent.click(screen.getByTestId('delete-label-production'));

    await waitFor(() => {
      expect(screen.getByTestId('manage-labels-error')).toBeTruthy();
    });
  });

  it('should not render when closed', () => {
    renderModal({ isOpen: false });
    expect(screen.queryByText('Manage labels')).toBeNull();
  });

  it('keeps the duplicate-label message for a 409', async () => {
    mockCreateLabel.mockRejectedValue(new DataRegistryApiError('Label already exists', 409));
    renderModal();
    fireEvent.click(screen.getByTestId('create-label-button'));
    fireEvent.change(screen.getByTestId('new-label-input'), { target: { value: 'production' } });
    fireEvent.click(screen.getByTestId('confirm-create-label'));

    expect(await screen.findByText('Label "production" already exists.')).toBeInTheDocument();
    expect(defaultProps.onRefresh).not.toHaveBeenCalled();
  });

  it('shows permission feedback when creating or deleting a label is forbidden', async () => {
    const refresh = jest.fn();
    mockCreateLabel.mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
    renderModal({ access: { ...grantedRegistryAccess(), refresh } });
    fireEvent.click(screen.getByTestId('create-label-button'));
    fireEvent.change(screen.getByTestId('new-label-input'), { target: { value: 'finance' } });
    fireEvent.click(screen.getByTestId('confirm-create-label'));

    expect(
      await screen.findByText(registryPermissionDeniedMessage('create', 'a label')),
    ).toBeInTheDocument();
    expect(screen.getByTestId('new-label-input')).toHaveValue('finance');
    expect(refresh).toHaveBeenCalled();

    mockDeleteLabel.mockRejectedValue(new DataRegistryApiError('Forbidden', 403));
    fireEvent.click(screen.getByTestId('cancel-create-label'));
    fireEvent.click(screen.getByTestId('delete-label-unused-label'));
    expect(
      await screen.findByText(registryPermissionDeniedMessage('delete', 'this label')),
    ).toBeInTheDocument();
  });
});
