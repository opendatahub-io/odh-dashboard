import React from 'react';
import { jest } from '@jest/globals';
import {
  act,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import * as ReactRouterDom from 'react-router-dom';
import { Language } from '@patternfly/react-code-editor';
import { deleteConnection, getConnection, verifyConnection } from '~/app/api/dch';
import { mockConnectionType } from '~/__mocks__/mockConnectionType';
import ConnectionDetails from '~/app/pages/ConnectionDetails';
import { useConnection } from '~/app/hooks/useConnection';
import { useConnectionAssets } from '~/app/hooks/useConnectionAssets';
import { useDataRegistry } from '~/app/hooks/useDataRegistry';
import { useConnectionType } from '~/app/hooks/useConnectionType';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { useConnectionCredentials } from '~/app/hooks/useConnectionCredentials';
import TrackingProvider from '~/__tests__/unit/testUtils/TrackingProvider';
import * as snippets from '~/app/utilities/dchSnippets';
import type { Connection } from '~/app/types';

jest.mock('~/app/hooks/useConnection');
jest.mock('~/app/hooks/useConnectionAssets');
jest.mock('~/app/hooks/useDataRegistry');
jest.mock('~/app/hooks/useConnectionType');
jest.mock('~/app/hooks/useNamespaces');
jest.mock('~/app/hooks/useConnectionAccess');
jest.mock('~/app/hooks/useConnectionCredentials');
jest.mock('monaco-editor', () => ({ __esModule: true, editor: {} }), { virtual: true });
jest.mock('@monaco-editor/react', () => ({ loader: { config: jest.fn() } }));
jest.mock('@patternfly/react-code-editor', () => ({
  ...jest.requireActual<typeof import('@patternfly/react-code-editor')>(
    '@patternfly/react-code-editor',
  ),
  CodeEditor: ({ code, language }: { code: string; language: string }) => (
    <pre data-testid="ingestion-code" data-language={language}>
      {code}
    </pre>
  ),
}));
jest.mock('~/app/api/dch', () => ({
  deleteConnection: jest.fn(),
  getConnection: jest.fn(),
  updateConnection: jest.fn(),
  verifyConnection: jest.fn(),
}));
jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual<typeof import('@odh-dashboard/ui-core')>('@odh-dashboard/ui-core'),
  DeleteModal: ({
    deleteName,
    error,
    onClose,
    onDelete,
  }: {
    deleteName: string;
    error?: Error;
    onClose: () => void;
    onDelete: () => void;
  }) => (
    <div data-testid="delete-modal">
      <span>{deleteName}</span>
      {error && <span>{error.message}</span>}
      <button type="button" data-testid="delete-confirm" onClick={onDelete}>
        Confirm delete
      </button>
      <button type="button" data-testid="delete-close" onClick={onClose}>
        Close
      </button>
    </div>
  ),
}));

const mockUseConnection = jest.mocked(useConnection);
const mockUseDataRegistry = jest.mocked(useDataRegistry);
const mockUseConnectionAssets = jest.mocked(useConnectionAssets);
const mockUseConnectionType = jest.mocked(useConnectionType);
const mockUseNamespaces = jest.mocked(useNamespaces);
const mockUseConnectionAccess = jest.mocked(useConnectionAccess);
const mockGetConnection = jest.mocked(getConnection);
const mockUseConnectionCredentials = jest.mocked(useConnectionCredentials);
const mockVerifyConnection = jest.mocked(verifyConnection);
const mockDeleteConnection = jest.mocked(deleteConnection);
const { useConnection: useActualConnection } = jest.requireActual<
  typeof import('~/app/hooks/useConnection')
>('~/app/hooks/useConnection');
const mockTrackEvent = jest.fn();
const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={mockTrackEvent}>{children}</TrackingProvider>
);
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: TrackingWrapper });
const refresh = jest.fn(() => Promise.resolve(undefined));

