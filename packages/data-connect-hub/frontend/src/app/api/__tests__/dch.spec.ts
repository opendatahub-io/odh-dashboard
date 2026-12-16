import { handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import { describe, expect, it, jest } from '@jest/globals';
import { mockConnectionType } from '~/__mocks__/mockConnectionType';
import {
  ConnectionApiError,
  createConnection,
  deleteConnection,
  getConnection,
  getConnectionAssets,
  getConnectionNameAvailability,
  getConnections,
  getConnectionCredentials,
  getConnectionType,
  getConnectionTypes,
  testCredentials,
  updateConnection,
  verifyConnection,
} from '~/app/api/dch';
import { getConnectionCreationErrorCategory } from '~/app/utilities/tracking';

jest.mock('mod-arch-core', () => {
  const { jest: jestMock } = require('@jest/globals') as typeof import('@jest/globals');
  return {
    ...jestMock.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
    handleRestFailures: jestMock.fn((request: Promise<unknown>) => request),
    isModArchResponse: jestMock.fn(),
    restGET: jestMock.fn(),
  };
});

const mockHandleRestFailures = jest.mocked(handleRestFailures);
const mockIsModArchResponse = jest.mocked(isModArchResponse);
const mockRestGET = jest.mocked(restGET);

describe('getConnectionType', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((request) => request);
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('should return a connection type from a valid response', async () => {
    const connectionType = mockConnectionType();
    mockRestGET.mockResolvedValue({ data: connectionType });

    await expect(
      getConnectionType('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440003'),
    ).resolves.toEqual(connectionType);
  });

  it('should pass the connection type id and request options to restGET', async () => {
    const opts = { signal: new AbortController().signal };
    mockRestGET.mockResolvedValue({ data: mockConnectionType() });

    await getConnectionType('/data-connect-hub')(
      opts,
      'test-project',
      '550e8400-e29b-41d4-a716-446655440007',
    );

    expect(mockRestGET).toHaveBeenCalledWith(
      '/data-connect-hub',
      '/data-connect-hub/api/v1/connection-types/550e8400-e29b-41d4-a716-446655440007',
      { namespace: 'test-project' },
      opts,
    );
  });

  it.each<{ name: string; fields: Record<string, unknown>; valid: boolean }>([
    { name: 'omitted optional fields', fields: {}, valid: true },
    { name: 'null enum values', fields: { enum_values: null }, valid: true },
    { name: 'empty enum array', fields: { enum_values: [] }, valid: true },
    {
      name: 'empty enum strings',
      fields: { enum_values: [{ value: '', label: '' }] },
      valid: true,
    },
    { name: 'false booleans', fields: { multiple: false, sensitive: false }, valid: true },
    { name: 'true booleans', fields: { multiple: true, sensitive: true }, valid: true },
    { name: 'null multiple', fields: { multiple: null }, valid: false },
    { name: 'null sensitive', fields: { sensitive: null }, valid: false },
    { name: 'non-boolean multiple', fields: { multiple: 'false' }, valid: false },
    { name: 'non-boolean sensitive', fields: { sensitive: 0 }, valid: false },
    { name: 'non-array enum values', fields: { enum_values: {} }, valid: false },
    { name: 'null enum item', fields: { enum_values: [null] }, valid: false },
    { name: 'missing enum label', fields: { enum_values: [{ value: 'x' }] }, valid: false },
    { name: 'missing enum value', fields: { enum_values: [{ label: 'X' }] }, valid: false },
  ])('should follow the credential-field contract for $name', async ({ fields, valid }) => {
    const original = mockConnectionType().original;
    const connectionType = {
      ...original,
      resource: {
        ...original.resource,
        credentials_fields: [
          { name: 'access', label: 'Access', required: false, type: 'enum', ...fields },
        ],
      },
    };
    mockRestGET.mockResolvedValue({ data: connectionType });

    const request = getConnectionType('')({}, 'test-project', original.metadata.id);
    if (valid) {
      await expect(request).resolves.toEqual(connectionType);
    } else {
      await expect(request).rejects.toThrow('Invalid response format');
    }
  });

  it.each([
    ['a non-mod-arch response', false, { data: mockConnectionType() }],
    ['missing response data', true, { data: undefined }],
    ['an invalid connection type', true, { data: { metadata: {}, resource: {} } }],
  ])('should reject %s', async (_description, isResponse, response) => {
    mockIsModArchResponse.mockReturnValue(isResponse);
    mockRestGET.mockResolvedValue(response);

    await expect(
      getConnectionType('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440003'),
    ).rejects.toThrow('Invalid response format');
  });

  it('should propagate REST failures', async () => {
    mockRestGET.mockResolvedValue({ data: mockConnectionType() });
    mockHandleRestFailures.mockRejectedValue(new Error('request failed'));

    await expect(
      getConnectionType('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440003'),
    ).rejects.toThrow('request failed');
  });
});

