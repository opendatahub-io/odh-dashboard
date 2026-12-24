import React from 'react';
import '@testing-library/jest-dom';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { getInstance, loadRemote } from '@module-federation/runtime';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import EmbeddableConnectionSelector from '~/app/components/EmbeddableConnectionSelector/EmbeddableConnectionSelector';
import EmbeddableConnectionSelectorRemote from '~/app/components/EmbeddableConnectionSelector/EmbeddableConnectionSelectorRemote';
import type { DchConnection, EmbeddableConnectionSelectorProps } from '~/types';

jest.mock('@module-federation/runtime', () => ({
  getInstance: jest.fn(),
  init: jest.fn(),
  registerRemotes: jest.fn(),
  loadRemote: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  SupportedArea: { PLUGIN_DATA_CONNECT_HUB: 'plugin-data-connect-hub' },
  useIsAreaAvailable: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/host-api', () => ({
  useAccessReview: jest.fn(),
}));

const mockUseIsAreaAvailable = jest.mocked(useIsAreaAvailable);
const mockUseAccessReview = jest.mocked(useAccessReview);
const mockLoadRemote = jest.mocked(loadRemote);
const originalFetch = global.fetch;

const mockConnection = (id: string, name: string): DchConnection => ({
  metadata: { id },
  resource: {
    name,
    data_connection_type_id: 's3',
    format: 'binary',
    credentials_ref: { secret: id },
  },
  status: { state: 'ready' },
});

const mockConnectionsResponse = (connections: DchConnection[]): Response =>
  ({ ok: true, status: 200, text: async () => JSON.stringify({ data: connections }) }) as Response;

const openMenu = async () => {
  await userEvent.setup().click(await screen.findByTestId('connection-selector-toggle'));
};

const NamespaceSensitiveSelector: React.FC<EmbeddableConnectionSelectorProps> = (props) => {
  if (props.namespace === 'first-project') {
    throw new Error('Selector failed in first-project');
  }
  return <EmbeddableConnectionSelectorRemote {...props} />;
};