const connection: Connection = {
  metadata: {
    id: '550e8400-e29b-41d4-a716-446655440001',
    created_at: '2026-09-06T16:00:00Z',
    updated_at: '2026-09-07T16:00:00Z',
  },
  resource: {
    name: 'warehouse',
    description: 'Sales data warehouse',
    data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
    format: 'tabular',
    credentials_ref: { secret: 'warehouse' },
    properties: { region: 'us-east-1', bucket: 'warehouse-data' },
  },
  status: { state: 'ready', updated_at: '2026-09-08T16:00:00Z' },
};

const otherConnection: Connection = {
  ...connection,
  metadata: {
    ...connection.metadata,
    id: '550e8400-e29b-41d4-a716-446655440002',
  },
  resource: {
    ...connection.resource,
    name: 'object-store',
    credentials_ref: { secret: 'object-store' },
  },
};

const renderDetails = (
  entry = '/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440001?project=test-project',
) =>
  render(
    <MemoryRouter initialEntries={[entry]}>
      <Routes>
        <Route path="/connections" element={<div data-testid="connections-page" />} />
        <Route path="/connections/:connectionId" element={<ConnectionDetails />} />
        <Route
          path="/ai-hub/connections/connections"
          element={<div data-testid="connections-page" />}
        />
        <Route
          path="/ai-hub/connections/connections/:connectionId"
          element={<ConnectionDetails />}
        />
      </Routes>
    </MemoryRouter>,
  );

const renderNavigableDetails = (entry: string) => {
  let navigate: (path: string) => void = () => undefined;
  const NavigationProbe = () => {
    navigate = useNavigate();
    return null;
  };

  render(
    <MemoryRouter initialEntries={[entry]}>
      <NavigationProbe />
      <Routes>
        <Route path="/connections" element={<div data-testid="connections-page" />} />
        <Route path="/connections/:connectionId" element={<ConnectionDetails />} />
        <Route
          path="/ai-hub/connections/connections"
          element={<div data-testid="connections-page" />}
        />
        <Route
          path="/ai-hub/connections/connections/:connectionId"
          element={<ConnectionDetails />}
        />
      </Routes>
    </MemoryRouter>,
  );

  return (path: string) => navigate(path);
};