const response = (status: number, body = '') =>
  ({ status, ok: status >= 200 && status < 300, text: () => Promise.resolve(body) }) as Response;

describe('getConnections', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModArchResponse.mockReturnValue(true);
  });

  it.each([undefined, { resolveConnectionTypes: false }, { resolveConnectionTypes: true }])(
    'returns connections with resolution options %j',
    async (options) => {
      const connection = {
        metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
        resource: {
          name: 'warehouse',
          data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
          ...(options?.resolveConnectionTypes && {
            data_connection_type: mockConnectionType().original,
          }),
          format: 'tabular' as const,
          credentials_ref: { secret: 'warehouse' },
        },
        status: { state: 'ready' as const },
      };
      const fetchMock = jest
        .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
        .mockResolvedValue(response(200, JSON.stringify({ data: [connection] })));
      Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

      await expect(getConnections('')({}, 'test-project', options)).resolves.toEqual([connection]);
      expect(fetchMock).toHaveBeenCalledWith(
        `/data-connect-hub/api/v1/connections?namespace=test-project${
          options?.resolveConnectionTypes ? '&resolve_connection_types=true' : ''
        }`,
        expect.objectContaining({ method: 'GET' }),
      );
      delete (globalThis as { fetch?: typeof fetch }).fetch;
    },
  );

  it.each(['sensitive', 'multiple'])(
    'rejects connection type fields with a null %s flag',
    async (flag) => {
      const connectionType = {
        metadata: {
          id: '550e8400-e29b-41d4-a716-446655440003',
          created_at: '2026-09-08T16:00:00Z',
          updated_at: '2026-09-08T16:00:00Z',
        },
        resource: {
          name: 'PostgreSQL',
          provider: 'postgresql',
          credentials_fields: [
            {
              name: 'ACCESS_TYPE',
              label: 'Access type',
              required: false,
              type: 'enum',
              enum_values: [{ value: 'Pull', label: 'Pull secret' }],
              [flag]: null,
            },
          ],
        },
      };
      const fetchMock = jest
        .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
        .mockResolvedValue(response(200, JSON.stringify({ data: [connectionType] })));
      Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

      await expect(getConnectionTypes('')({}, 'test-project')).rejects.toThrow(
        'Invalid response format',
      );
      delete (globalThis as { fetch?: typeof fetch }).fetch;
    },
  );

  it.each([
    ['single-select', false],
    ['multi-select', true],
  ])('accepts sensitive %s enum metadata from the API', async (_name, multiple) => {
    const connectionType = mockConnectionType({
      resource: {
        credentials_fields: [
          {
            name: 'ACCESS_TYPE',
            label: 'Access type',
            required: false,
            type: 'enum',
            multiple,
            sensitive: true,
            enum_values: [{ value: 'Pull', label: 'Pull secret' }],
          },
        ],
      },
    }).toJSON();
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: [connectionType] })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(getConnectionTypes('')({}, 'test-project')).resolves.toHaveLength(1);
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('preserves HTTP 403 failures', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(403, '{"error":{"message":"Access forbidden"}}'));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    const error = await getConnections('')({}, 'test-project').catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ConnectionApiError);
    expect((error as ConnectionApiError).status).toBe(403);
    expect((error as ConnectionApiError).message).toBe('Access forbidden');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('getConnectionNameAvailability', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('returns name availability from a valid response', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(200, JSON.stringify({ data: { available: false, conflicts_with: ['secret'] } })),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnectionNameAvailability('')({}, 'test-project', 'warehouse'),
    ).resolves.toEqual({ available: false, conflicts_with: ['secret'] });
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connection-name-availability?namespace=test-project&name=warehouse',
      expect.objectContaining({ method: 'GET' }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('can skip secret-name conflicts for edit flows', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(200, JSON.stringify({ data: { available: true, conflicts_with: [] } })),
      );

    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnectionNameAvailability('')({}, 'test-project', 'warehouse', false),
    ).resolves.toEqual({ available: true, conflicts_with: [] });
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connection-name-availability?namespace=test-project&name=warehouse&check_secret_names=false',
      expect.objectContaining({ method: 'GET' }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('getConnectionTypes', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('returns connection types from a valid response', async () => {
    const connectionType = mockConnectionType().toJSON();
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: [connectionType] })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(getConnectionTypes('')({}, 'test-project')).resolves.toEqual([connectionType]);
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connection-types?namespace=test-project',
      expect.objectContaining({ method: 'GET' }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('preserves enum multiple and sensitive metadata from the response', async () => {
    const connectionType = mockConnectionType({
      resource: {
        credentials_fields: [
          {
            name: 'ACCESS_TYPE',
            label: 'Access type',
            required: false,
            type: 'enum',
            multiple: true,
            sensitive: false,
            enum_values: [
              { value: 'Pull', label: 'Pull secret' },
              { value: 'Push', label: 'Push secret' },
            ],
          },
        ],
      },
    }).toJSON();
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: [connectionType] })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    const result = await getConnectionTypes('')({}, 'test-project');

    expect(result[0].resource.credentials_fields[0]).toEqual(
      expect.objectContaining({ multiple: true, sensitive: false }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('preserves HTTP 403 failures', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(403, '{"error":{"message":"Access forbidden"}}'));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    const error = await getConnectionTypes('')({}, 'test-project').catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ConnectionApiError);
    expect((error as ConnectionApiError).status).toBe(403);
    expect((error as ConnectionApiError).message).toBe('Access forbidden');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('getConnection', () => {
  const connection = {
    metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
    resource: {
      name: 'warehouse',
      data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
      format: 'tabular' as const,
      credentials_ref: { secret: 'warehouse' },
    },
    status: { state: 'ready' as const },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockHandleRestFailures.mockImplementation((request) => request);
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('should return a connection from a valid response', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: connection })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toEqual(connection);
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('should pass the connection id and request options to fetch', async () => {
    const opts = { signal: new AbortController().signal };
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: connection })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await getConnection('/data-connect-hub')(
      opts,
      'test-project',
      '550e8400-e29b-41d4-a716-446655440002',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440002?namespace=test-project',
      {
        method: 'GET',
        headers: undefined,
        signal: opts.signal,
      },
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('should return null when the connection is not found', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(
          404,
          '{"error":{"code":"404","message":"the requested resource could not be found"}}',
        ),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toBeNull();
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it.each([
    ['a non-mod-arch response', false, { data: connection }],
    ['missing response data', true, { data: undefined }],
    ['an invalid connection', true, { data: { metadata: {}, resource: {} } }],
    [
      'a connection missing credentials_ref',
      true,
      {
        data: {
          ...connection,
          resource: { ...connection.resource, credentials_ref: undefined },
        },
      },
    ],
    [
      'a connection with invalid credentials_ref',
      true,
      { data: { ...connection, resource: { ...connection.resource, credentials_ref: {} } } },
    ],
    [
      'a connection with a non-string credentials_ref secret',
      true,
      {
        data: {
          ...connection,
          resource: { ...connection.resource, credentials_ref: { secret: 123 } },
        },
      },
    ],
  ])('should reject %s', async (_description, isResponse, responseBody) => {
    mockIsModArchResponse.mockReturnValue(isResponse);
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify(responseBody)));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toThrow('Invalid response format');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('should reject non-not-found HTTP errors', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(500, '{"error":{"code":"500","message":"the server encountered a problem"}}'),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toThrow('the server encountered a problem');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('createConnection', () => {
  const request = {
    name: 'warehouse',
    data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
    format: 'tabular' as const,
    credentials: { secret: 'warehouse', properties: {} },
    properties: {},
  };

  it.each([400, 403, 500])(
    'preserves HTTP %i failures for connection creation analytics',
    async (status) => {
      const fetchMock = jest
        .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
        .mockResolvedValue(
          response(
            status,
            `{"error":{"code":"${status}","message":"connection creation rejected"}}`,
          ),
        );
      Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

      const error = await createConnection('')({}, 'test-project', request).catch(
        (caught: unknown) => caught,
      );

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toBe('connection creation rejected');
      expect(getConnectionCreationErrorCategory(error)).toBe(`http_${status}`);
      delete (globalThis as { fetch?: typeof fetch }).fetch;
    },
  );

  it('sends the optional description and returns it from the created connection', async () => {
    mockIsModArchResponse.mockReturnValue(true);
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(
          201,
          JSON.stringify({
            data: {
              metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
              resource: {
                name: 'warehouse',
                description: 'Sales data warehouse',
                // eslint-disable-next-line camelcase
                data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
                format: 'tabular',
                // eslint-disable-next-line camelcase
                credentials_ref: { secret: 'warehouse' },
              },
              status: { state: 'ready' },
            },
          }),
        ),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    const result = await createConnection('')({}, 'test-project', {
      ...request,
      description: 'Sales data warehouse',
    });

    expect(result.resource.description).toBe('Sales data warehouse');
    expect(fetchMock).toHaveBeenCalledWith(
      expect.stringContaining('/api/v1/connections?namespace=test-project'),
      expect.objectContaining({
        body: expect.stringContaining('"description":"Sales data warehouse"'),
      }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('testCredentials', () => {
  it('rejects when the DCH endpoint does not return 204', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(
          404,
          '{"error":{"code":"connection_check_failed","message":"AWS_S3_BUCKET is required"}}',
        ),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      testCredentials('')({}, 'test-project', {
        data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
        credentials: { URI: 'invalid' },
      }),
    ).rejects.toThrow('AWS_S3_BUCKET is required');
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/test/credentials?namespace=test-project',
      expect.objectContaining({ method: 'POST' }),
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('resolves when the DCH endpoint returns 204', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(204));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      testCredentials('')({}, 'test-project', {
        data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
        credentials: { URI: 'valid' },
      }),
    ).resolves.toBeUndefined();
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('verifyConnection', () => {
  it('resolves when the endpoint returns 204 and passes request options', async () => {
    const opts = { signal: new AbortController().signal };
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(204));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      verifyConnection('')(opts, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/readiness?namespace=test-project',
      {
        method: 'POST',
        headers: undefined,
        signal: opts.signal,
      },
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it.each([403, 502])('rejects a verification response with HTTP %i', async (status) => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(status, `{"error":{"code":"${status}","message":"verification rejected"}}`),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      verifyConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toThrow('verification rejected');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('deleteConnection', () => {
  it('resolves when the endpoint returns 204 and passes request options', async () => {
    const opts = { signal: new AbortController().signal };
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(204));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      deleteConnection('')(opts, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project',
      {
        method: 'DELETE',
        headers: undefined,
        signal: opts.signal,
      },
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it.each([403, 409, 500])('rejects a deletion response with HTTP %i', async (status) => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(status, `{"error":{"code":"${status}","message":"deletion rejected"}}`),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      deleteConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toThrow('deletion rejected');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('getConnectionAssets', () => {
  const connectionId = '550e8400-e29b-41d4-a716-446655440001';
  const asset = {
    uuid: '3fa85f64-5717-4562-b3fc-2c963f66afa7',
    name: 'source-documents',
    display_name: 'Source Documents',
    owner: 'data-team',
    asset_type: 'volume',
    format: 'documents',
    collection: 'archive',
  };
  const fetchMock = jest.fn<typeof fetch>();
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockReset();
    mockIsModArchResponse.mockImplementation(
      jest.requireActual<typeof import('mod-arch-core')>('mod-arch-core').isModArchResponse,
    );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: originalFetch });
  });

  it.each([
    { assets: [] },
    { assets: [asset] },
    { assets: [{ ...asset, asset_type: 'table', description: 'Training data' }] },
    { assets: [{ ...asset, description: null }] },
  ])('should return valid asset summaries: %j', async (data) => {
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data })));

    await expect(getConnectionAssets('')({}, 'test-project', connectionId)).resolves.toEqual(data);
  });

  it('should encode the connection and namespace and forward request options', async () => {
    const opts = { headers: { 'X-Test': 'value' }, signal: new AbortController().signal };
    fetchMock.mockResolvedValue(response(200, JSON.stringify({ data: { assets: [] } })));

    await getConnectionAssets('https://dashboard.example')(
      opts,
      'project & other',
      'id/with?chars',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      'https://dashboard.example/data-connect-hub/api/v1/connections/id%2Fwith%3Fchars/assets?namespace=project+%26+other',
      { method: 'GET', headers: opts.headers, signal: opts.signal },
    );
  });

  it.each([400, 401, 403, 404, 502, 503, 504])(
    'should preserve HTTP %s failures instead of returning an empty list',
    async (status) => {
      fetchMock.mockResolvedValue(
        response(
          status,
          JSON.stringify({ error: { code: 'LOOKUP_FAILED', message: 'Lookup failed' } }),
        ),
      );

      await expect(getConnectionAssets('')({}, 'test-project', connectionId)).rejects.toMatchObject(
        {
          name: 'ConnectionApiError',
          message: 'Lookup failed',
          status,
        },
      );
    },
  );

  it.each([
    null,
    {},
    { data: null },
    { data: {} },
    { data: { assets: null } },
    { data: { assets: {} } },
    { data: { assets: [null] } },
    ...['uuid', 'name', 'display_name', 'owner', 'asset_type', 'format', 'collection'].map(
      (field) => ({ data: { assets: [{ ...asset, [field]: undefined }] } }),
    ),
    ...['uuid', 'name', 'display_name', 'owner', 'format', 'collection'].map((field) => ({
      data: { assets: [{ ...asset, [field]: 123 }] },
    })),
    { data: { assets: [{ ...asset, asset_type: 'model' }] } },
    { data: { assets: [{ ...asset, description: 123 }] } },
    { data: { assets: [asset, {}] } },
  ])('should reject a malformed response: %j', async (body) => {
    fetchMock.mockResolvedValue(response(200, JSON.stringify(body)));

    await expect(getConnectionAssets('')({}, 'test-project', connectionId)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('should reject invalid JSON', async () => {
    fetchMock.mockResolvedValue(response(200, 'invalid JSON'));

    await expect(getConnectionAssets('')({}, 'test-project', connectionId)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it.each([new Error('Network failure'), new DOMException('Aborted', 'AbortError')])(
    'should propagate request failures: %s',
    async (error) => {
      fetchMock.mockRejectedValue(error);

      await expect(getConnectionAssets('')({}, 'test-project', connectionId)).rejects.toBe(error);
    },
  );
});

describe('getConnectionCredentials', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('returns credential values from a valid response', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(
        response(200, JSON.stringify({ data: { credentials: { URI: 'postgres://db' } } })),
      );
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnectionCredentials('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).resolves.toEqual({ credentials: { URI: 'postgres://db' } });
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440001/credentials?namespace=test-project',
      { method: 'GET', headers: undefined, signal: undefined, cache: 'no-store' },
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('preserves HTTP 403 failures', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(403, '{"error":{"code":"403","message":"Access forbidden"}}'));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnectionCredentials('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toBeInstanceOf(ConnectionApiError);
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it.each([
    ['a non-mod-arch response', false, { data: { credentials: {} } }],
    ['missing credentials', true, { data: {} }],
    ['array credentials', true, { data: { credentials: [] } }],
    ['non-empty array credentials', true, { data: { credentials: ['postgres://db'] } }],
    ['non-string credential values', true, { data: { credentials: { URI: 123 } } }],
  ])('rejects %s', async (_description, isResponse, body) => {
    mockIsModArchResponse.mockReturnValue(isResponse);
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify(body)));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      getConnectionCredentials('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001'),
    ).rejects.toThrow('Invalid response format');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});

describe('updateConnection', () => {
  const updatedConnection = {
    metadata: { id: '550e8400-e29b-41d4-a716-446655440001' },
    resource: {
      name: 'warehouse-renamed',
      data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
      format: 'tabular' as const,
      credentials_ref: { secret: 'warehouse' },
    },
    status: { state: 'ready' as const },
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockIsModArchResponse.mockReturnValue(true);
  });

  it('sends a PATCH request and returns the updated connection', async () => {
    const opts = { signal: new AbortController().signal };
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(200, JSON.stringify({ data: updatedConnection })));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });
    const updateRequest = {
      name: 'warehouse-renamed',
      description: null,
      properties: { region: 'us-east-2' },
      credentials: { URI: 'postgres://new' },
    };

    await expect(
      updateConnection('/data-connect-hub')(
        opts,
        'test-project',
        '550e8400-e29b-41d4-a716-446655440001',
        updateRequest,
      ),
    ).resolves.toEqual(updatedConnection);
    expect(fetchMock).toHaveBeenCalledWith(
      '/data-connect-hub/data-connect-hub/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=test-project',
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json;charset=UTF-8' },
        body: JSON.stringify(updateRequest),
        signal: opts.signal,
      },
    );
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });

  it('preserves HTTP errors from the BFF', async () => {
    const fetchMock = jest
      .fn<(input: RequestInfo | URL, init?: RequestInit) => Promise<Response>>()
      .mockResolvedValue(response(403, '{"error":{"code":"403","message":"Access forbidden"}}'));
    Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetchMock });

    await expect(
      updateConnection('')({}, 'test-project', '550e8400-e29b-41d4-a716-446655440001', {
        name: 'warehouse-renamed',
      }),
    ).rejects.toThrow('Access forbidden');
    delete (globalThis as { fetch?: typeof fetch }).fetch;
  });
});
