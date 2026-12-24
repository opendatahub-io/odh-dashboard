import React from 'react';
import { MemoryRouter } from 'react-router-dom';
import {
  act,
  fireEvent,
  render as rtlRender,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import CreateConnectionWizard, {
  arePropertyRowsEqual,
  getPropertyErrors,
} from '~/app/components/CreateConnectionWizard/CreateConnectionWizard';
import { ConnectionTypeInstance } from '~/app/components/ConnectionType.tsx';
import TrackingProvider from '~/__tests__/unit/testUtils/TrackingProvider';
import { useConnectionTypes } from '~/app/hooks/useConnectionTypes';
import { useCreateConnectionNamespaces } from '~/app/hooks/useCreateConnectionNamespaces';
import { useConnectionAccess } from '~/app/hooks/useConnectionAccess';
import { useConnectionNameAvailability } from '~/app/hooks/useConnectionNameAvailability';
import { testCredentials } from '~/app/api/dch';
import type { Connection, CreateConnectionRequest } from '~/app/types';

jest.mock('~/app/hooks/useConnectionTypes');
jest.mock('~/app/hooks/useCreateConnectionNamespaces');
jest.mock('~/app/hooks/useConnectionAccess');
jest.mock('~/app/hooks/useConnectionNameAvailability');
const mockNotificationSuccess = jest.fn();
const mockNotificationError = jest.fn();
const mockNotificationWarning = jest.fn();
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    success: mockNotificationSuccess,
    error: mockNotificationError,
    warning: mockNotificationWarning,
  }),
}));
jest.mock('~/app/api/dch', () => ({
  testCredentials: jest.fn(),
}));

const mockUseConnectionTypes = jest.mocked(useConnectionTypes);
const mockUseCreateConnectionNamespaces = jest.mocked(useCreateConnectionNamespaces);
const mockUseConnectionAccess = jest.mocked(useConnectionAccess);
const mockUseConnectionNameAvailability = jest.mocked(useConnectionNameAvailability);
const mockTestCredentials = jest.mocked(testCredentials);
const mockTrackEvent = jest.fn();
const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={mockTrackEvent}>{children}</TrackingProvider>
);
const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: TrackingWrapper });
const postgresqlConnectionTypeId = '550e8400-e29b-41d4-a716-446655440003';
const ociConnectionTypeId = '550e8400-e29b-41d4-a716-446655440005';
const unknownConnectionTypeId = '550e8400-e29b-41d4-a716-446655440009';

const connectionTypes = [
  new ConnectionTypeInstance({
    metadata: {
      id: postgresqlConnectionTypeId,
      created_at: '2026-09-08T16:00:00Z',
      updated_at: '2026-09-08T16:00:00Z',
    },
    resource: {
      name: 'PostgreSQL',
      provider: 'postgresql',
      credentials_fields: [
        { name: 'URI', label: 'URI', required: true, type: 'string', sensitive: true },
      ],
    },
    status: { flight_ready: true },
  }),
  new ConnectionTypeInstance({
    metadata: {
      id: ociConnectionTypeId,
      created_at: '2026-09-08T16:00:00Z',
      updated_at: '2026-09-08T16:00:00Z',
    },
    resource: { name: 'OCI', provider: 'oci', credentials_fields: [] },
    status: { flight_ready: false },
  }),
];