describe('ConnectionDetails', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockUseDataRegistry.mockReturnValue(true);
    mockUseConnectionAssets.mockReturnValue([[], true, undefined]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: true, loaded: true });
    mockUseConnectionCredentials.mockReturnValue([{ URI: 'postgres://example' }, true, undefined]);
    mockUseNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      true,
      undefined,
    ]);
    mockUseConnectionType.mockReturnValue([mockConnectionType(), true, undefined]);
  });

  it('renders the connection header and breadcrumb', () => {
    jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-09-10T16:00:00Z').getTime());
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();

    expect(mockUseConnection).toHaveBeenCalledWith(
      'test-project',
      '550e8400-e29b-41d4-a716-446655440001',
    );
    expect(screen.getAllByText('warehouse')).toHaveLength(3);
    expect(screen.getByTestId('connection-label').textContent).toBe('Connection');
    expect(
      screen.getByRole('link', { name: 'Connections - Test Project' }).getAttribute('href'),
    ).toBe('/ai-hub/connections/connections?project=test-project');
    expect(screen.getByTestId('connection-details').getAttribute('data-connection-id')).toBe(
      '550e8400-e29b-41d4-a716-446655440001',
    );
    expect(screen.getByTestId('connection-details-card').textContent).toContain(
      'Connection details',
    );
    expect(screen.getByText('Name')).toBeTruthy();
    const description = within(screen.getByTestId('connection-details-card')).getByText(
      'Sales data warehouse',
    );
    expect((description.closest('dd') as HTMLElement).style.whiteSpace).toBe('pre-wrap');
    expect(screen.getByText('Type')).toBeTruthy();
    expect(screen.getByText('PostgreSQL')).toBeTruthy();
    expect(screen.getByText('Created')).toBeTruthy();
    expect(screen.getByText('4 days ago')).toBeTruthy();
    expect(screen.getByText('Last modified')).toBeTruthy();
    expect(screen.getByText('3 days ago')).toBeTruthy();
    expect(screen.getByText('Properties')).toBeTruthy();
    expect(screen.getByText('region')).toBeTruthy();
    expect(screen.getByText('us-east-1')).toBeTruthy();
    expect(screen.getByText('bucket')).toBeTruthy();
    expect(screen.getByText('warehouse-data')).toBeTruthy();
  });

  it('should hide connected assets and disable the lookup when Data Registry is disabled', () => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseDataRegistry.mockReturnValue(false);

    renderDetails();

    expect(screen.queryByTestId('connection-connected-assets-card')).toBeNull();
    expect(mockUseConnectionAssets).toHaveBeenCalledWith(
      'test-project',
      connection.metadata.id,
      false,
    );
    expect(screen.getByTestId('connection-details-card')).toBeTruthy();
  });

  it('should render connected assets with their count and Data Registry links', () => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAssets.mockReturnValue([
      [
        {
          uuid: 'table-id',
          name: 'sales/table',
          display_name: 'Sales table',
          owner: 'data-team',
          asset_type: 'table',
          format: 'parquet',
          collection: 'sales & marketing',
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
      ],
      true,
      undefined,
    ]);

    renderDetails();

    expect(mockUseConnectionAssets).toHaveBeenCalledWith(
      'test-project',
      connection.metadata.id,
      true,
    );
    expect(screen.getByTestId('connection-connected-assets-count').textContent).toBe('2');
    expect(screen.getByRole('link', { name: 'Sales table' }).getAttribute('href')).toBe(
      '/ai-hub/data/browse/assets/table/test-project/sales%20%26%20marketing/sales%2Ftable',
    );
    expect(screen.getByRole('link', { name: 'documents' }).getAttribute('href')).toBe(
      '/ai-hub/data/browse/assets/volume/test-project/archive/documents',
    );
  });

  it('should show a loading state without an asset count while the lookup is pending', () => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAssets.mockReturnValue([[], false, undefined]);

    renderDetails();

    const card = within(screen.getByTestId('connection-connected-assets-card'));
    expect(card.getByText('Loading connected assets')).toBeTruthy();
    expect(card.queryByTestId('connection-connected-assets-count')).toBeNull();
    expect(card.queryByText('No registered assets use this connection.')).toBeNull();
  });

  it('should show an empty state and zero count after a successful empty lookup', () => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();

    expect(screen.getByText('No registered assets use this connection.')).toBeTruthy();
    expect(screen.getByTestId('connection-connected-assets-count').textContent).toBe('0');
    expect(screen.getByTestId('connection-connected-assets-card').textContent).toMatch(
      /No registered assets use this connection\.$/,
    );
  });

  it.each([
    {
      name: 'unavailable registry',
      error: new Error('Registry unavailable'),
      message: 'This connection may still have linked data assets.',
    },
    {
      name: 'forbidden lookup',
      error: Object.assign(new Error('Access forbidden'), { status: 403 }),
      message:
        'You do not have permission to view linked Data Registry assets. Contact your administrator.',
    },
  ])('should show an $name warning without an empty state or asset count', ({ error, message }) => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAssets.mockReturnValue([
      [
        {
          uuid: 'stale-id',
          name: 'stale-asset',
          display_name: 'Stale asset',
          owner: 'data-team',
          asset_type: 'table',
          format: 'csv',
          collection: 'default',
        },
      ],
      false,
      error,
    ]);

    renderDetails();

    expect(screen.getByRole('alert').textContent).toContain(
      `Unable to load connected assets. ${message}`,
    );
    expect(screen.queryByTestId('connection-connected-assets-count')).toBeNull();
    expect(screen.queryByText('No registered assets use this connection.')).toBeNull();
    expect(screen.queryByText('Stale asset')).toBeNull();
    expect(screen.getByTestId('connection-details-card')).toBeTruthy();
  });

  it.each([
    [null, false, undefined],
    [null, true, undefined],
    [null, false, new Error('Access denied')],
  ] as const)(
    'should defer asset lookup until a connection is available: %j',
    (data, ready, error) => {
      mockUseConnection.mockReturnValue([data, ready, error, refresh]);

      renderDetails();

      expect(mockUseConnectionAssets).toHaveBeenCalledWith(
        'test-project',
        connection.metadata.id,
        false,
      );
    },
  );

  it('should not render a description item when the connection has no description', () => {
    mockUseConnection.mockReturnValue([
      { ...connection, resource: { ...connection.resource, description: undefined } },
      true,
      undefined,
      refresh,
    ]);

    renderDetails();

    const card = within(screen.getByTestId('connection-details-card'));
    expect(card.queryByText('Description')).toBeNull();
    expect(card.queryByText('Sales data warehouse')).toBeNull();
  });

  it.each([true, false])(
    'should show ingestion code only for ingestion-enabled types (flight_ready=%s)',
    (flightReady) => {
      mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
      mockUseConnectionType.mockReturnValue([
        mockConnectionType({ status: { flight_ready: flightReady } }),
        true,
        undefined,
      ]);

      renderDetails();

      if (flightReady) {
        expect(screen.getByTestId('connection-ingestion-card')).toBeTruthy();
        expect(screen.getByText('Ingestion integration code')).toBeTruthy();
      } else {
        expect(screen.queryByTestId('connection-ingestion-card')).toBeNull();
        expect(screen.queryByTestId('ingestion-code')).toBeNull();
      }
    },
  );

  it('should keep the Python example selected and REST disabled for tabular connections', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();

    await screen.findByTestId('ingestion-code');
    const pythonToggle = screen.getByRole('button', { name: 'Python' });
    const restToggle = screen.getByRole('button', { name: 'REST API (cURL)' });
    expect(pythonToggle.getAttribute('aria-pressed')).toBe('true');
    expect(restToggle).toHaveProperty('disabled', true);

    await user.click(restToggle);

    expect(restToggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('ingestion-code').getAttribute('data-language')).toBe(
      Language.python,
    );
    expect(screen.getByTestId('ingestion-code').textContent).toBe(
      snippets.python('test-project', connection.metadata.id),
    );
  });

  it('should switch binary ingestion examples using the current namespace and connection ID', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([
      { ...otherConnection, resource: { ...otherConnection.resource, format: 'binary' } },
      true,
      undefined,
      refresh,
    ]);

    renderDetails(
      `/ai-hub/connections/connections/${otherConnection.metadata.id}?project=analysis-project`,
    );

    await screen.findByTestId('ingestion-code');
    const pythonToggle = screen.getByRole('button', { name: 'Python' });
    const restToggle = screen.getByRole('button', { name: 'REST API (cURL)' });
    expect(restToggle).toHaveProperty('disabled', false);
    expect(screen.getByTestId('ingestion-code').textContent).toBe(
      snippets.python('analysis-project', otherConnection.metadata.id),
    );

    await user.click(restToggle);

    expect(restToggle.getAttribute('aria-pressed')).toBe('true');
    expect(pythonToggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('ingestion-code').getAttribute('data-language')).toBe(Language.shell);
    expect(screen.getByTestId('ingestion-code').textContent).toBe(
      snippets.bash('analysis-project', otherConnection.metadata.id),
    );

    await user.click(pythonToggle);

    expect(pythonToggle.getAttribute('aria-pressed')).toBe('true');
    expect(restToggle.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByTestId('ingestion-code').getAttribute('data-language')).toBe(
      Language.python,
    );
    expect(screen.getByTestId('ingestion-code').textContent).toBe(
      snippets.python('analysis-project', otherConnection.metadata.id),
    );
  });

  it('uses path-relative navigation in standalone mode', () => {
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails('/connections/550e8400-e29b-41d4-a716-446655440001?project=test-project');

    expect(
      screen.getByRole('link', { name: 'Connections - Test Project' }).getAttribute('href'),
    ).toBe('/connections?project=test-project');
  });

  it('renders the verification status card', () => {
    jest.spyOn(Date, 'now').mockReturnValue(new Date('2026-09-10T16:00:00Z').getTime());
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();

    expect(screen.getByText('Verification status')).toBeTruthy();
    expect(screen.getByTestId('connection-status-label').textContent).toBe('Verified');
    expect(screen.getByTestId('connection-last-tested').textContent).toBe('2 days ago');
    expect(screen.getByRole('button', { name: 'Verify connection' })).toBeTruthy();
  });

  it('renders unverified when the connection was updated after verification', () => {
    mockUseConnection.mockReturnValue([
      {
        ...connection,
        metadata: { ...connection.metadata, updated_at: '2026-09-09T16:00:00Z' },
      },
      true,
      undefined,
      refresh,
    ]);

    renderDetails();

    expect(screen.getByTestId('connection-status-label').textContent).toBe('Unverified');
    expect(screen.getByTestId('connection-last-tested').textContent).toBe('-');
  });

  it('renders unverified when the last-tested timestamp is absent', () => {
    mockUseConnection.mockReturnValue([
      { ...connection, status: { state: 'ready' } },
      true,
      undefined,
      refresh,
    ]);

    renderDetails();

    expect(screen.getByTestId('connection-status-label').textContent).toBe('Unverified');
    expect(screen.getByTestId('connection-last-tested').textContent).toBe('-');
  });

  it('renders a newly created connection as unverified', () => {
    mockUseConnection.mockReturnValue([
      {
        ...connection,
        status: {
          state: 'not_ready',
          updated_at: connection.metadata.created_at,
        },
      },
      true,
      undefined,
      refresh,
    ]);

    renderDetails();

    expect(screen.getByTestId('connection-status-label').textContent).toBe('Unverified');
    expect(screen.getByTestId('connection-last-tested').textContent).toBe('-');
  });

  it('verifies the connection and refreshes it', async () => {
    const user = userEvent.setup();
    const verifyRequest = jest.fn(() => Promise.resolve());
    mockVerifyConnection.mockImplementation(() => verifyRequest);
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-verify-button'));

    await waitFor(() => {
      expect(mockVerifyConnection).toHaveBeenCalledWith('');
      expect(verifyRequest).toHaveBeenCalledWith(
        {},
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  it('verifies the connection from the header actions menu', async () => {
    const user = userEvent.setup();
    const verifyRequest = jest.fn(() => Promise.resolve());
    mockVerifyConnection.mockImplementation(() => verifyRequest);
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    await user.click(screen.getByRole('menuitem', { name: 'Verify connection' }));

    await waitFor(() => {
      expect(verifyRequest).toHaveBeenCalledWith(
        {},
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(refresh).toHaveBeenCalledTimes(1);
    });
  });

  it('opens the edit wizard from the header actions menu', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));

    expect(await screen.findByRole('heading', { name: 'Edit connection' })).toBeTruthy();
  });

  it('disables editing when the user cannot read secrets', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockImplementation((_namespace, _verb, resource) => ({
      isAllowed: resource !== 'secrets',
      loaded: true,
    }));

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const editItem = screen.getByRole('menuitem', { name: 'Edit' });
    expect(editItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(editItem);
    expect(
      screen.getByText(
        'This action requires the get permission on secrets. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(editItem);
    expect(screen.queryByRole('heading', { name: 'Edit connection' })).toBeNull();
  });

  it('disables editing when the user cannot read connection types', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockImplementation((_namespace, _verb, resource) => ({
      isAllowed: resource !== 'data-connection-types',
      loaded: true,
    }));

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const editItem = screen.getByRole('menuitem', { name: 'Edit' });
    expect(editItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(editItem);
    expect(
      screen.getByText(
        'This action requires the get permission on data-connection-types. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(editItem);
    expect(screen.queryByRole('heading', { name: 'Edit connection' })).toBeNull();
  });

  it('disables editing when the user cannot update secrets', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockImplementation((_namespace, verb, resource) => ({
      isAllowed: !(verb === 'update' && resource === 'secrets'),
      loaded: true,
    }));

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const editItem = screen.getByRole('menuitem', { name: 'Edit' });
    expect(editItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(editItem);
    expect(
      screen.getByText(
        'This action requires the update permission on secrets. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(editItem);
    expect(screen.queryByRole('heading', { name: 'Edit connection' })).toBeNull();
  });

  it('deletes the connection from the header actions menu', async () => {
    const user = userEvent.setup();
    const deleteRequest = jest.fn(() => Promise.resolve());
    mockDeleteConnection.mockImplementation(() => deleteRequest);
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const deleteItem = screen.getByRole('menuitem', { name: 'Delete' });
    await user.hover(deleteItem);
    expect(
      screen.queryByText(
        'This action requires the delete permission. To request permission, contact your administrator.',
      ),
    ).toBeNull();
    await user.click(deleteItem);
    expect(mockUseConnectionAssets).toHaveBeenLastCalledWith(
      'test-project',
      connection.metadata.id,
      false,
    );
    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Connection Delete Initiated', {
      project: 'test-project',
      connectionTypeProvider: 'postgresql',
    });
    await user.click(screen.getByTestId('delete-confirm'));

    await waitFor(() => {
      expect(deleteRequest).toHaveBeenCalledWith(
        {},
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(screen.getByTestId('connections-page')).toBeTruthy();
    });
  });

  it('disables header verification when the user has read-only access', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: false, loaded: true });

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const verifyItem = screen.getByRole('menuitem', { name: 'Verify connection' });
    expect(verifyItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(verifyItem);
    expect(
      screen.getByText(
        'This action requires the create permission. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(verifyItem);
    expect(mockVerifyConnection).not.toHaveBeenCalled();
  });

  it('disables card verification when the user has read-only access', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: false, loaded: true });

    renderDetails();
    const button = screen.getByTestId('connection-verify-button');
    expect(button.getAttribute('aria-disabled')).toBe('true');

    await user.hover(button);
    expect(
      screen.getByText(
        'This action requires the create permission. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(button);
    expect(mockVerifyConnection).not.toHaveBeenCalled();
  });

  it('disables deleting from connection details when the user has read-only access', async () => {
    const user = userEvent.setup();
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: false, loaded: true });

    renderDetails();
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const deleteItem = screen.getByRole('menuitem', { name: 'Delete' });
    expect(deleteItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(deleteItem);
    expect(
      screen.getByText(
        'This action requires the delete permission. To request permission, contact your administrator.',
      ),
    ).toBeTruthy();

    fireEvent.click(deleteItem);
    expect(screen.queryByTestId('delete-modal')).toBeNull();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('shows an error when verification fails', async () => {
    const user = userEvent.setup();
    const verifyRequest = jest.fn(() => Promise.reject(new Error('verification failed')));
    mockVerifyConnection.mockImplementation(() => verifyRequest);
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-verify-button'));

    await waitFor(() => {
      expect(screen.getByText('verification failed')).toBeTruthy();
      expect(verifyRequest).toHaveBeenCalledWith(
        {},
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(refresh).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByTestId('connection-verify-button').getAttribute('aria-disabled')).toBeNull();
  });

  it('resets pending verification state when the connection ID changes', async () => {
    const user = userEvent.setup();
    let rejectVerification: (error: Error) => void = () => undefined;
    const pendingVerification = new Promise<void>((_resolve, reject) => {
      rejectVerification = reject;
    });
    pendingVerification.catch(() => undefined);
    mockVerifyConnection.mockImplementation(
      () => (_options, _namespace, _connectionId) => pendingVerification,
    );
    mockUseConnection.mockImplementation((_namespace, connectionId) => [
      connectionId === otherConnection.metadata.id ? otherConnection : connection,
      true,
      undefined,
      refresh,
    ]);

    const navigate = renderNavigableDetails(
      '/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440001?project=test-project',
    );
    await user.click(screen.getByTestId('connection-verify-button'));
    const button = screen.getByTestId('connection-verify-button');
    expect(button.getAttribute('aria-disabled')).toBe('true');
    await user.hover(button);
    expect(
      screen.queryByText(
        'This action requires the create permission. To request permission, contact your administrator.',
      ),
    ).toBeNull();

    navigate(
      '/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440002?project=test-project',
    );

    await waitFor(() => {
      expect(screen.getAllByText('object-store').length).toBeGreaterThan(0);
    });
    expect(screen.getByTestId('connection-verify-button').getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText('Verifying')).toBeNull();

    rejectVerification(new Error('stale verification failed'));
    await waitFor(() => {
      expect(screen.queryByText('stale verification failed')).toBeNull();
    });
  });

  it('disables edit while verification is pending', async () => {
    const user = userEvent.setup();
    let resolveVerification: () => void = () => undefined;
    const pendingVerification = new Promise<void>((resolve) => {
      resolveVerification = resolve;
    });
    mockVerifyConnection.mockImplementation(
      () => (_options, _namespace, _connectionId) => pendingVerification,
    );
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    renderDetails();
    await user.click(screen.getByTestId('connection-verify-button'));
    await user.click(screen.getByTestId('connection-actions-toggle'));
    const editItem = screen.getByRole('menuitem', { name: 'Edit' });
    expect(editItem.getAttribute('aria-disabled')).toBe('true');

    await user.hover(editItem);
    expect(screen.getByText('Wait for verification to finish before editing.')).toBeTruthy();

    await act(async () => {
      resolveVerification();
      await Promise.resolve();
    });
  });

  it('does not refresh a connection after the details page unmounts', async () => {
    const user = userEvent.setup();
    let resolveVerification: () => void = () => undefined;
    const pendingVerification = new Promise<void>((resolve) => {
      resolveVerification = resolve;
    });
    mockVerifyConnection.mockImplementation(
      () => (_options, _namespace, _connectionId) => pendingVerification,
    );
    mockUseConnection.mockReturnValue([connection, true, undefined, refresh]);

    const { unmount } = renderDetails();
    await user.click(screen.getByTestId('connection-verify-button'));
    unmount();

    resolveVerification();
    await Promise.resolve();

    expect(refresh).not.toHaveBeenCalled();
  });

  it('renders the not-found state for an unknown connection', () => {
    mockUseConnection.mockReturnValue([null, true, undefined, refresh]);

    renderDetails(
      '/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440009?project=test-project',
    );

    expect(screen.getByText('Connection not found')).toBeTruthy();
  });

  it('renders the not-found state when loading a connection returns HTTP 404', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue({
        status: 404,
        ok: false,
        text: () =>
          Promise.resolve(
            '{"error":{"code":"404","message":"the requested resource could not be found"}}',
          ),
      } as Response);
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    jest.isolateModules(() => {
      jest.doMock('react', () => React);
      jest.doMock('react-router-dom', () => ReactRouterDom);
      jest.doMock('~/app/hooks/useConnection', () =>
        jest.requireActual('~/app/hooks/useConnection'),
      );
      jest.doMock('~/app/api/dch', () => ({
        ...jest.requireActual<typeof import('~/app/api/dch')>('~/app/api/dch'),
        deleteConnection: jest.fn(),
        verifyConnection: jest.fn(),
      }));
      jest.doMock('~/app/hooks/useNamespaces', () => ({
        useNamespaces: () => [[{ name: 'test-project', displayName: 'Test Project' }]],
      }));

      const ActualConnectionDetails = jest.requireActual<{
        default: React.ComponentType;
      }>('~/app/pages/ConnectionDetails').default;
      const ActualTrackingProvider = jest.requireActual<
        typeof import('~/__tests__/unit/testUtils/TrackingProvider')
      >('~/__tests__/unit/testUtils/TrackingProvider').default;
      rtlRender(
        <MemoryRouter
          initialEntries={[
            '/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440009?project=test-project',
          ]}
        >
          <Routes>
            <Route
              path="/ai-hub/connections/connections/:connectionId"
              element={<ActualConnectionDetails />}
            />
          </Routes>
        </MemoryRouter>,
        {
          wrapper: ({ children }) => (
            <ActualTrackingProvider trackEvent={mockTrackEvent}>{children}</ActualTrackingProvider>
          ),
        },
      );
    });

    await waitFor(() => {
      expect(screen.getByText('Connection not found')).toBeTruthy();
    });
    expect(screen.queryByText('Unable to load connection')).toBeNull();
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('keeps verification pending until the refreshed connection arrives', async () => {
    const user = userEvent.setup();
    let resolveRefresh: (value: Connection) => void = () => undefined;
    const pendingRefresh = new Promise<Connection>((resolve) => {
      resolveRefresh = resolve;
    });
    const getConnectionRequest = jest
      .fn<ReturnType<typeof getConnection>>()
      .mockResolvedValueOnce(connection)
      .mockReturnValue(pendingRefresh);
    const verifyRequest = jest
      .fn<ReturnType<typeof verifyConnection>>()
      .mockResolvedValue(undefined);
    mockGetConnection.mockReturnValue(getConnectionRequest);
    mockVerifyConnection.mockReturnValue(verifyRequest);
    mockUseConnection.mockImplementation(useActualConnection);

    renderDetails();

    await user.click(await screen.findByTestId('connection-verify-button'));
    await waitFor(() => {
      expect(getConnectionRequest).toHaveBeenCalledTimes(2);
    });
    expect(verifyRequest).toHaveBeenCalledWith({}, 'test-project', connection.metadata.id);
    expect(screen.getByTestId('connection-status-label').textContent).toBe('Verifying');
    expect(screen.getByTestId('connection-verify-button').getAttribute('aria-disabled')).toBe(
      'true',
    );
    await user.click(screen.getByTestId('connection-verify-button'));
    expect(verifyRequest).toHaveBeenCalledTimes(1);
    expect(getConnectionRequest).toHaveBeenCalledTimes(2);

    await act(async () => {
      resolveRefresh({
        ...connection,
        status: {
          state: 'not_ready',
          message: 'Unable to reach the data source',
          updated_at: '2026-09-10T16:00:00Z',
        },
      });
      await pendingRefresh;
    });

    expect(screen.getByTestId('connection-status-label').textContent).toBe('Failed');
    expect(screen.getByTestId('connection-verify-button').getAttribute('aria-disabled')).toBeNull();
    expect(verifyRequest).toHaveBeenCalledTimes(1);
    expect(getConnectionRequest).toHaveBeenCalledTimes(2);
  });

  it('renders the load error state', () => {
    mockUseConnection.mockReturnValue([null, false, new Error('request failed'), refresh]);

    renderDetails();

    expect(screen.getByText('Unable to load connection')).toBeTruthy();
    expect(screen.getByText('request failed')).toBeTruthy();
  });

  it('redirects to connections when no project is selected', () => {
    renderDetails('/ai-hub/connections/connections/550e8400-e29b-41d4-a716-446655440001');

    expect(screen.getByTestId('connections-page')).toBeTruthy();
    expect(mockUseConnection).not.toHaveBeenCalled();
  });
});
