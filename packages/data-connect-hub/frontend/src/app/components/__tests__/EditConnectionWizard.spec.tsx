import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import EditConnectionWizard from '~/app/components/EditConnectionWizard';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType';
import TrackingProvider from '~/__tests__/unit/testUtils/TrackingProvider';
import { useConnectionTypes } from '~/app/hooks/useConnectionTypes';
import { useNamespaces } from '~/app/hooks/useNamespaces';
import { useCreateConnectionNamespaces } from '~/app/hooks/useCreateConnectionNamespaces';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { useConnectionNameAvailability } from '~/app/hooks/useConnectionNameAvailability';
import { useConnectionCredentials } from '~/app/hooks/useConnectionCredentials';
import { testCredentials } from '~/app/api/dch';
import type { Connection, NamespaceKind } from '~/app/types';

jest.mock('~/app/hooks/useConnectionTypes');
jest.mock('~/app/hooks/useNamespaces');
jest.mock('~/app/hooks/useCreateConnectionNamespaces');
jest.mock('~/app/hooks/useConnectionAccess');
jest.mock('~/app/hooks/useConnectionNameAvailability');
jest.mock('~/app/hooks/useConnectionCredentials');
const mockNotificationError = jest.fn();
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({ success: jest.fn(), error: mockNotificationError, warning: jest.fn() }),
}));
jest.mock('~/app/api/dch', () => ({
  testCredentials: jest.fn(),
}));

const mockUseConnectionTypes = jest.mocked(useConnectionTypes);
const mockUseNamespaces = jest.mocked(useNamespaces);
const mockUseCreateConnectionNamespaces = jest.mocked(useCreateConnectionNamespaces);
const mockUseConnectionAccess = jest.mocked(useConnectionAccess);
const mockUseConnectionNameAvailability = jest.mocked(useConnectionNameAvailability);
const mockUseConnectionCredentials = jest.mocked(useConnectionCredentials);
const mockTestCredentials = jest.mocked(testCredentials);

const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={jest.fn()}>{children}</TrackingProvider>
);
const render = (ui: React.ReactElement) =>
  rtlRender(<MemoryRouter>{ui}</MemoryRouter>, { wrapper: TrackingWrapper });

const connectionTypeId = '550e8400-e29b-41d4-a716-446655440003';

const connectionTypes = [
  new ConnectionTypeInstance({
    metadata: {
      id: connectionTypeId,
      created_at: '2026-09-08T16:00:00Z',
      updated_at: '2026-09-08T16:00:00Z',
    },
    resource: {
      name: 'PostgreSQL',
      provider: 'postgresql',
      credentials_fields: [{ name: 'URI', label: 'URI', required: true, type: 'string' }],
    },
    status: { flight_ready: true },
  }),
];

const connection: Connection = {
  metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
  resource: {
    name: 'warehouse',
    description: 'Sales data warehouse',
    data_connection_type_id: connectionTypeId,
    format: 'tabular',
    credentials_ref: { secret: 'warehouse' },
    properties: { region: 'us-east-1' },
  },
  status: { state: 'ready' },
};