describe('CreateConnectionWizard', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTestCredentials.mockImplementation(() => () => Promise.resolve());
    mockUseConnectionTypes.mockReturnValue([connectionTypes, true, undefined]);
    mockUseCreateConnectionNamespaces.mockImplementation(() => [
      [{ name: 'test-project' }],
      true,
      undefined,
      [],
    ]);
    mockUseConnectionAccess.mockReturnValue({ isAllowed: true, loaded: true });
    mockUseConnectionNameAvailability.mockReturnValue([
      { available: true, conflicts_with: [] },
      true,
      undefined,
    ]);
  });

  it('rejects duplicate normalized and whitespace-only property keys', () => {
    expect(
      getPropertyErrors([
        { id: 1, key: ' key ', value: 'one' },
        { id: 2, key: 'key', value: 'two' },
        { id: 3, key: '   ', value: 'three' },
      ]),
    ).toEqual({ 1: 'Key must be unique.', 2: 'Key must be unique.', 3: 'Key is required.' });
  });

  it('compares property rows without depending on order', () => {
    expect(
      arePropertyRowsEqual(
        [
          { id: 2, key: 'b', value: '2' },
          { id: 1, key: 'a', value: '1' },
        ],
        [
          { id: 1, key: 'a', value: '1' },
          { id: 2, key: 'b', value: '2' },
        ],
      ),
    ).toBe(true);
    expect(
      arePropertyRowsEqual(
        [{ id: 1, key: 'a', value: 'changed' }],
        [{ id: 1, key: 'a', value: '1' }],
      ),
    ).toBe(false);
  });

  it('ignores surrounding whitespace in property keys when comparing rows', () => {
    expect(
      arePropertyRowsEqual(
        [{ id: 1, key: 'region ', value: 'us-east-1' }],
        [{ id: 1, key: 'region', value: 'us-east-1' }],
      ),
    ).toBe(true);
  });

  it('loads connection types only when the wizard is open', () => {
    const { rerender } = render(
      <CreateConnectionWizard isOpen={false} namespace="test-project" onClose={jest.fn()} />,
    );

    expect(mockUseConnectionTypes).toHaveBeenCalledWith('test-project', false);

    rerender(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    expect(mockUseConnectionTypes).toHaveBeenCalledWith('test-project', true);
  });

  it('should start at connection details when an initial connection type is selected', async () => {
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.getByTestId('connection-project-select').textContent).toContain('test-project');
    expect((screen.getByTestId('connection-name-input') as HTMLInputElement).value).toBe('');
  });

  it('selects a connection type from its card and advances to connection details', async () => {
    const user = userEvent.setup();
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    const card = await screen.findByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`);
    expect(card.querySelector('[id$="-card-title"]')?.textContent?.trim()).toBe('PostgreSQL');

    await user.click(within(card).getByRole('radio', { hidden: true }));

    const nextButton = screen.getByRole('button', { name: 'Next' }) as HTMLButtonElement;
    await waitFor(() => expect(nextButton.disabled).toBe(false));
    await user.click(nextButton);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
  });

  it('should block creation when the selected type disappears and recover when the catalog returns', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    const onClose = jest.fn();
    const props = { isOpen: true, namespace: 'test-project', onClose, onCreate };
    const { rerender } = render(<CreateConnectionWizard {...props} />);

    await user.click(
      await screen.findByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard-select`),
    );
    await user.click(screen.getByTestId('connection-wizard-next'));
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByTestId('connection-wizard-next'));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByTestId('connection-wizard-next'));

    expect(screen.getByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByTestId('create-connection-submit')).toHaveProperty('disabled', false);

    mockUseConnectionTypes.mockReturnValue([[], true, undefined]);
    rerender(<CreateConnectionWizard {...props} />);

    expect(screen.getByTestId('create-connection-submit')).toHaveProperty('disabled', true);
    await user.click(screen.getByTestId('create-connection-submit'));
    expect(onCreate).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByTestId('connection-wizard-back'));
    await user.click(screen.getByTestId('connection-wizard-back'));
    await user.click(screen.getByTestId('connection-wizard-back'));

    expect(screen.getByRole('heading', { name: 'Connection type' })).toBeTruthy();
    expect(screen.getByText('No data connection types available')).toBeTruthy();
    expect(screen.queryByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).toBeNull();
    expect(screen.getByTestId('connection-wizard-next')).toHaveProperty('disabled', true);

    mockUseConnectionTypes.mockReturnValue([connectionTypes, true, undefined]);
    rerender(<CreateConnectionWizard {...props} />);

    await user.click(screen.getByTestId(`${ociConnectionTypeId}--ConnectionTypeCard-select`));
    await user.click(screen.getByTestId('connection-wizard-next'));
    expect(screen.getByTestId('connection-name-input')).toHaveProperty('value', 'warehouse');
    await user.click(screen.getByTestId('connection-wizard-next'));
    expect(screen.queryByTestId('credential-URI')).toBeNull();
    await user.click(screen.getByTestId('connection-wizard-next'));
    await user.click(screen.getByTestId('create-connection-submit'));

    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'warehouse',
          data_connection_type_id: ociConnectionTypeId,
          credentials: { secret: 'warehouse', properties: {} },
        }),
        'test-project',
      ),
    );
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it('should hide the connection type step when only one compatible type is available', async () => {
    mockUseConnectionTypes.mockReturnValue([[connectionTypes[0]], true, undefined]);

    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Connection type' })).toBeNull();
    expect(screen.queryByText('PostgreSQL')).toBeNull();
  });

  it('should not duplicate wizard steps when the connection type step becomes hidden', async () => {
    mockUseConnectionTypes.mockReturnValue([[], false, undefined]);
    const { rerender } = render(
      <CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />,
    );

    mockUseConnectionTypes.mockReturnValue([[connectionTypes[0]], true, undefined]);
    rerender(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Review/ })).toHaveLength(1);
  });

  it('should disable back on the first visible step and return from configuration', async () => {
    const user = userEvent.setup();
    mockUseConnectionTypes.mockReturnValue([[connectionTypes[0]], true, undefined]);
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toHaveProperty('disabled', true);

    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByRole('heading', { name: 'Configuration' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('heading', { name: 'Details' })).toBeTruthy();
  });

  it('should auto-select the sole compatible type when the initial type is incompatible', async () => {
    mockUseConnectionTypes.mockReturnValue([[connectionTypes[0]], true, undefined]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: unknownConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Connection type' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);

    fireEvent.change(screen.getByTestId('connection-name-input'), {
      target: { value: 'warehouse' },
    });
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false);
  });

  it('should capture an optional description and submit it when creating a connection', async () => {
    const user = userEvent.setup();
    const onCreate =
      jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<Connection>>();
    onCreate.mockResolvedValue({
      metadata: { id: 'connection-id' },
      resource: {
        name: 'warehouse',
        description: 'Sales data warehouse',
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'warehouse' },
      },
      status: { state: 'ready' },
    });

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.getByTestId('connection-description-input').tagName).toBe('TEXTAREA');
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.type(screen.getByTestId('connection-description-input'), '  Sales data warehouse  ');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    const reviewDescription = screen.getByText('Sales data warehouse');
    const reviewDescriptionItem = reviewDescription.closest('dd') as HTMLElement;
    expect(reviewDescriptionItem.style.whiteSpace).toBe('pre-wrap');
    expect(reviewDescriptionItem.style.overflowWrap).toBe('anywhere');

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        expect.objectContaining({ description: 'Sales data warehouse' }),
        'test-project',
      ),
    );
  });

  it('should omit a whitespace-only description from the create request', async () => {
    const user = userEvent.setup();
    const onCreate =
      jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<Connection>>();
    onCreate.mockResolvedValue({
      metadata: { id: 'connection-id' },
      resource: {
        name: 'warehouse',
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'warehouse' },
      },
      status: { state: 'ready' },
    });

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.type(screen.getByTestId('connection-description-input'), '   ');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    await waitFor(() => expect(onCreate).toHaveBeenCalledTimes(1));
    expect(onCreate.mock.calls[0][0].description).toBeUndefined();
  });

  it('should not close a reopened session when a previous creation completes', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const createdConnection: Connection = {
      metadata: { id: 'connection-id' },
      resource: {
        name: 'warehouse',
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'warehouse' },
      },
      status: { state: 'ready' },
    };
    let resolveCreation!: (connection: Connection) => void;
    const onCreate =
      jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<Connection>>();
    onCreate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreation = resolve;
        }),
    );
    const props = {
      namespace: 'test-project',
      onClose,
      onCreate,
      initialFormData: { data_connection_type_id: postgresqlConnectionTypeId },
    };
    const { rerender } = render(<CreateConnectionWizard {...props} isOpen />);

    await user.type(await screen.findByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    rerender(<CreateConnectionWizard {...props} isOpen={false} />);
    rerender(<CreateConnectionWizard {...props} isOpen />);
    await user.type(await screen.findByTestId('connection-name-input'), 'new-warehouse');

    await act(async () => {
      resolveCreation(createdConnection);
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(mockNotificationSuccess).not.toHaveBeenCalled();
    expect((screen.getByTestId('connection-name-input') as HTMLInputElement).value).toBe(
      'new-warehouse',
    );
  });

  it('should not emit completion after the wizard unmounts', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const createdConnection: Connection = {
      metadata: { id: 'connection-id' },
      resource: {
        name: 'warehouse',
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'warehouse' },
      },
      status: { state: 'ready' },
    };
    let resolveCreation!: (connection: Connection) => void;
    const onCreate =
      jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<Connection>>();
    onCreate.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreation = resolve;
        }),
    );
    const { unmount } = render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={onClose}
        onCreate={onCreate}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    await user.type(await screen.findByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    unmount();
    await act(async () => {
      resolveCreation(createdConnection);
    });

    expect(onClose).not.toHaveBeenCalled();
    expect(mockNotificationSuccess).not.toHaveBeenCalled();
  });

  it('tracks connection type selection in the wizard', async () => {
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    fireEvent.click(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard-select`));

    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Type Selected', {
      connectionTypeProvider: 'postgresql',
      isGlobalType: true,
      project: 'test-project',
    });
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
  });

  it('should remain on connection type when a prefilled connection type fails to load', async () => {
    mockUseConnectionTypes.mockReturnValue([[], false, new Error('request failed')]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Connection type' })).toBeTruthy();
    expect(screen.getByText('Unable to load connection types')).toBeTruthy();
    expect(screen.getByText('request failed')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: 'Details' })).toBeNull();
  });

  it.each([undefined, 'postgres://supplied', ''])(
    'should merge asynchronously loaded credential defaults while preserving supplied values (%s)',
    async (suppliedUri) => {
      const user = userEvent.setup();
      const onCreate =
        jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
      mockUseConnectionTypes.mockReturnValue([[], false, undefined]);
      const credentialProperties: Record<string, string> =
        suppliedUri === undefined ? {} : { URI: suppliedUri };
      const props = {
        namespace: 'test-project',
        onClose: jest.fn(),
        onCreate,
        initialFormData: {
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: '',
            properties: credentialProperties,
          },
        },
      };
      const { rerender } = render(<CreateConnectionWizard {...props} isOpen />);

      mockUseConnectionTypes.mockReturnValue([
        [
          new ConnectionTypeInstance({
            ...connectionTypes[0],
            resource: {
              ...connectionTypes[0].resource,
              credentials_fields: [
                {
                  name: 'URI',
                  label: 'URI',
                  required: true,
                  type: 'string',
                  default_value: 'postgres://default',
                },
                {
                  name: 'SSL_MODE',
                  label: 'SSL mode',
                  required: false,
                  type: 'string',
                  default_value: 'require',
                },
              ],
            },
          }),
        ],
        true,
        undefined,
      ]);
      rerender(<CreateConnectionWizard {...props} isOpen />);

      expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
      await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
      await user.click(screen.getByRole('button', { name: 'Next' }));
      expect(screen.getByTestId('credential-URI')).toHaveProperty(
        'value',
        suppliedUri ?? 'postgres://default',
      );
      expect(screen.getByTestId('credential-SSL_MODE')).toHaveProperty('value', 'require');
      expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty(
        'disabled',
        suppliedUri === '',
      );
      if (suppliedUri === '') {
        return;
      }

      await user.click(screen.getByRole('button', { name: 'Next' }));
      await user.click(screen.getByRole('button', { name: 'Create connection' }));
      await waitFor(() =>
        expect(onCreate).toHaveBeenCalledWith(
          expect.objectContaining({
            credentials: {
              secret: 'warehouse',
              properties: { URI: suppliedUri ?? 'postgres://default', SSL_MODE: 'require' },
            },
          }),
          'test-project',
        ),
      );
    },
  );

  it('should remain on connection type when a prefilled connection type is unknown', async () => {
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: unknownConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Connection type' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
    expect(screen.queryByRole('heading', { name: 'Details' })).toBeNull();
  });

  it('should show connection details when the access check fails for valid initial form data', async () => {
    mockUseCreateConnectionNamespaces.mockReturnValue([
      [],
      false,
      new Error('namespace request failed'),
      [],
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { URI: 'postgres://example' },
          },
          properties: { region: 'east' },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(screen.getByText('Unable to load projects')).toBeTruthy();
    expect(screen.getByText('namespace request failed')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
  });

  it('should reject a connection name that conflicts with an existing connection or secret', async () => {
    const user = userEvent.setup();
    mockUseConnectionNameAvailability.mockReturnValue([
      { available: false, conflicts_with: ['connection', 'secret'] },
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(screen.queryByText('Checking name availability…')).toBeNull();
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    expect(screen.queryByText('Checking name availability…')).toBeNull();
    expect(
      screen.getByText(
        'A connection and a secret with this name already exist in this project. Choose a different name.',
      ),
    ).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
  });

  it('should not block progression when the connection name check fails', async () => {
    const user = userEvent.setup();
    mockUseConnectionNameAvailability.mockReturnValue([
      undefined,
      false,
      new Error('availability request failed'),
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    expect(screen.queryByText('Unable to check connection name')).toBeNull();
    expect(mockNotificationWarning).toHaveBeenCalledTimes(1);
    expect(mockNotificationWarning).toHaveBeenCalledWith(
      'Unable to check connection name',
      'Connection creation will fail if this name is already in use. Continue with a unique name.',
    );
    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', false);
  });

  it('should start at review when all initial form data is valid', async () => {
    const user = userEvent.setup();
    const createdConnection: Connection = {
      metadata: { id: 'connection-id' },
      resource: {
        name: 'existing-connection',
        data_connection_type_id: postgresqlConnectionTypeId,
        format: 'tabular',
        credentials_ref: { secret: 'existing-connection' },
      },
      status: { state: 'ready' },
    };
    const onCreate =
      jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<Connection>>();
    onCreate.mockResolvedValue(createdConnection);
    mockUseCreateConnectionNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      true,
      undefined,
      [],
    ]);
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { URI: 'postgres://example' },
          },
          properties: { region: 'east' },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('existing-connection')).toBeTruthy();
    expect(screen.getByText('region: east')).toBeTruthy();
    expect(screen.queryByText('postgres://example')).toBeNull();
    expect(screen.getByText('URI value hidden')).toBeTruthy();
    expect(
      screen.getAllByText('••••••••').every((mask) => mask.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);

    await user.click(screen.getByRole('button', { name: 'Show URI' }));
    expect(screen.getByText('postgres://example')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));
    await waitFor(() =>
      expect(onCreate).toHaveBeenCalledWith(
        {
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          format: 'tabular',
          credentials: {
            secret: 'existing-connection',
            properties: { URI: 'postgres://example' },
          },
          properties: { region: 'east' },
        },
        'test-project',
      ),
    );
    await waitFor(() => expect(mockNotificationSuccess).toHaveBeenCalled());
    const [title, message, link] = mockNotificationSuccess.mock.calls[0] as [
      string,
      React.ReactNode,
      { linkUrl: string; linkLabel: string },
    ];
    expect(title).toBe('Connection created');
    const { container } = render(<MemoryRouter>{message as React.ReactNode}</MemoryRouter>);
    expect(container.textContent).toBe('"existing-connection" was created in Test Project');
    expect(screen.getByRole('link', { name: 'Test Project' })).toHaveProperty(
      'href',
      'http://localhost/projects/test-project',
    );
    expect(link).toEqual({
      linkLabel: 'View connection details',
      linkUrl: '/ai-hub/connections/connections/connection-id?project=test-project',
    });
    expect(onCreate.mock.results[0]?.value).resolves.toBe(createdConnection);
  });

  it('should wait for name availability before resolving the initial step', async () => {
    const props = {
      namespace: 'test-project',
      onClose: jest.fn(),
      initialFormData: {
        name: 'new-connection',
        data_connection_type_id: postgresqlConnectionTypeId,
        credentials: {
          secret: 'new-connection',
          properties: { URI: 'postgres://example' },
        },
        properties: {},
      },
    };
    mockUseConnectionNameAvailability.mockReturnValue([undefined, false, undefined]);

    const { rerender } = render(<CreateConnectionWizard {...props} isOpen />);

    expect(await screen.findByRole('heading', { name: 'Connection type' })).toBeTruthy();

    mockUseConnectionNameAvailability.mockReturnValue([
      { available: true, conflicts_with: [] },
      true,
      undefined,
    ]);
    rerender(<CreateConnectionWizard {...props} isOpen />);

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
  });

  it('waits for accessible projects before resolving the initial step', async () => {
    mockUseCreateConnectionNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      false,
      undefined,
      [],
    ]);

    const props = {
      isOpen: true,
      namespace: 'test-project',
      onClose: jest.fn(),
      initialFormData: {
        name: 'existing-connection',
        data_connection_type_id: postgresqlConnectionTypeId,
        credentials: {
          secret: 'existing-connection',
          properties: { URI: 'postgres://example' },
        },
      },
    };
    const { rerender } = render(<CreateConnectionWizard {...props} />);

    expect(await screen.findByRole('heading', { name: 'Connection type' })).toBeTruthy();

    mockUseCreateConnectionNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      true,
      undefined,
      [],
    ]);
    rerender(<CreateConnectionWizard {...props} />);

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
  });

  it('tracks successful connection creation', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { URI: 'postgres://example' },
          },
          properties: { region: 'east' },
        }}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Create connection' }));

    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Connection Created', {
      outcome: 'submit',
      success: true,
      connectionTypeProvider: 'postgresql',
      hasTags: true,
      tagCount: 1,
      project: 'test-project',
    });
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
  });

  it('tracks failed connection creation without exposing the error message', async () => {
    const user = userEvent.setup();
    const onCreate = jest
      .fn<(data: CreateConnectionRequest, selectedNamespace: string) => Promise<void>>()
      .mockRejectedValue(new Error('status code 409: connection exists'));
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { URI: 'postgres://example' },
          },
        }}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Create connection' }));

    await waitFor(() =>
      expect(mockTrackEvent).toHaveBeenCalledWith('Connections Connection Created', {
        outcome: 'submit',
        success: false,
        error: 'http_409',
        connectionTypeProvider: 'postgresql',
        hasTags: false,
        tagCount: 0,
        project: 'test-project',
      }),
    );
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
  });

  it('stores single enum selections as a JSON array string', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: true,
                type: 'enum',
                sensitive: false,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    await user.type(await screen.findByTestId('connection-name-input'), 'registry');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByTestId('credential-ACCESS_TYPE'));
    expect(screen.getByRole('listbox')).toBeTruthy();
    await user.click(screen.getByText('Pull secret'));
    expect(document.activeElement).toBe(screen.getByTestId('credential-ACCESS_TYPE'));
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Pull secret')).toBeTruthy();
    expect(screen.queryByText('["Pull"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: { ACCESS_TYPE: '["Pull"]' },
        }),
      }),
      'test-project',
    );
  });

  it('allows multiple enum selections and stores them as a JSON array string', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: true,
                type: 'enum',
                sensitive: false,
                multiple: true,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    await user.type(await screen.findByTestId('connection-name-input'), 'registry');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(await screen.findByTestId('credential-ACCESS_TYPE'));
    expect(screen.getByRole('menu')).toBeTruthy();
    await user.click(screen.getByText('Pull secret'));
    await user.click(screen.getByText('Push secret'));

    expect(screen.getByText('2 selected')).toBeTruthy();
    expect(document.activeElement).not.toBe(screen.getByTestId('credential-ACCESS_TYPE'));
    expect(screen.getByText('Select access type')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Pull secret, Push secret')).toBeTruthy();
    expect(screen.queryByText('["Pull","Push"]')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: { ACCESS_TYPE: '["Pull","Push"]' },
        }),
      }),
      'test-project',
    );
  });

  it('deselects an option from a multiple enum selection', async () => {
    const user = userEvent.setup();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: false,
                type: 'enum',
                sensitive: false,
                multiple: true,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'registry',
            properties: { ACCESS_TYPE: '["Pull","Push"]' },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));

    expect(screen.getByText('2 selected')).toBeTruthy();
    await user.click(screen.getByTestId('credential-ACCESS_TYPE'));
    await user.click(screen.getByText('Pull secret'));

    expect(screen.getByText('1 selected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Push secret')).toBeTruthy();
    expect(screen.queryByText('Pull secret')).toBeNull();
  });

  it('normalizes enum defaults before creating a connection', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: true,
                type: 'enum',
                sensitive: false,
                default_value: 'Pull',
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Pull secret')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: { ACCESS_TYPE: '["Pull"]' },
        }),
      }),
      'test-project',
    );
  });

  it('keeps only the first value when a single enum has multiple stored values', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: false,
                type: 'enum',
                sensitive: false,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'registry',
            properties: { ACCESS_TYPE: '["Pull","Push"]' },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Pull secret')).toBeTruthy();
    expect(screen.queryByText('Push secret')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: { ACCESS_TYPE: '["Pull"]' },
        }),
      }),
      'test-project',
    );
  });

  it('allows deselecting a single enum and renders a dash in review', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: false,
                type: 'enum',
                sensitive: false,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'registry',
            properties: { ACCESS_TYPE: '["Pull"]' },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Back' }));

    await user.click(screen.getByTestId('credential-ACCESS_TYPE'));
    await user.click(screen.getByRole('option', { name: 'Pull secret' }));
    expect(screen.getByText('Select access type')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(within(screen.getByTestId('review-credential-ACCESS_TYPE')).getByText('-')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: { ACCESS_TYPE: '[]' },
        }),
      }),
      'test-project',
    );
  });

  it('treats missing sensitivity metadata as sensitive', async () => {
    const user = userEvent.setup();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              { name: 'PASSWORD', label: 'Password', required: true, type: 'string' },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { PASSWORD: 'looks-sensitive' },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.queryByText('looks-sensitive')).toBeNull();
    expect(screen.getByText('Password value hidden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show Password' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect((screen.getByTestId('credential-PASSWORD') as HTMLInputElement).type).toBe('password');
  });

  it('ignores sensitivity metadata for single and multi enum fields', async () => {
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: false,
                type: 'enum',
                sensitive: true,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
              {
                name: 'PERMISSIONS',
                label: 'Permissions',
                required: false,
                type: 'enum',
                multiple: true,
                sensitive: true,
                enum_values: [
                  { value: 'Read', label: 'Read access' },
                  { value: 'Write', label: 'Write access' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'registry',
            properties: {
              ACCESS_TYPE: '["Pull"]',
              PERMISSIONS: '["Read","Write"]',
            },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('Pull secret')).toBeTruthy();
    expect(screen.getByText('Read access, Write access')).toBeTruthy();
    expect(screen.queryByText('Access type value hidden')).toBeNull();
    expect(screen.queryByText('Permissions value hidden')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show Access type' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show Permissions' })).toBeNull();
  });

  it('ignores prefilled enum values outside the option set', async () => {
    const user = userEvent.setup();
    const onCreate = jest.fn<(data: CreateConnectionRequest, selectedNamespace: string) => void>();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'ACCESS_TYPE',
                label: 'Access type',
                required: false,
                type: 'enum',
                sensitive: true,
                enum_values: [
                  { value: 'Pull', label: 'Pull secret' },
                  { value: 'Push', label: 'Push secret' },
                ],
              },
              {
                name: 'PERMISSIONS',
                label: 'Permissions',
                required: false,
                type: 'enum',
                multiple: true,
                sensitive: true,
                enum_values: [
                  { value: 'Read', label: 'Read access' },
                  { value: 'Write', label: 'Write access' },
                ],
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={onCreate}
        initialFormData={{
          name: 'registry',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'registry',
            properties: {
              ACCESS_TYPE: '["Unknown"]',
              PERMISSIONS: '["Read","Unknown"]',
            },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(within(screen.getByTestId('review-credential-ACCESS_TYPE')).getByText('-')).toBeTruthy();
    expect(
      within(screen.getByTestId('review-credential-PERMISSIONS')).getByText('Read access'),
    ).toBeTruthy();
    expect(screen.queryByText('Unknown')).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByText('Select access type')).toBeTruthy();
    expect(screen.getByText('1 selected')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    expect(onCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        credentials: expect.objectContaining({
          properties: {
            ACCESS_TYPE: '[]',
            PERMISSIONS: '["Read"]',
          },
        }),
      }),
      'test-project',
    );
  });

  it('honours sensitivity for enum fields that fall back to text inputs', async () => {
    const user = userEvent.setup();
    const fields = [
      { name: 'MISSING_OPTIONS', label: 'Missing options', value: 'missing-option-value' },
      { name: 'EMPTY_OPTIONS', label: 'Empty options', value: 'empty-option-value' },
      {
        name: 'CONSERVATIVE_OPTIONS',
        label: 'Conservative options',
        value: 'conservative-option-value',
      },
    ];
    const credentialValues = Object.fromEntries(fields.map(({ name, value }) => [name, value]));
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'MISSING_OPTIONS',
                label: 'Missing options',
                required: true,
                type: 'enum',
                sensitive: true,
              },
              {
                name: 'EMPTY_OPTIONS',
                label: 'Empty options',
                required: true,
                type: 'enum',
                sensitive: true,
                enum_values: [],
              },
              {
                name: 'CONSERVATIVE_OPTIONS',
                label: 'Conservative options',
                required: true,
                type: 'enum',
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: credentialValues,
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    fields.forEach(({ label, value }) => {
      expect(screen.queryByText(value)).toBeNull();
      expect(screen.getByText(`${label} value hidden`)).toBeTruthy();
      expect(screen.getByRole('button', { name: `Show ${label}` })).toBeTruthy();
    });

    await user.click(screen.getByRole('button', { name: 'Back' }));
    fields.forEach(({ name }) => {
      expect((screen.getByTestId(`credential-${name}`) as HTMLInputElement).type).toBe('password');
    });
  });

  it('uses a fixed mask and password input for backend-flagged sensitive credential fields', async () => {
    const user = userEvent.setup();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'API_TOKEN',
                label: 'API token',
                required: true,
                type: 'string',
                sensitive: true,
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: { API_TOKEN: 'short-lived-token' },
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByText('API token value hidden')).toBeTruthy();
    expect(
      screen.getAllByText('••••••••').every((mask) => mask.getAttribute('aria-hidden') === 'true'),
    ).toBe(true);
    expect(screen.queryByText('short-lived-token')).toBeNull();

    const reviewShowButton = screen.getByRole('button', { name: 'Show API token' });
    expect(within(reviewShowButton).getByTestId('hidden-value-icon')).toBeTruthy();

    await user.click(reviewShowButton);
    expect(screen.getByText('short-lived-token')).toBeTruthy();
    expect(within(reviewShowButton).getByTestId('visible-value-icon')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    const tokenInput = screen.getByTestId('credential-API_TOKEN') as HTMLInputElement;
    expect(tokenInput).toHaveProperty('type', 'password');
    expect(tokenInput.value).toBe('short-lived-token');

    const configurationShowButton = screen.getByRole('button', { name: 'Show API token' });
    expect(within(configurationShowButton).getByTestId('hidden-value-icon')).toBeTruthy();

    await user.click(configurationShowButton);
    expect(tokenInput).toHaveProperty('type', 'text');
    expect(within(configurationShowButton).getByTestId('visible-value-icon')).toBeTruthy();
  });

  it('keeps credential fields visible when the backend does not flag them as sensitive', async () => {
    const user = userEvent.setup();
    const credentialValues = {
      API_TOKEN: 'short-lived-token',
      DB_PASSWORD: 'password-looking-but-not-sensitive',
      HOST: 'db.example',
      CA_CERT: 'ca-certificate-value',
      SSL_MODE: 'require',
    };
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                name: 'API_TOKEN',
                label: 'API token',
                required: true,
                type: 'string',
                sensitive: true,
              },
              {
                name: 'DB_PASSWORD',
                label: 'Database password',
                required: true,
                type: 'string',
                sensitive: false,
              },
              { name: 'HOST', label: 'Host', required: true, type: 'string', sensitive: false },
              {
                name: 'CA_CERT',
                label: 'CA certificate',
                required: true,
                type: 'string',
                sensitive: false,
              },
              {
                name: 'SSL_MODE',
                label: 'SSL mode',
                required: true,
                type: 'string',
                sensitive: false,
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: credentialValues,
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.queryByText(credentialValues.API_TOKEN)).toBeNull();
    expect(screen.getByText('API token value hidden')).toBeTruthy();
    expect(screen.getByText(credentialValues.DB_PASSWORD)).toBeTruthy();
    expect(screen.getByText(credentialValues.HOST)).toBeTruthy();
    expect(screen.getByText(credentialValues.CA_CERT)).toBeTruthy();
    expect(screen.getByText(credentialValues.SSL_MODE)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show API token' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show Database password' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show Host' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show CA certificate' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Show SSL mode' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    expect((screen.getByTestId('credential-API_TOKEN') as HTMLInputElement).type).toBe('password');
    expect((screen.getByTestId('credential-DB_PASSWORD') as HTMLInputElement).type).toBe('text');
    expect((screen.getByTestId('credential-HOST') as HTMLInputElement).type).toBe('text');
    expect((screen.getByTestId('credential-CA_CERT') as HTMLInputElement).type).toBe('text');
    expect((screen.getByTestId('credential-SSL_MODE') as HTMLInputElement).type).toBe('text');
  });

  it('masks arbitrary field names that the backend flags as sensitive', async () => {
    const user = userEvent.setup();
    const credentialValues = {
      clientSecret: 'client-secret-value',
      accessToken: 'access-token-value',
      dbpassword: 'database-password-value',
      displayName: 'visible-display-name',
    };
    const sensitiveFields = ['clientSecret', 'accessToken', 'dbpassword'];
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: Object.keys(credentialValues).map((fieldName) => ({
              name: fieldName,
              label: fieldName,
              required: true,
              type: 'string',
              sensitive: sensitiveFields.includes(fieldName),
            })),
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: credentialValues,
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    sensitiveFields.forEach((fieldName) => {
      expect(
        screen.queryByText(credentialValues[fieldName as keyof typeof credentialValues]),
      ).toBeNull();
      expect(screen.getByText(`${fieldName} value hidden`)).toBeTruthy();
      expect(screen.getByRole('button', { name: `Show ${fieldName}` })).toBeTruthy();
    });
    expect(screen.getByText(credentialValues.displayName)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Show displayName' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Back' }));
    Object.entries(credentialValues).forEach(([fieldName, value]) => {
      const input = screen.getByTestId(`credential-${fieldName}`) as HTMLInputElement;
      expect(input.type).toBe(sensitiveFields.includes(fieldName) ? 'password' : 'text');
      expect(input.value).toBe(value);
    });
  });

  it('masks only connection fields the backend flags as sensitive', async () => {
    const user = userEvent.setup();
    const credentialValues = {
      URI: 'postgresql://alice:example-password@db.example:5432/app',
      url: 'postgresql://bob:example-password@db.example:5432/app',
      DATABASEURL: 'postgresql://erin:example-password@db.example:5432/app',
      CONNECTION_STRING: 'postgresql://db.example/app?user=carol&password=example-password',
      DSN: 'host=db.example user=dave password=example-password',
    };
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: Object.keys(credentialValues).map((fieldName) => ({
              name: fieldName,
              label: fieldName,
              required: true,
              type: 'string',
              sensitive: fieldName === 'URI',
            })),
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          name: 'existing-connection',
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: {
            secret: 'existing-connection',
            properties: credentialValues,
          },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.queryByText(credentialValues.URI)).toBeNull();
    expect(screen.getByText('URI value hidden')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Show URI' })).toBeTruthy();
    ['url', 'DATABASEURL', 'CONNECTION_STRING', 'DSN'].forEach((fieldName) => {
      expect(
        screen.getByText(credentialValues[fieldName as keyof typeof credentialValues]),
      ).toBeTruthy();
      expect(screen.queryByRole('button', { name: `Show ${fieldName}` })).toBeNull();
    });

    await user.click(screen.getByRole('button', { name: 'Back' }));
    Object.entries(credentialValues).forEach(([fieldName, value]) => {
      const input = screen.getByTestId(`credential-${fieldName}`) as HTMLInputElement;
      expect(input.type).toBe(fieldName === 'URI' ? 'password' : 'text');
      expect(input.value).toBe(value);
    });
  });

  it('should resolve the initial step after merging required credential defaults', async () => {
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0],
          resource: {
            ...connectionTypes[0].resource,
            credentials_fields: [
              {
                ...connectionTypes[0].resource.credentials_fields[0],
                default_value: 'default-uri',
              },
            ],
          },
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId, name: 'warehouse' }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Review' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create connection' })).toHaveProperty(
      'disabled',
      false,
    );
  });

  it('should reset to the supplied initial form data after closing', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const props = {
      namespace: 'test-project',
      onClose,
      initialFormData: { data_connection_type_id: postgresqlConnectionTypeId },
    };
    const { rerender } = render(<CreateConnectionWizard {...props} isOpen />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.type(screen.getByTestId('connection-name-input'), 'temporary-name');
    await user.click(screen.getByRole('button', { name: 'Close wizard' }));
    await user.click(screen.getByTestId('discard-connection-changes-button'));

    rerender(<CreateConnectionWizard {...props} isOpen={false} />);
    rerender(<CreateConnectionWizard {...props} isOpen />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect((screen.getByTestId('connection-name-input') as HTMLInputElement).value).toBe('');
  });

  it('tracks cancellation from the close button', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={onClose}
        initialFormData={{
          data_connection_type_id: postgresqlConnectionTypeId,
          properties: { region: 'east' },
        }}
      />,
    );

    await user.click(await screen.findByRole('button', { name: 'Close wizard' }));

    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Create Canceled', {
      cancelMethod: 'close_x',
      abandonStep: 'connection_details',
      project: 'test-project',
      connectionTypeProvider: 'postgresql',
    });
    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Connection Created', {
      outcome: 'cancel',
      connectionTypeProvider: 'postgresql',
      hasTags: true,
      tagCount: 1,
      project: 'test-project',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledTimes(2);
  });

  it('tracks cancellation from the step the user abandons', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={onClose}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    await user.type(await screen.findByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://warehouse');
    await user.click(screen.getByRole('button', { name: 'Close wizard' }));
    await user.click(screen.getByTestId('discard-connection-changes-button'));

    expect(mockTrackEvent).toHaveBeenCalledWith('Connections Create Canceled', {
      cancelMethod: 'close_x',
      abandonStep: 'configuration',
      project: 'test-project',
      connectionTypeProvider: 'postgresql',
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledTimes(2);
  });

  it('should apply the latest initial data on open without overwriting session edits', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const { rerender } = render(
      <CreateConnectionWizard isOpen={false} namespace="test-project" onClose={onClose} />,
    );

    rerender(
      <CreateConnectionWizard
        isOpen={false}
        namespace="test-project"
        onClose={onClose}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );
    rerender(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={onClose}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.type(screen.getByTestId('connection-name-input'), 'session-edit');

    rerender(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={onClose}
        initialFormData={{ data_connection_type_id: ociConnectionTypeId, name: 'updated-prop' }}
      />,
    );

    expect((screen.getByTestId('connection-name-input') as HTMLInputElement).value).toBe(
      'session-edit',
    );
  });

  it('should preserve prefilled properties when adding another property', async () => {
    const user = userEvent.setup();
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          data_connection_type_id: postgresqlConnectionTypeId,
          properties: { region: 'east' },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect((screen.getByTestId('connection-property-key-1') as HTMLInputElement).value).toBe(
      'region',
    );
    expect((screen.getByTestId('connection-property-value-1') as HTMLInputElement).value).toBe(
      'east',
    );

    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Add key-value pair' }));
    await user.type(screen.getByTestId('connection-property-key-2'), 'zone');
    await user.type(screen.getByTestId('connection-property-value-2'), 'west');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://example');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.getByText('region: east')).toBeTruthy();
    expect(screen.getByText('zone: west')).toBeTruthy();
  });

  it('closes without a warning when the form has not been modified', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />);

    await user.click(screen.getByTestId('cancel-connection-wizard-button'));

    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('discard-connection-changes-modal')).toBeNull();
  });

  it('closes without a warning when a single type is automatically selected', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    mockUseConnectionTypes.mockReturnValue([[connectionTypes[0]], true, undefined]);

    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.click(screen.getByTestId('cancel-connection-wizard-button'));

    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('discard-connection-changes-modal')).toBeNull();
  });

  it('resets credentials when automatically replacing an incompatible initial type', async () => {
    const user = userEvent.setup();
    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0].toJSON(),
          resource: {
            ...connectionTypes[0].resource,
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
        }),
      ],
      true,
      undefined,
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          data_connection_type_id: unknownConnectionTypeId,
          credentials: { secret: 'existing-connection', properties: { OLD_CREDENTIAL: 'value' } },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect((screen.getByTestId('credential-URI') as HTMLInputElement).value).toBe(
      'postgres://default',
    );
  });

  it('does not treat asynchronously loaded credential defaults as user changes', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    mockUseConnectionTypes.mockReturnValue([[], false, undefined]);
    const props = {
      isOpen: true,
      namespace: 'test-project',
      onClose,
      initialFormData: { data_connection_type_id: postgresqlConnectionTypeId },
    };
    const { rerender } = render(<CreateConnectionWizard {...props} />);

    expect(screen.getByRole('progressbar', { name: 'Loading connection types' })).toBeTruthy();

    mockUseConnectionTypes.mockReturnValue([
      [
        new ConnectionTypeInstance({
          ...connectionTypes[0].toJSON(),
          resource: {
            ...connectionTypes[0].resource,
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
        }),
      ],
      true,
      undefined,
    ]);
    rerender(<CreateConnectionWizard {...props} />);

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.click(screen.getByTestId('cancel-connection-wizard-button'));

    expect(onClose).toHaveBeenCalled();
    expect(screen.queryByTestId('discard-connection-changes-modal')).toBeNull();
  });

  it('warns before discarding unsaved connection changes', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />);

    await user.click(
      within(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).getByRole(
        'radio',
        {
          hidden: true,
        },
      ),
    );
    await user.keyboard('{Escape}');

    expect(screen.getByRole('heading', { name: 'Discard unsaved changes?' })).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('discard-connection-changes-button')).toBe(document.activeElement),
    );
    await user.tab();
    expect(screen.getByTestId('cancel-connection-changes-button')).toBe(document.activeElement);
    expect(
      screen.getByText(
        'Your changes on this page are not saved yet. Discard your changes and leave this page, or cancel to continue editing.',
      ),
    ).toBeTruthy();

    await user.keyboard('{Escape}');

    expect(screen.queryByTestId('discard-connection-changes-modal')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Connection type' })).toBeTruthy();
  });

  it('starts with a blank wizard after the modal is cancelled', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const { rerender } = render(
      <CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />,
    );

    await user.click(
      within(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).getByRole(
        'radio',
        {
          hidden: true,
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Close wizard' }));
    await user.click(screen.getByTestId('discard-connection-changes-button'));
    expect(onClose).toHaveBeenCalled();
    rerender(<CreateConnectionWizard isOpen={false} namespace="test-project" onClose={onClose} />);
    rerender(<CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />);

    expect(screen.getByRole('button', { name: 'Next' })).toHaveProperty('disabled', true);
  });

  it('keeps the discard confirmation accessible when the wizard re-renders', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    const { rerender } = render(
      <CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />,
    );

    await user.click(
      within(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).getByRole(
        'radio',
        {
          hidden: true,
        },
      ),
    );
    await user.keyboard('{Escape}');
    await waitFor(() =>
      expect(screen.getByTestId('discard-connection-changes-button')).toBe(document.activeElement),
    );

    rerender(<CreateConnectionWizard isOpen namespace="test-project" onClose={onClose} />);

    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeTruthy();
    expect(screen.getByTestId('discard-connection-changes-button')).toBe(document.activeElement);
    await user.tab();
    expect(screen.getByTestId('cancel-connection-changes-button')).toBe(document.activeElement);
  });

  it('shows verification for a flight-ready connection type', async () => {
    const user = userEvent.setup();
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    await user.click(
      within(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).getByRole(
        'radio',
        {
          hidden: true,
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://example');

    expect(screen.getByTestId('verify-connection-button')).toBeTruthy();
    await user.click(screen.getByTestId('verify-connection-button'));
    expect(mockTestCredentials).toHaveBeenCalled();
    expect(await screen.findByText('Connection verified')).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    // Verification is intentionally available only on Configuration, never Review.
    expect(screen.queryByTestId('verify-connection-button')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Verify connection' })).toBeNull();
  });

  it('filters projects without connection creation prerequisites', async () => {
    const user = userEvent.setup();
    mockUseCreateConnectionNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      true,
      undefined,
      [],
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{
          data_connection_type_id: postgresqlConnectionTypeId,
          credentials: { secret: '', properties: {} },
        }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    expect(mockUseCreateConnectionNamespaces).toHaveBeenCalledWith(true);

    await user.click(screen.getByTestId('connection-project-select'));
    expect(screen.getByRole('option', { name: 'Test Project' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: 'Read-only Project' })).toBeNull();

    await user.click(screen.getByTestId('connection-project-access-popover-link'));
    expect(
      await screen.findByText(
        'This list includes only projects in which you have permission to create connections and read connection types. To request changes to your permissions, contact your administrator.',
      ),
    ).toBeTruthy();
  });

  it('warns in the project popover when access checks failed', async () => {
    const user = userEvent.setup();
    mockUseCreateConnectionNamespaces.mockReturnValue([
      [{ name: 'test-project', displayName: 'Test Project' }],
      true,
      undefined,
      [
        {
          namespace: 'other-project',
          verb: 'create',
          group: 'dataconnecthub.opendatahub.io',
          resource: 'data-connections',
          message: 'access review unavailable',
        },
      ],
    ]);

    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        initialFormData={{ data_connection_type_id: postgresqlConnectionTypeId }}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Details' })).toBeTruthy();
    await user.click(screen.getByTestId('connection-project-access-popover-link'));
    expect(
      await screen.findByText(
        /Some access checks could not be completed, so this list may be incomplete/,
      ),
    ).toBeTruthy();
  });

  it('does not show verification for a non-flight-ready connection type', async () => {
    const user = userEvent.setup();
    render(<CreateConnectionWizard isOpen namespace="test-project" onClose={jest.fn()} />);

    await user.click(
      within(screen.getByTestId(`${ociConnectionTypeId}--ConnectionTypeCard`)).getByRole('radio', {
        hidden: true,
      }),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('connection-name-input'), 'object-store');
    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(screen.queryByTestId('verify-connection-button')).toBeNull();
    expect(mockTestCredentials).not.toHaveBeenCalled();
  });

  it('shows an error when connection creation fails', async () => {
    const user = userEvent.setup();
    render(
      <CreateConnectionWizard
        isOpen
        namespace="test-project"
        onClose={jest.fn()}
        onCreate={() => Promise.reject(new Error('creation failed'))}
      />,
    );

    await user.click(
      within(screen.getByTestId(`${postgresqlConnectionTypeId}--ConnectionTypeCard`)).getByRole(
        'radio',
        {
          hidden: true,
        },
      ),
    );
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('connection-name-input'), 'warehouse');
    await user.click(screen.getByRole('button', { name: /Add key.?value pair/ }));
    await user.click(screen.getByRole('button', { name: /Add key.?value pair/ }));
    await user.type(screen.getByTestId('connection-property-key-1'), 'first');
    await user.type(screen.getByTestId('connection-property-value-1'), 'one');
    await user.type(screen.getByTestId('connection-property-key-2'), 'second');
    await user.type(screen.getByTestId('connection-property-value-2'), 'two');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.type(screen.getByTestId('credential-URI'), 'postgres://example');
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await user.click(screen.getByRole('button', { name: 'Create connection' }));

    await waitFor(() =>
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Unable to create connection',
        'creation failed',
      ),
    );
  });
});
