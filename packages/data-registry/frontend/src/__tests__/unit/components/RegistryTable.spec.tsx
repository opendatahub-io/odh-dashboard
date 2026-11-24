/* eslint-disable camelcase */
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import RegistryTable from '~/app/components/RegistryTable';
import {
  CHECKING_ACCESS_MESSAGE,
  grantedRegistryAccess,
  type RegistryAccess,
} from '~/app/utilities/access';
import { RegistryAsset } from '~/app/hooks/useAssets';
import { mockAssetResponse } from '~/__mocks__/mockAssetResponse';
import { mockRhaiConnection } from '~/__mocks__/mockConnection';
import * as trackingHook from '~/app/hooks/useDataRegistryTrackEvent';

jest.mock('~/app/hooks/useDataRegistryTrackEvent');
jest.mock('~/app/components/EditAssetModal', () => () => null);
const mockTrackEvent = jest.fn();

const mockAssets: RegistryAsset[] = [
  {
    name: 'claims-data',
    resourceName: 'claims-data',
    description: 'Claims processing data',
    format: 'parquet',
    assetType: 'table',
    location: 's3://bucket/claims',
    connectionRef: 'minio-connection',
    labels: ['production', 'claims'],
    collection: 'analytics',
    properties: { 'data-domain': 'claims' },
    rawAsset: mockAssetResponse({
      name: 'claims-data',
      connection_ref: { type: 'secret', secret_name: 'minio-connection' },
    }),
  },
  {
    name: 'raw-documents',
    resourceName: 'raw-documents',
    description: 'PDF documents',
    format: 'documents',
    assetType: 'volume',
    location: 's3://bucket/docs',
    connectionRef: '',
    labels: ['source-docs'],
    collection: 'guidelines',
    properties: { 'retention-class': 'long-term' },
  },
];

const mockLabels = ['production', 'claims', 'source-docs'];

type RegistryTableProps = React.ComponentProps<typeof RegistryTable>;

const renderTable = (props?: Partial<RegistryTableProps>) => {
  const defaultProps: RegistryTableProps = {
    assets: mockAssets,
    loaded: true,
    error: undefined,
    labels: mockLabels,
    project: 'test-project',
    connections: [
      mockRhaiConnection({
        secret_name: 'minio-connection',
        name: 'Minio connection',
        connectionType: 's3',
      }),
    ],
    connectionsLoaded: true,
    onManageCollections: jest.fn(),
    onManageLabels: jest.fn(),
    onRegisterData: jest.fn(),
    onRetry: jest.fn(),
    access: grantedRegistryAccess(),
  };
  const renderView = (nextProps: Partial<RegistryTableProps>) => (
    <MemoryRouter>
      <RegistryTable {...defaultProps} {...nextProps} />
    </MemoryRouter>
  );
  const rendered = render(renderView(props ?? {}));
  return {
    ...rendered,
    rerenderTable: (nextProps: Partial<RegistryTableProps>) =>
      rendered.rerender(renderView({ ...props, ...nextProps })),
  };
};