describe('EmbeddableConnectionSelector', () => {
  let connections: DchConnection[];
  let fetchMock: jest.MockedFunction<typeof fetch>;

  beforeEach(() => {
    jest.clearAllMocks();
    connections = [mockConnection('warehouse', 'Warehouse'), mockConnection('images', 'Images')];
    mockUseIsAreaAvailable.mockReturnValue({
      status: true,
      devFlags: null,
      featureFlags: null,
      reliantAreas: null,
      requiredCapabilities: null,
      requiredComponents: null,
    });
    mockUseAccessReview.mockReturnValue([true, true]);
    jest.mocked(getInstance).mockReturnValue(null);
    mockLoadRemote.mockResolvedValue({ default: EmbeddableConnectionSelectorRemote });
    fetchMock = jest
      .fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>()
      .mockImplementation(async (url) =>
        String(url).endsWith('/healthcheck/backend')
          ? ({ status: 204 } as Response)
          : mockConnectionsResponse(connections),
      );
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
  });

  it('should load the federated selector and fetch connections for the host namespace', async () => {
    const onAvailabilityChange = jest.fn();
    render(
      <EmbeddableConnectionSelector
        namespace="test-project"
        onAvailabilityChange={onAvailabilityChange}
      />,
    );

    await openMenu();
    expect(await screen.findByTestId('connection-selector-item-warehouse')).toHaveTextContent(
      'Warehouse',
    );
    expect(screen.getByTestId('connection-selector-search')).toBeInTheDocument();
    expect(mockLoadRemote).toHaveBeenCalledWith('dataConnectHub/EmbeddableConnectionSelector');
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connections?namespace=test-project',
      expect.objectContaining({ method: 'GET' }),
    );
    expect(mockUseAccessReview).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: 'test-project',
        verb: 'get',
        resource: 'data-connections',
      }),
      true,
    );
    expect(onAvailabilityChange).toHaveBeenLastCalledWith({ status: 'available' });
  });

  it('should filter names locally without case sensitivity and clear the search', async () => {
    const user = userEvent.setup();
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    await openMenu();
    await screen.findByTestId('connection-selector-item-warehouse');
    const requests = fetchMock.mock.calls.length;

    await user.type(
      within(screen.getByTestId('connection-selector-search')).getByRole('textbox'),
      'WARE',
    );
    expect(screen.getByTestId('connection-selector-item-warehouse')).toBeInTheDocument();
    expect(screen.queryByTestId('connection-selector-item-images')).not.toBeInTheDocument();
    await user.clear(within(screen.getByTestId('connection-selector-search')).getByRole('textbox'));
    await user.type(
      within(screen.getByTestId('connection-selector-search')).getByRole('textbox'),
      'missing',
    );
    expect(screen.getByText('No connections found')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Reset' }));
    expect(screen.getByTestId('connection-selector-item-images')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(requests);
  });

  it('should report the selected connection and namespace and mark controlled selection', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(
      <EmbeddableConnectionSelectorRemote
        namespace="test-project"
        selectedConnectionId="images"
        onSelect={onSelect}
      />,
    );
    await openMenu();
    const item = within(await screen.findByTestId('connection-selector-item-images')).getByRole(
      'option',
    );
    expect(item).toHaveAttribute('aria-selected', 'true');
    await user.click(item);
    expect(onSelect).toHaveBeenCalledWith(connections[1], 'test-project');
    expect(screen.getByTestId('connection-selector-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByTestId('connection-selector-toggle')).toHaveFocus();
  });

  it('should support keyboard selection', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" onSelect={onSelect} />);
    await openMenu();
    const item = within(await screen.findByTestId('connection-selector-item-warehouse')).getByRole(
      'option',
    );
    item.focus();
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith(connections[1], 'test-project');
  });

  it('should show an empty state', async () => {
    connections = [];
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    await openMenu();
    expect(await screen.findByText('No connections available')).toBeInTheDocument();
  });

  it('should show connection request failures with the search still visible', async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/healthcheck/backend')
        ? ({ status: 204 } as Response)
        : ({ ok: false, status: 503, text: async () => 'Service unavailable' } as Response),
    );
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    await openMenu();
    expect(await screen.findByText('Unable to load connections')).toBeInTheDocument();
    expect(screen.getByText('Service unavailable')).toBeInTheDocument();
    expect(screen.getByTestId('connection-selector-search')).toBeInTheDocument();
  });

  it('should keep search visible while connections are loading', async () => {
    fetchMock.mockImplementation(async (url) =>
      String(url).endsWith('/healthcheck/backend')
        ? ({ status: 204 } as Response)
        : new Promise<Response>(() => undefined),
    );
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    await openMenu();
    expect(await screen.findByTestId('connection-selector-search')).toBeInTheDocument();
    expect(screen.getByLabelText('Loading connections')).toBeInTheDocument();
  });

  it('should reset search and remove the previous connections when the namespace changes', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<EmbeddableConnectionSelectorRemote namespace="first-project" />);
    await openMenu();
    await screen.findByTestId('connection-selector-item-warehouse');
    await user.type(
      within(screen.getByTestId('connection-selector-search')).getByRole('textbox'),
      'ware',
    );
    connections = [mockConnection('new', 'New project connection')];

    rerender(<EmbeddableConnectionSelectorRemote namespace="second-project" />);
    await openMenu();
    expect(screen.queryByTestId('connection-selector-item-warehouse')).not.toBeInTheDocument();
    expect(await screen.findByTestId('connection-selector-item-new')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('connection-selector-search')).getByRole('textbox'),
    ).toHaveValue('');
    expect(fetchMock).toHaveBeenLastCalledWith(
      '/data-connect-hub/api/v1/connections?namespace=second-project',
      expect.objectContaining({ method: 'GET' }),
    );
  });

  it('should start collapsed and open only after the user clicks the toggle', async () => {
    render(<EmbeddableConnectionSelector namespace="test-project" />);
    const toggle = await screen.findByTestId('connection-selector-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('connection-selector-search')).not.toBeInTheDocument();
    await openMenu();
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(await screen.findByTestId('connection-selector-search')).toBeInTheDocument();
  });

  it('should focus search on opening and navigate from search to options', async () => {
    const user = userEvent.setup();
    const onSelect = jest.fn();
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" onSelect={onSelect} />);
    const toggle = await screen.findByTestId('connection-selector-toggle');
    toggle.focus();
    await user.keyboard('{Enter}');

    expect(screen.getByRole('textbox', { name: 'Search connections' })).toHaveFocus();
    await screen.findByTestId('connection-selector-item-warehouse');
    await user.keyboard('{ArrowDown}{Enter}');
    expect(onSelect).toHaveBeenCalledWith(connections[0], 'test-project');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });

  it.each(['Escape', 'Tab'])(
    'should close on %s and clear search before reopening',
    async (key) => {
      const user = userEvent.setup();
      render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
      await openMenu();
      await user.type(screen.getByRole('textbox', { name: 'Search connections' }), 'ware');
      await user.keyboard(`{${key}}`);

      expect(screen.getByTestId('connection-selector-toggle')).toHaveAttribute(
        'aria-expanded',
        'false',
      );
      await openMenu();
      expect(screen.getByRole('textbox', { name: 'Search connections' })).toHaveValue('');
      expect(screen.getByTestId('connection-selector-item-images')).toBeInTheDocument();
    },
  );

  it('should close when clicking outside or clicking the toggle again', async () => {
    const user = userEvent.setup();
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    await openMenu();
    await user.click(document.body);
    expect(screen.getByTestId('connection-selector-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );

    await openMenu();
    await user.click(screen.getByTestId('connection-selector-toggle'));
    expect(screen.getByTestId('connection-selector-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
  });

  it('should prompt for a project and stay checking when the namespace is empty and the remote loads', async () => {
    const onAvailabilityChange = jest.fn();
    render(
      <EmbeddableConnectionSelector namespace="" onAvailabilityChange={onAvailabilityChange} />,
    );
    expect(await screen.findByText('Select a project to view connections')).toBeInTheDocument();
    expect(onAvailabilityChange).toHaveBeenLastCalledWith({ status: 'checking' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['test-project', ''])(
    'should report a disabled feature for namespace "%s" without loading the remote',
    async (namespace) => {
      mockUseIsAreaAvailable.mockReturnValue({
        ...mockUseIsAreaAvailable(SupportedArea.PLUGIN_DATA_CONNECT_HUB),
        status: false,
      });
      const onAvailabilityChange = jest.fn();
      render(
        <EmbeddableConnectionSelector
          namespace={namespace}
          onAvailabilityChange={onAvailabilityChange}
        />,
      );
      expect(await screen.findByTestId('connection-selector-unavailable')).toBeInTheDocument();
      expect(screen.queryByText('Select a project to view connections')).not.toBeInTheDocument();
      expect(onAvailabilityChange).toHaveBeenLastCalledWith({
        status: 'unavailable',
        reason: 'feature-flag',
      });
      expect(mockLoadRemote).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('should wait for access checks before fetching', () => {
    mockUseAccessReview.mockReturnValue([false, false]);
    render(<EmbeddableConnectionSelectorRemote namespace="test-project" />);
    expect(screen.getByLabelText('Loading connection selector')).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('should report missing permissions and not fetch', () => {
    mockUseAccessReview.mockReturnValue([false, true]);
    const onAvailabilityChange = jest.fn();
    render(
      <EmbeddableConnectionSelectorRemote
        namespace="test-project"
        onAvailabilityChange={onAvailabilityChange}
      />,
    );
    expect(screen.getByTestId('connection-selector-unavailable')).toBeInTheDocument();
    expect(onAvailabilityChange).toHaveBeenLastCalledWith({
      status: 'unavailable',
      reason: 'permissions',
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([500, 200])('should report backend health status %s as unavailable', async (status) => {
    fetchMock.mockResolvedValue({ status } as Response);
    const onAvailabilityChange = jest.fn();
    render(
      <EmbeddableConnectionSelectorRemote
        namespace="test-project"
        onAvailabilityChange={onAvailabilityChange}
      />,
    );
    expect(await screen.findByTestId('connection-selector-unavailable')).toBeInTheDocument();
    expect(onAvailabilityChange).toHaveBeenLastCalledWith({
      status: 'unavailable',
      reason: 'backend',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each(['test-project', ''])(
    'should use the host fallback when the remote fails for namespace "%s"',
    async (namespace) => {
      mockLoadRemote.mockRejectedValue(new Error('Remote unavailable'));
      const onAvailabilityChange = jest.fn();
      render(
        <EmbeddableConnectionSelector
          namespace={namespace}
          unavailableFallback={<span>Choose a different connection source</span>}
          onAvailabilityChange={onAvailabilityChange}
        />,
      );
      expect(await screen.findByText('Choose a different connection source')).toBeInTheDocument();
      expect(screen.queryByText('Select a project to view connections')).not.toBeInTheDocument();
      expect(onAvailabilityChange).toHaveBeenLastCalledWith({
        status: 'unavailable',
        reason: 'remote',
      });
    },
  );

  it('should recover from a remote render error when switching namespaces without reloading the module', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockLoadRemote.mockResolvedValue({ default: NamespaceSensitiveSelector });
    const onAvailabilityChange = jest.fn();

    try {
      const { rerender } = render(
        <EmbeddableConnectionSelector
          namespace="first-project"
          onAvailabilityChange={onAvailabilityChange}
        />,
      );
      expect(await screen.findByTestId('connection-selector-unavailable')).toBeInTheDocument();
      expect(onAvailabilityChange).toHaveBeenLastCalledWith({
        status: 'unavailable',
        reason: 'remote',
      });

      rerender(
        <EmbeddableConnectionSelector
          namespace="second-project"
          onAvailabilityChange={onAvailabilityChange}
        />,
      );
      await openMenu();
      expect(await screen.findByTestId('connection-selector-item-warehouse')).toBeInTheDocument();
      expect(screen.queryByTestId('connection-selector-unavailable')).not.toBeInTheDocument();
      expect(onAvailabilityChange).toHaveBeenLastCalledWith({ status: 'available' });
      expect(mockLoadRemote).toHaveBeenCalledTimes(1);
      expect(fetchMock).toHaveBeenCalledWith(
        '/data-connect-hub/api/v1/connections?namespace=second-project',
        expect.objectContaining({ method: 'GET' }),
      );
    } finally {
      consoleError.mockRestore();
    }
  });

  it('should discard pending connection data after switching projects', async () => {
    let resolveConnections: (response: Response) => void = () => undefined;
    fetchMock.mockImplementation(async (url) => {
      if (String(url).endsWith('/healthcheck/backend')) {
        return { status: 204 } as Response;
      }
      if (String(url).includes('namespace=first-project')) {
        return new Promise<Response>((resolve) => {
          resolveConnections = resolve;
        });
      }
      return mockConnectionsResponse([mockConnection('new', 'New connection')]);
    });
    const { rerender } = render(<EmbeddableConnectionSelectorRemote namespace="first-project" />);
    await openMenu();
    await screen.findByTestId('connection-selector-search');
    rerender(<EmbeddableConnectionSelectorRemote namespace="second-project" />);
    await openMenu();
    await screen.findByTestId('connection-selector-item-new');
    await act(async () => resolveConnections(mockConnectionsResponse(connections)));
    await waitFor(() => {
      expect(screen.queryByTestId('connection-selector-item-warehouse')).not.toBeInTheDocument();
      expect(screen.getByTestId('connection-selector-item-new')).toBeInTheDocument();
    });
  });
});
