import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import ConnectionsTab from '~/app/pages/ConnectionsTab';
import TrackingProvider from '~/__tests__/unit/testUtils/TrackingProvider';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType';
import { useConnections } from '~/app/hooks/useConnections';
import { useConnectionTypes } from '~/app/hooks/useConnectionTypes';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { useConnectionCredentials } from '~/app/hooks/useConnectionCredentials';
import { useConnectionNameAvailability } from '~/app/hooks/useConnectionNameAvailability';
import { useCreateConnectionNamespaces } from '~/app/hooks/useCreateConnectionNamespaces';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { updateConnection } from '~/app/api/dch';
import type { Connection, NamespaceKind } from '~/app/types';

jest.mock('~/app/hooks/useConnections');
jest.mock('~/app/hooks/useConnectionTypes');
jest.mock('~/app/hooks/useConnectionAccess');
jest.mock('~/app/hooks/useConnectionCredentials');
jest.mock('~/app/hooks/useConnectionNameAvailability');
jest.mock('~/app/hooks/useCreateConnectionNamespaces');
jest.mock('~/app/hooks/useNamespaces');
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: jest.fn(), warning: jest.fn() }),
}));
jest.mock('~/app/api/dch', () => ({
  ...jest.requireActual<typeof import('~/app/api/dch')>('~/app/api/dch'),
  createConnection: jest.fn(),
  deleteConnection: jest.fn(),
  testCredentials: jest.fn(),
  updateConnection: jest.fn(),
  verifyConnection: jest.fn(),
}));

const typeId = '550e8400-e29b-41d4-a716-446655440003';
const connectionType = new ConnectionTypeInstance({
  metadata: { id: typeId, created_at: '2026-09-08T16:00:00Z', updated_at: '2026-09-08T16:00:00Z' },
  resource: {
    name: 'PostgreSQL',
    provider: 'postgresql',
    credentials_fields: [{ name: 'URI', label: 'URI', required: true, type: 'string' }],
  },
  status: { flight_ready: true },
});
const connection: Connection<ConnectionTypeInstance> = {
  metadata: { id: '550e8400-e29b-41d4-a716-446655440001', updated_at: '2026-09-07T16:00:00Z' },
  resource: {
    name: 'warehouse',
    description: 'Sales data warehouse',
    data_connection_type_id: typeId,
    data_connection_type: connectionType,
    format: 'tabular',
    credentials_ref: { secret: 'warehouse' },
    properties: { region: 'us-east-1' },
  },
  status: { state: 'ready', updated_at: '2026-09-08T16:00:00Z' },
};

describe('ConnectionsTab edit integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useConnections).mockReturnValue([[connection], true, undefined, jest.fn()]);
    jest.mocked(useConnectionTypes).mockReturnValue([[connectionType], true, undefined]);
    jest.mocked(useConnectionAccess).mockReturnValue({ isAllowed: true, loaded: true });
    jest
      .mocked(useConnectionCredentials)
      .mockReturnValue([{ URI: 'postgres://db' }, true, undefined]);
    jest
      .mocked(useConnectionNameAvailability)
      .mockReturnValue([{ available: true, conflicts_with: [] }, true, undefined]);
    jest
      .mocked(useCreateConnectionNamespaces)
      .mockImplementation((namespaces: NamespaceKind[]) => [namespaces, true, undefined]);
    jest.mocked(useNamespaces).mockReturnValue([[{ name: 'test-project' }], true, undefined]);
  });

  it('disables save for an unchanged edit opened from the table', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ConnectionsTab namespace="test-project" />
      </MemoryRouter>,
      {
        wrapper: ({ children }) => (
          <TrackingProvider trackEvent={jest.fn()}>{children}</TrackingProvider>
        ),
      },
    );

    await user.click(screen.getByRole('button', { name: 'Actions for warehouse' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('refreshes the list when the update fails', async () => {
    const refresh = jest.fn();
    jest.mocked(useConnections).mockReturnValue([[connection], true, undefined, refresh]);
    jest
      .mocked(updateConnection)
      .mockImplementation(() => () => Promise.reject(new Error('update failed')));
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <ConnectionsTab namespace="test-project" />
      </MemoryRouter>,
      {
        wrapper: ({ children }) => (
          <TrackingProvider trackEvent={jest.fn()}>{children}</TrackingProvider>
        ),
      },
    );

    await user.click(screen.getByRole('button', { name: 'Actions for warehouse' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    fireEvent.change(await screen.findByTestId('connection-description-input'), {
      target: { value: 'Updated description' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('gives the edit wizard the refreshed connection name after a rename commits', async () => {
    const user = userEvent.setup();
    const view = render(
      <MemoryRouter>
        <ConnectionsTab namespace="test-project" />
      </MemoryRouter>,
      {
        wrapper: ({ children }) => (
          <TrackingProvider trackEvent={jest.fn()}>{children}</TrackingProvider>
        ),
      },
    );

    await user.click(screen.getByRole('button', { name: 'Actions for warehouse' }));
    await user.click(screen.getByRole('menuitem', { name: 'Edit' }));
    fireEvent.change(await screen.findByTestId('connection-name-input'), {
      target: { value: 'warehouse-renamed' },
    });

    // A failed save committed the rename upstream and the list refreshed.
    jest
      .mocked(useConnections)
      .mockReturnValue([
        [{ ...connection, resource: { ...connection.resource, name: 'warehouse-renamed' } }],
        true,
        undefined,
        jest.fn(),
      ]);
    view.rerender(
      <MemoryRouter>
        <ConnectionsTab namespace="test-project" />
      </MemoryRouter>,
    );

    // The wizard now sees the connection's current name, so the form-name check is
    // treated as already-current and the availability check stays disabled.
    // ConnectionsTab also renders the create wizard, so check that the edit
    // wizard (check-secret-names=false) was invoked with the current name and the
    // check disabled rather than relying on the last call.
    expect(jest.mocked(useConnectionNameAvailability)).toHaveBeenCalledWith(
      'test-project',
      'warehouse-renamed',
      false,
      false,
    );
  });
});