describe('RegistryTable', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(trackingHook.useDataRegistryTrackEvent).mockReturnValue(mockTrackEvent);
  });

  it('should render asset names', () => {
    renderTable();
    expect(screen.getByText('claims-data')).toBeTruthy();
    expect(screen.getByText('raw-documents')).toBeTruthy();
  });

  it('should display the display name while linking with the resource name', () => {
    renderTable({
      assets: [{ ...mockAssets[0], name: 'Claims data', resourceName: 'claims-data' }],
    });

    expect(screen.queryByText('claims-data')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Claims data' })).toHaveAttribute(
      'href',
      '/ai-hub/data/browse/assets/table/test-project/analytics/claims-data',
    );
  });

  it('should render format badges', () => {
    renderTable();
    expect(screen.getByText('Apache Parquet')).toBeTruthy();
    expect(screen.getByText('Documents')).toBeTruthy();
    expect(screen.getByText('Structured')).toBeTruthy();
    expect(screen.getByText('Unstructured')).toBeTruthy();
  });

  it('should left-align format values', () => {
    renderTable();

    const formatContent = screen.getByText('Apache Parquet').closest('.pf-v6-l-flex');
    expect(formatContent).toHaveClass('pf-v6-u-display-inline-flex', 'pf-m-align-items-flex-start');
    expect(formatContent?.parentElement).toHaveClass('pf-m-align-items-flex-start');
  });

  it('should explain the asset location column', () => {
    renderTable();

    fireEvent.click(screen.getByRole('button', { name: 'Asset location information' }));

    expect(
      screen.getByText(
        'This column shows the connection or path for each data asset. If both are specified, the connection is shown.',
      ),
    ).toBeInTheDocument();
  });

  it('should render labels', () => {
    renderTable();
    expect(screen.getByText('production')).toBeTruthy();
    expect(screen.getByText('claims')).toBeTruthy();
    expect(screen.getByText('source-docs')).toBeTruthy();
  });

  it('should link a connection reference to project connections', () => {
    renderTable();

    const connectionLink = screen.getByRole('link', { name: 'Minio connection' });
    expect(connectionLink).toHaveAttribute('href', '/projects/test-project?section=connections');
    expect(screen.getByTestId('connection-type')).toHaveTextContent('s3');
  });

  it('should show unavailable when the connection has no display name', () => {
    renderTable({
      connections: [mockRhaiConnection({ secret_name: 'minio-connection', name: undefined })],
    });

    expect(screen.getByTestId('connection-ref-label')).toHaveTextContent('Connection unavailable');
    expect(screen.queryByRole('link', { name: 'Connection unavailable' })).not.toBeInTheDocument();
  });

  it('should keep a location-only asset location as plain text', () => {
    renderTable();

    expect(screen.getByText('s3://bucket/docs')).not.toHaveAttribute('href');
  });

  it('should show loading state', () => {
    renderTable({ loaded: false });
    expect(screen.getByText('Loading')).toBeTruthy();
  });

  it('should show error state', () => {
    renderTable({ error: new Error('Failed to load'), loaded: true });
    expect(screen.getByText('Error loading assets')).toBeTruthy();
  });

  it('should show the empty state image, description, and register action when no assets', () => {
    renderTable({ assets: [] });
    expect(screen.getByTestId('registry-empty-state')).toBeTruthy();
    expect(screen.getByTestId('registry-empty-state-image')).toBeTruthy();
    expect(screen.getByTestId('registry-empty-state-description')).toHaveTextContent(
      'To help users in your organization discover and understand external data, create a data asset. Data assets are metadata records that store information like location, format, and schema, but not the data itself.',
    );
    expect(screen.getByRole('heading', { name: 'No data assets' })).toBeInTheDocument();
    expect(screen.getByTestId('registry-toolbar')).toHaveClass('pf-v6-u-display-none');
    expect(screen.queryByRole('columnheader', { name: 'Name' })).toBeNull();
    expect(screen.getByTestId('empty-register-data-button')).toBeTruthy();
    expect(screen.getByTestId('registry-table')).toHaveClass('pf-m-no-border-rows');
  });

  it('should show the filtered empty state when filters match no assets', () => {
    renderTable();
    fireEvent.change(screen.getByTestId('asset-search').querySelector('input')!, {
      target: { value: 'missing' },
    });

    expect(screen.getByText('No assets found')).toBeTruthy();
    expect(screen.getByText('Try adjusting your filters.')).toBeTruthy();
    expect(screen.queryByTestId('registry-empty-state-description')).toBeNull();
  });

  it('should render filter dropdowns', () => {
    renderTable();
    expect(screen.getByTestId('filter-category')).toBeTruthy();
    expect(screen.getByTestId('filter-value')).toBeTruthy();
    expect(screen.getByTestId('asset-search')).toBeTruthy();
    expect(screen.getByTestId('register-data-button')).toBeTruthy();
    expect(screen.getByTestId('asset-search')).toHaveClass(
      'odh-data-registry-registry-table__search',
    );
    expect(screen.getByTestId('registry-toolbar')).toContainElement(
      screen.getByTestId('registry-pagination'),
    );
  });

  it('should show a disabled empty state when no labels are available', () => {
    renderTable({ labels: [] });

    fireEvent.click(screen.getByTestId('filter-value'));

    const emptyOption = screen.getByRole('option', { name: 'No labels found.' });
    expect(emptyOption).toBeDisabled();
  });

  it('should allow selecting multiple formats', () => {
    renderTable();

    fireEvent.click(screen.getByTestId('filter-category'));
    fireEvent.click(screen.getByRole('option', { name: 'Format' }));
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Apache Parquet' }));

    expect(screen.getByText('claims-data')).toBeInTheDocument();
    expect(screen.queryByText('raw-documents')).toBeNull();

    fireEvent.click(screen.getByRole('checkbox', { name: 'Documents' }));

    expect(screen.getByText('claims-data')).toBeInTheDocument();
    expect(screen.getByText('raw-documents')).toBeInTheDocument();
    expect(screen.getByTestId('filter-value')).toHaveTextContent('2');
  });

  it('should use OR within categories and AND across categories', () => {
    renderTable();

    // Labels use OR: either selected label matches.
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'production' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'source-docs' }));
    expect(screen.getByText('claims-data')).toBeInTheDocument();
    expect(screen.getByText('raw-documents')).toBeInTheDocument();

    // Asset type uses OR: either selected type matches.
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByTestId('filter-category'));
    fireEvent.click(screen.getByRole('option', { name: 'Asset type' }));
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Structured' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Unstructured' }));
    expect(screen.getByText('claims-data')).toBeInTheDocument();
    expect(screen.getByText('raw-documents')).toBeInTheDocument();

    // Categories use AND: the remaining source-docs label narrows both asset types.
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByTestId('filter-category'));
    fireEvent.click(screen.getByRole('option', { name: 'Labels' }));
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'production' }));
    expect(screen.queryByText('claims-data')).toBeNull();
    expect(screen.getByText('raw-documents')).toBeInTheDocument();

    // Formats use OR while remaining combined with the label and asset type filters.
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByTestId('filter-category'));
    fireEvent.click(screen.getByRole('option', { name: 'Format' }));
    fireEvent.click(screen.getByTestId('filter-value'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Apache Parquet' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Documents' }));
    expect(screen.queryByText('claims-data')).toBeNull();
    expect(screen.getByText('raw-documents')).toBeInTheDocument();
  });

  it('should filter assets by property key and value', () => {
    renderTable();

    fireEvent.change(screen.getByTestId('asset-search').querySelector('input')!, {
      target: { value: 'retention-class' },
    });

    expect(screen.getByText('raw-documents')).toBeTruthy();
    expect(screen.queryByText('claims-data')).toBeNull();
  });

  it('should track settled search once with the count after active filters and clear immediately', () => {
    jest.useFakeTimers();
    try {
      renderTable();
      fireEvent.click(screen.getByTestId('filter-value'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'source-docs' }));
      const searchInput = screen.getByTestId('asset-search').querySelector('input')!;

      fireEvent.change(searchInput, { target: { value: 'docs' } });
      act(() => jest.advanceTimersByTime(749));
      expect(mockTrackEvent).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(1));
      expect(mockTrackEvent).toHaveBeenCalledTimes(1);
      expect(mockTrackEvent).toHaveBeenCalledWith({
        eventName: 'Data Registry Search Performed',
        properties: { hasQuery: true, queryLength: 4, resultCount: 1, project: 'test-project' },
      });

      fireEvent.change(searchInput, { target: { value: '' } });
      expect(mockTrackEvent).toHaveBeenCalledTimes(2);
      expect(mockTrackEvent).toHaveBeenLastCalledWith({
        eventName: 'Data Registry Search Performed',
        properties: { hasQuery: false, queryLength: 0, resultCount: 1, project: 'test-project' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('should not track filter changes as search events', () => {
    jest.useFakeTimers();
    try {
      renderTable();
      fireEvent.click(screen.getByTestId('filter-value'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'source-docs' }));
      act(() => jest.advanceTimersByTime(750));
      expect(mockTrackEvent).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('should count refreshed assets when the search debounce settles', () => {
    jest.useFakeTimers();
    try {
      const { rerenderTable } = renderTable({ assets: [mockAssets[0]] });
      fireEvent.change(screen.getByTestId('asset-search').querySelector('input')!, {
        target: { value: 'docs' },
      });

      rerenderTable({ assets: [mockAssets[1]] });
      act(() => jest.advanceTimersByTime(750));

      expect(mockTrackEvent).toHaveBeenCalledTimes(1);
      expect(mockTrackEvent).toHaveBeenCalledWith({
        eventName: 'Data Registry Search Performed',
        properties: { hasQuery: true, queryLength: 4, resultCount: 1, project: 'test-project' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('should cancel a pending search event when the project changes', () => {
    jest.useFakeTimers();
    try {
      const { rerenderTable } = renderTable();
      fireEvent.change(screen.getByTestId('asset-search').querySelector('input')!, {
        target: { value: 'claims' },
      });

      rerenderTable({ project: 'other-project' });
      act(() => jest.advanceTimersByTime(750));

      expect(mockTrackEvent).not.toHaveBeenCalled();
    } finally {
      jest.useRealTimers();
    }
  });

  it('should count the active filters when the search debounce settles', () => {
    jest.useFakeTimers();
    try {
      renderTable();
      fireEvent.change(screen.getByTestId('asset-search').querySelector('input')!, {
        target: { value: 'data' },
      });
      fireEvent.click(screen.getByTestId('filter-value'));
      fireEvent.click(screen.getByRole('checkbox', { name: 'source-docs' }));

      act(() => jest.advanceTimersByTime(750));

      expect(mockTrackEvent).toHaveBeenCalledWith({
        eventName: 'Data Registry Search Performed',
        properties: { hasQuery: true, queryLength: 4, resultCount: 0, project: 'test-project' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('should track asset open, edit, and delete initiation without an asset name', async () => {
    const user = userEvent.setup();
    renderTable();
    await user.click(screen.getByRole('link', { name: 'claims-data' }));
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Asset Opened',
      properties: { project: 'test-project' },
    });

    await user.click(screen.getByTestId('asset-actions-table-analytics-claims-data'));
    expect(screen.getByTestId('asset-edit-table-analytics-claims-data')).toBeVisible();
    await user.click(
      within(screen.getByTestId('asset-edit-table-analytics-claims-data')).getByRole('menuitem'),
    );
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Asset Edit Initiated',
      properties: { project: 'test-project' },
    });

    await user.click(screen.getByTestId('asset-actions-table-analytics-claims-data'));
    await user.click(
      within(screen.getByTestId('asset-delete-table-analytics-claims-data')).getByRole('menuitem'),
    );
    expect(mockTrackEvent).toHaveBeenCalledWith({
      eventName: 'Data Asset Delete Initiated',
      properties: { project: 'test-project' },
    });
    expect(mockTrackEvent).toHaveBeenCalledTimes(3);
  });

  it('should render kebab menu', () => {
    renderTable();
    expect(screen.getByTestId('registry-kebab')).toBeTruthy();
  });

  it('should explain unavailable edit and delete actions for a viewer', async () => {
    const user = userEvent.setup();
    const viewer: RegistryAccess = {
      create: false,
      patch: false,
      delete: false,
      loaded: true,
      refresh: jest.fn(),
    };
    const onRegisterData = jest.fn();
    renderTable({ access: viewer, assets: [], onRegisterData });

    const registerButton = screen.getByTestId('empty-register-data-button');
    expect(registerButton).toHaveAttribute('aria-disabled', 'true');
    registerButton.focus();
    expect(
      await screen.findByText('To register this data asset, contact your administrator.'),
    ).toBeInTheDocument();
    await user.click(registerButton);
    expect(onRegisterData).not.toHaveBeenCalled();
  });

  it('shows a checking message until the permission lookup finishes', async () => {
    renderTable({
      assets: [],
      access: {
        create: false,
        patch: false,
        delete: false,
        loaded: false,
        refresh: jest.fn(),
      },
    });

    screen.getByTestId('empty-register-data-button').focus();
    expect(await screen.findByText(CHECKING_ACCESS_MESSAGE)).toBeInTheDocument();
  });

  it('should gate browse actions independently for mixed permissions', async () => {
    const user = userEvent.setup();
    renderTable({
      access: {
        create: false,
        patch: true,
        delete: false,
        loaded: true,
        refresh: jest.fn(),
      },
    });

    expect(screen.getByTestId('register-data-button')).toHaveAttribute('aria-disabled', 'true');
    await user.click(screen.getByTestId('registry-kebab'));
    expect(
      within(screen.getByTestId('manage-collections-action')).getByRole('menuitem'),
    ).toHaveAttribute('aria-disabled', 'true');
    expect(
      within(screen.getByTestId('manage-labels-action')).getByRole('menuitem'),
    ).toHaveAttribute('aria-disabled', 'true');

    await user.click(screen.getByTestId('asset-actions-table-analytics-claims-data'));
    expect(
      within(screen.getByTestId('asset-edit-table-analytics-claims-data')).getByRole('menuitem'),
    ).not.toHaveAttribute('aria-disabled', 'true');
    const deleteAction = within(
      screen.getByTestId('asset-delete-table-analytics-claims-data'),
    ).getByRole('menuitem');
    expect(deleteAction).toHaveAttribute('aria-disabled', 'true');
    await user.hover(deleteAction);
    expect(
      await screen.findByText('To delete this data asset, contact your administrator.'),
    ).toBeInTheDocument();
  });

  it('styles the per-asset delete action as dangerous', () => {
    renderTable();

    fireEvent.click(screen.getByTestId('asset-actions-table-analytics-claims-data'));

    expect(screen.getByTestId('asset-delete-table-analytics-claims-data')).toHaveClass(
      'pf-m-danger',
    );
  });
});