describe('EditConnectionWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTestCredentials.mockImplementation(() => () => Promise.resolve());
    mockUseConnectionTypes.mockReturnValue([connectionTypes, true, undefined]);
    mockUseNamespaces.mockReturnValue([[{ name: 'test-project' }], true, undefined]);
    mockUseCreateConnectionNamespaces.mockImplementation((namespaces: NamespaceKind[]) => [
      namespaces,
      true,
      undefined,
    ]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: true, loaded: true });
    mockUseConnectionNameAvailability.mockReturnValue([
      { available: true, conflicts_with: [] },
      true,
      undefined,
    ]);
    mockUseConnectionCredentials.mockReturnValue([{ URI: 'postgres://db' }, true, undefined]);
  });

  it('hides the connection type step and locks the project', async () => {
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Connection type' })).toBeNull();
    expect(screen.queryByTestId('connection-project-select')).toBeNull();
    expect(screen.getByTestId('connection-project-value').textContent).toBe('test-project');
    expect((screen.getByTestId('connection-name-input') as HTMLInputElement).value).toBe(
      'warehouse',
    );
    expect(mockUseConnectionNameAvailability).toHaveBeenCalledWith(
      'test-project',
      'warehouse',
      false,
      false,
    );
  });

  it('disables save when there are no changes', async () => {
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps save disabled when the connection refreshes with different properties', async () => {
    const user = userEvent.setup();
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);

    // A background refresh replaces the connection (same id) with different
    // properties while the wizard is open; that must not count as a user edit.
    view.rerender(
      <MemoryRouter>
        <EditConnectionWizard
          isOpen
          namespace="test-project"
          connection={{
            ...connection,
            resource: {
              ...connection.resource,
              properties: { region: 'us-east-1', bucket: 'refreshed' },
            },
          }}
          onClose={jest.fn()}
        />
      </MemoryRouter>,
    );

    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('skips name checking when a refresh changes the connection name but the form name is unchanged', async () => {
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    // A failed save refreshed the connection under a new name while the form still
    // shows the opening name (the session baseline), so no rename happened here.
    view.rerender(
      <MemoryRouter>
        <EditConnectionWizard
          isOpen
          namespace="test-project"
          connection={{
            ...connection,
            resource: { ...connection.resource, name: 'renamed-upstream' },
          }}
          onClose={jest.fn()}
        />
      </MemoryRouter>,
    );

    expect(mockUseConnectionNameAvailability).toHaveBeenLastCalledWith(
      'test-project',
      'warehouse',
      false,
      false,
    );
  });

  it('skips name checking when the form name matches the already-renamed connection', async () => {
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    fireEvent.change(await screen.findByTestId('connection-name-input'), {
      target: { value: 'warehouse-renamed' },
    });

    // The failed save already renamed the connection upstream; the form now matches
    // the connection's current name, so it is not a rename and must not be checked.
    view.rerender(
      <MemoryRouter>
        <EditConnectionWizard
          isOpen
          namespace="test-project"
          connection={{
            ...connection,
            resource: { ...connection.resource, name: 'warehouse-renamed' },
          }}
          onClose={jest.fn()}
        />
      </MemoryRouter>,
    );

    expect(mockUseConnectionNameAvailability).toHaveBeenLastCalledWith(
      'test-project',
      'warehouse-renamed',
      false,
      false,
    );
  });

  it('describes name conflicts as connection-only in edit mode', async () => {
    mockUseConnectionNameAvailability.mockReturnValue([
      { available: false, conflicts_with: ['connection'] },
      true,
      undefined,
    ]);
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    fireEvent.change(await screen.findByTestId('connection-name-input'), {
      target: { value: 'existing-connection' },
    });

    expect(
      await screen.findByText(
        'A connection with this name already exists in this project. Choose a different name.',
      ),
    ).toBeTruthy();
    expect(
      screen.queryByText(
        'A connection or secret with this name already exists in this project. Choose a different name.',
      ),
    ).toBeNull();
  });

  it('prefills credentials from the referenced secret and saves changes', async () => {
    const user = userEvent.setup();
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    const onClose = jest.fn();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={onClose}
        onUpdate={onUpdate}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Configuration' })).toBeTruthy();
    const uriInput = screen.getByTestId('credential-URI') as HTMLInputElement;
    expect(uriInput.value).toBe('postgres://db');
    fireEvent.change(uriInput, { target: { value: 'postgres://new' } });
    expect(uriInput.value).toBe('postgres://new');

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();

    const saveButton = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    await user.click(saveButton);

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(
        {
          credentials: { URI: 'postgres://new' },
        },
        'test-project',
        connection.metadata.id,
      ),
    );
    expect(onClose).toHaveBeenCalledWith('updated');
  });

  it('does not write creation defaults for absent credentials when editing another credential', async () => {
    const typeWithOptionalDefault = new ConnectionTypeInstance({
      metadata: {
        id: connectionTypeId,
        created_at: '2026-09-08T16:00:00Z',
        updated_at: '2026-09-08T16:00:00Z',
      },
      resource: {
        name: 'PostgreSQL',
        provider: 'postgresql',
        credentials_fields: [
          { name: 'URI', label: 'URI', required: true, type: 'string' },
          {
            name: 'SSL_MODE',
            label: 'SSL mode',
            required: false,
            type: 'string',
            default_value: 'require',
          },
        ],
      },
      status: { flight_ready: true },
    });
    mockUseConnectionTypes.mockReturnValue([[typeWithOptionalDefault], true, undefined]);
    // The stored Secret has no SSL_MODE, so the injected default must not be written
    // back when the user only rotates another credential.
    mockUseConnectionCredentials.mockReturnValue([{ URI: 'postgres://db' }, true, undefined]);

    const user = userEvent.setup();
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    fireEvent.change(await screen.findByTestId('credential-URI'), {
      target: { value: 'postgres://new' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    const saveButton = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    await waitFor(() => expect(saveButton.disabled).toBe(false));
    await user.click(saveButton);

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(
        { credentials: { URI: 'postgres://new' } },
        'test-project',
        connection.metadata.id,
      ),
    );
  });

  it('sends null when the description is cleared', async () => {
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    fireEvent.change(await screen.findByTestId('connection-description-input'), {
      target: { value: '' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(
        { description: null },
        'test-project',
        connection.metadata.id,
      ),
    );
  });

  it('resends credentials after a failed credential submit', async () => {
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    onUpdate.mockImplementationOnce(() => Promise.reject(new Error('update failed')));
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    const uriInput = (await screen.findByTestId('credential-URI')) as HTMLInputElement;
    fireEvent.change(uriInput, { target: { value: 'postgres://new' } });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByTestId('credential-URI'), {
      target: { value: 'postgres://db' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const saveButton = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
    await user.click(saveButton);

    await waitFor(() =>
      expect(onUpdate).toHaveBeenLastCalledWith(
        { credentials: { URI: 'postgres://db' } },
        'test-project',
        connection.metadata.id,
      ),
    );
  });

  it('resends previously submitted metadata after a failed edit', async () => {
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    onUpdate.mockImplementationOnce(() => Promise.reject(new Error('update failed')));
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    fireEvent.change(await screen.findByTestId('connection-property-value-1'), {
      target: { value: 'us-west-2' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    fireEvent.change(await screen.findByTestId('credential-URI'), {
      target: { value: 'postgres://new' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onUpdate).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect((screen.getByRole('button', { name: 'Back' }) as HTMLButtonElement).disabled).toBe(
        false,
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByTestId('credential-URI'), {
      target: { value: 'postgres://db' },
    });
    await user.click(screen.getByRole('button', { name: 'Back' }));
    fireEvent.change(screen.getByTestId('connection-property-value-1'), {
      target: { value: 'us-east-1' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onUpdate).toHaveBeenLastCalledWith(
        expect.objectContaining({
          properties: { region: 'us-east-1' },
          credentials: { URI: 'postgres://db' },
        }),
        'test-project',
        connection.metadata.id,
      ),
    );
  });

  it('blocks edit when a required field with a default is missing from the secret', async () => {
    mockUseConnectionCredentials.mockReturnValue([{}, true, undefined]);
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          metadata: {
            id: connectionTypeId,
            created_at: '2026-09-08T16:00:00Z',
            updated_at: '2026-09-08T16:00:00Z',
          },
          resource: {
            name: 'PostgreSQL',
            provider: 'postgresql',
            credentials_fields: [
              {
                name: 'URI',
                label: 'URI',
                required: true,
                type: 'string',
                default_value: 'postgres://default',
              },
            ],
          },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));

    // Edit brings in the stored secret as-is (no default injection), so the
    // missing required field keeps the configuration step from advancing.
    expect(await screen.findByRole('heading', { name: 'Configuration' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('does not send credentials on a metadata-only edit', async () => {
    mockUseConnectionCredentials.mockReturnValue([{ URI: 'postgres://db' }, true, undefined]);
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          metadata: {
            id: connectionTypeId,
            created_at: '2026-09-08T16:00:00Z',
            updated_at: '2026-09-08T16:00:00Z',
          },
          resource: {
            name: 'PostgreSQL',
            provider: 'postgresql',
            credentials_fields: [
              {
                name: 'URI',
                label: 'URI',
                required: true,
                type: 'string',
                default_value: 'postgres://default',
              },
            ],
          },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    const onUpdate = jest.fn(() => Promise.resolve(connection));
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
        onUpdate={onUpdate}
      />,
    );

    fireEvent.change(await screen.findByTestId('connection-description-input'), {
      target: { value: 'Updated description' },
    });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Save' }));

    await waitFor(() =>
      expect(onUpdate).toHaveBeenCalledWith(
        {
          description: 'Updated description',
        },
        'test-project',
        connection.metadata.id,
      ),
    );
  });

  it('keeps save disabled with multiple available connection types', async () => {
    mockUseConnectionTypes.mockReturnValue([
      [
        connectionTypes[0],
        new ConnectionTypeInstance({
          metadata: {
            id: '550e8400-e29b-41d4-a716-446655440099',
            created_at: '2026-09-08T16:00:00Z',
            updated_at: '2026-09-08T16:00:00Z',
          },
          resource: { name: 'S3', provider: 's3', credentials_fields: [] },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps save disabled after connection types load asynchronously', async () => {
    mockUseConnectionTypes.mockReturnValue([[], false, undefined]);
    const user = userEvent.setup();
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    mockUseConnectionTypes.mockReturnValue([connectionTypes, true, undefined]);
    view.rerender(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps a missing required field blocking edit after async types load', async () => {
    mockUseConnectionCredentials.mockReturnValue([{}, true, undefined]);
    mockUseConnectionTypes.mockReturnValue([[], false, undefined]);
    const user = userEvent.setup();
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          metadata: {
            id: connectionTypeId,
            created_at: '2026-09-08T16:00:00Z',
            updated_at: '2026-09-08T16:00:00Z',
          },
          resource: {
            name: 'PostgreSQL',
            provider: 'postgresql',
            credentials_fields: [
              {
                name: 'URI',
                label: 'URI',
                required: true,
                type: 'string',
                default_value: 'postgres://default',
              },
            ],
          },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    view.rerender(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));

    // No defaults are injected on edit, so the missing required field keeps the
    // configuration step from advancing even after the type loads.
    expect(await screen.findByRole('heading', { name: 'Configuration' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('keeps save disabled when property key order changes after opening', async () => {
    const firstConnection: Connection = {
      ...connection,
      resource: {
        ...connection.resource,
        properties: { region: 'us-east-1', zone: 'a' },
      },
    };
    const reorderedConnection: Connection = {
      ...connection,
      resource: {
        ...connection.resource,
        properties: { zone: 'a', region: 'us-east-1' },
      },
    };
    const user = userEvent.setup();
    const view = render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={firstConnection}
        onClose={jest.fn()}
      />,
    );

    view.rerender(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={reorderedConnection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('keeps save disabled for the reported connection and credential shape', async () => {
    const reportedTypeId = '4824b55b-76b5-4b99-a5bd-bc31e96164fb';
    const reportedConnection: Connection = {
      metadata: {
        id: '22accf60-bbbf-4780-a846-be23ba32f22c',
        tenant_id: 'matthomp',
        created_at: '2026-12-08T18:12:47Z',
        updated_at: '2026-12-08T18:32:37Z',
      },
      resource: {
        name: 'test-edit-2',
        data_connection_type_id: reportedTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'test-edit' },
        properties: {},
      },
      status: {
        state: 'ingestion_not_ready',
        message: 'Connection check failed',
        updated_at: '2026-12-08T18:32:37Z',
      },
    };
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          metadata: {
            id: reportedTypeId,
            created_at: '2026-12-08T18:12:47Z',
            updated_at: '2026-12-08T18:12:47Z',
          },
          resource: {
            name: 'Reported type',
            provider: 'reported',
            credentials_fields: [
              { name: 'PASSWORD', label: 'Password', required: true, type: 'string' },
              { name: 'TOKEN', label: 'Token', required: false, type: 'string' },
              { name: 'URI', label: 'URI', required: true, type: 'string' },
              { name: 'USERNAME', label: 'Username', required: true, type: 'string' },
            ],
          },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    mockUseConnectionCredentials.mockReturnValue([
      {
        PASSWORD: 'password',
        TOKEN: '',
        URI: 'https://www.google.com',
        USERNAME: 'admin',
      },
      true,
      undefined,
    ]);
    const user = userEvent.setup();
    render(
      <EditConnectionWizard
        isOpen
        namespace="matthomp"
        connection={reportedConnection}
        onClose={jest.fn()}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Next' }));
    await user.click(await screen.findByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('shows an unavailable type error instead of auto-selecting another type', async () => {
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          metadata: {
            id: '550e8400-e29b-41d4-a716-446655440099',
            created_at: '2026-09-08T16:00:00Z',
            updated_at: '2026-09-08T16:00:00Z',
          },
          resource: {
            name: 'Unrelated type',
            provider: 'unrelated',
            credentials_fields: [
              {
                name: 'URI',
                label: 'URI',
                required: true,
                type: 'string',
                default_value: 'unrelated://default',
              },
            ],
          },
          status: { flight_ready: true },
        }),
      ],
      true,
      undefined,
    ]);
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    expect(await screen.findByTestId('connection-type-unavailable-alert')).toBeTruthy();
    expect(screen.queryByTestId('credential-URI')).toBeNull();
    expect((screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('notifies when connection types fail to load', () => {
    mockUseConnectionTypes.mockReturnValue([[], false, new Error('type failure')]);
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Unable to load connection types',
      'type failure',
    );
  });

  it('shows a loading state until credentials are available', () => {
    mockUseConnectionCredentials.mockReturnValue([null, false, undefined]);
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    expect(screen.getByTestId('edit-connection-wizard-loading')).toBeTruthy();
  });

  it('shows an error when credentials cannot be loaded', () => {
    mockUseConnectionCredentials.mockReturnValue([
      null,
      true,
      new Error('Unable to load connection credentials'),
    ]);
    render(
      <EditConnectionWizard
        isOpen
        namespace="test-project"
        connection={connection}
        onClose={jest.fn()}
      />,
    );

    expect(screen.getAllByText('Unable to load connection credentials').length).toBeGreaterThan(0);
  });
});
