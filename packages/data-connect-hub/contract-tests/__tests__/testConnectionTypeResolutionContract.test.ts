/**
 * @jest-environment node
 */
import { resolve } from 'path';
import {
  ContractApiClient,
  loadOpenAPISchema,
  startGoTestFixture,
  type GoTestFixture,
} from '@odh-dashboard/contract-tests';

describe('Connection list and type resolution contracts', () => {
  const schema = loadOpenAPISchema('api/openapi/data-connect-hub.yaml');
  let fixture: GoTestFixture | undefined;
  let client: ContractApiClient;

  beforeAll(async () => {
    fixture = await startGoTestFixture({
      bffDir: resolve(__dirname, '../../bff'),
      packagePath: './internal/api',
      testName: 'TestConnectionTypeResolutionContractServer',
    });
    client = new ContractApiClient({ baseUrl: fixture.url });
  }, 180000);

  afterAll(async () => fixture?.stop());

  describe.each([
    ['connections', '/api/v1/connections'],
    ['connection-types', '/api/v1/connection-types'],
    ['connection-types', '/api/v1/connections', '&resolve_connection_types=true'],
  ])('Upstream %s envelope for %s %s', (target, path, query = '') => {
    it.each(['null', 'missing', 'non-array', 'malformed'])(
      'should return a structured error for %s items without partial data',
      async (invalid) => {
        const result = await client.get(`${path}?namespace=envelope-${target}-${invalid}${query}`);
        expect(result.success).toBe(false);
        if (!result.success) {
          expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
            ref: '#/components/responses/InternalServerError/content/application~1json/schema',
            status: 500,
          });
          expect(result.error.data).toEqual({
            error: {
              code: 'UPSTREAM_INVALID_RESPONSE',
              message: 'Data Connect Hub returned an invalid response',
            },
          });
        }
      },
    );

    if (!query) {
      it('should preserve a successful empty list', async () => {
        const result = await client.get(`${path}?namespace=envelope-${target}-empty`);
        expect(result).toMatchContract(schema, {
          ref: `#/components/responses/${
            target === 'connections' ? 'ConnectionsResponse' : 'ConnectionTypesResponse'
          }/content/application~1json/schema`,
          status: 200,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.data).toEqual({ data: [] });
        }
      });
    }
  });

  describe.each(['', '&resolve_connection_types=false', '&resolve_connection_types=true'])(
    'List validation with query %s',
    (query) => {
      it('should reject an invalid item after a valid item without partial data', async () => {
        const result = await client.get(`/api/v1/connections?namespace=invalid-connection${query}`);
        expect(result.success).toBe(false);
        if (!result.success) {
          expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
            ref: '#/components/responses/InternalServerError/content/application~1json/schema',
            status: 500,
          });
          expect(result.error.data).not.toHaveProperty('data');
        }
      });

      it('should preserve a successful empty list', async () => {
        const result = await client.get(`/api/v1/connections?namespace=empty-connections${query}`);
        expect(result).toMatchContract(schema, {
          ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
          status: 200,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.data).toEqual({ data: [] });
        }
      });
    },
  );

  it.each(['missing-types', 'mixed-types'])(
    'should preserve connections with unavailable types in %s',
    async (namespace) => {
      const result = await client.get(
        `/api/v1/connections?namespace=${namespace}&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const { data } = result.response;
        if (namespace === 'mixed-types') {
          expect(data).toHaveProperty('data.length', 2);
          expect(data).toHaveProperty(
            'data.0.resource.data_connection_type.metadata.id',
            '550e8400-e29b-41d4-a716-446655440003',
          );
        } else {
          expect(data).toHaveProperty('data.length', 1);
        }
        const unresolvedPath = namespace === 'mixed-types' ? 'data.1' : 'data.0';
        expect(data).toHaveProperty(
          `${unresolvedPath}.resource.data_connection_type_id`,
          namespace === 'mixed-types'
            ? '550e8400-e29b-41d4-a716-446655440004'
            : '550e8400-e29b-41d4-a716-446655440003',
        );
        expect(data).not.toHaveProperty(`${unresolvedPath}.resource.data_connection_type`);
      }
    },
  );

  it('should return an existing connection without a missing referenced type on detail', async () => {
    const result = await client.get(
      '/api/v1/connections/550e8400-e29b-41d4-a716-446655440001?namespace=missing-types&resolve_connection_types=true',
    );
    expect(result).toMatchContract(schema, {
      ref: '#/components/responses/ConnectionResponse/content/application~1json/schema',
      status: 200,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.response.data).toHaveProperty(
        'data.metadata.id',
        '550e8400-e29b-41d4-a716-446655440001',
      );
      expect(result.response.data).toHaveProperty(
        'data.resource.data_connection_type_id',
        '550e8400-e29b-41d4-a716-446655440003',
      );
      expect(result.response.data).not.toHaveProperty('data.resource.data_connection_type');
    }
  });

  describe.each([
    'unrelated-missing-property',
    'unrelated-invalid-value',
    'unrelated-invalid-shape',
  ])('Malformed unrelated type in %s', (namespace) => {
    it('should resolve referenced types without discarding connections', async () => {
      const result = await client.get(
        `/api/v1/connections?namespace=${namespace}&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty('data.length', 1);
        expect(result.response.data).toHaveProperty(
          'data.0.resource.data_connection_type.metadata.id',
          '550e8400-e29b-41d4-a716-446655440003',
        );
      }
    });

    it('should omit the malformed type from the available types', async () => {
      const result = await client.get(`/api/v1/connection-types?namespace=${namespace}`);
      expect(result).toMatchContract(schema, {
        ref: '#/components/responses/ConnectionTypesResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty('data.length', 1);
        expect(result.response.data).toHaveProperty(
          'data.0.metadata.id',
          '550e8400-e29b-41d4-a716-446655440003',
        );
      }
    });
  });

  it.each(['missing-metadata-id', 'invalid-type-id'])(
    'should preserve connections when a type has an unusable ID (%s)',
    async (namespace) => {
      const result = await client.get(
        `/api/v1/connections?namespace=${namespace}&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: '#/components/responses/ConnectionsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          'data.0.resource.data_connection_type_id',
          '550e8400-e29b-41d4-a716-446655440003',
        );
        expect(result.response.data).not.toHaveProperty('data.0.resource.data_connection_type');
      }
    },
  );

  describe.each([
    { name: 'list', suffix: '', response: 'ConnectionsResponse', dataPath: 'data.0' },
    {
      name: 'detail',
      suffix: '/550e8400-e29b-41d4-a716-446655440001',
      response: 'ConnectionResponse',
      dataPath: 'data',
    },
  ])('$name', ({ suffix, response, dataPath }) => {
    it.each(['ready', 'ingestion_not_ready', 'not_ready'])(
      'should preserve the supported state %s',
      async (state) => {
        const namespace = `state-${state.replace(/_/g, '-')}`;
        const result = await client.get(`/api/v1/connections${suffix}?namespace=${namespace}`);
        expect(result).toMatchContract(schema, {
          ref: `#/components/responses/${response}/content/application~1json/schema`,
          status: 200,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.data).toHaveProperty(`${dataPath}.status.state`, state);
        }
      },
    );

    it('should reject an unsupported nonempty state without returning data', async () => {
      const result = await client.get(`/api/v1/connections${suffix}?namespace=state-pending`);
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
          ref: '#/components/responses/InternalServerError/content/application~1json/schema',
          status: 500,
        });
        expect(result.error.data).not.toHaveProperty('data');
      }
    });

    it.each(['omitted', 'null'])(
      'should reject %s credentials_fields without returning partial data',
      async (namespace) => {
        const result = await client.get(
          `/api/v1/connections${suffix}?namespace=${namespace}&resolve_connection_types=true`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
            ref: '#/components/responses/InternalServerError/content/application~1json/schema',
            status: 500,
          });
          expect(result.error.data).not.toHaveProperty('data');
        }
      },
    );

    it('should preserve an empty credentials_fields array', async () => {
      const result = await client.get(
        `/api/v1/connections${suffix}?namespace=empty&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: `#/components/responses/${response}/content/application~1json/schema`,
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          `${dataPath}.resource.data_connection_type.resource.credentials_fields`,
          [],
        );
      }
    });

    it.each([
      ...(suffix ? ['missing-metadata-id', 'invalid-type-id'] : []),
      'missing-metadata-created-at',
      'missing-metadata-updated-at',
      'missing-resource-name',
      'missing-resource-provider',
      'missing-field-name',
      'missing-field-label',
      'missing-field-required',
      'missing-field-type',
      'missing-enum-value',
      'missing-enum-label',
      'null-enum-value',
      'null-enum-label',
      'invalid-enum-value',
      'invalid-enum-label',
      'invalid-enum-item',
      'null-metadata-created-at',
      'null-field-required',
      'invalid-created-at',
      'invalid-updated-at',
    ])('should reject an invalid resolved type (%s) without returning data', async (namespace) => {
      const result = await client.get(
        `/api/v1/connections${suffix}?namespace=${namespace}&resolve_connection_types=true`,
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(schema, {
          ref: '#/components/responses/InternalServerError/content/application~1json/schema',
          status: 500,
        });
        expect(result.error.data).not.toHaveProperty('data');
      }
    });

    it('should preserve empty enum value and label strings', async () => {
      const result = await client.get(
        `/api/v1/connections${suffix}?namespace=empty-enum-strings&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: `#/components/responses/${response}/content/application~1json/schema`,
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          `${dataPath}.resource.data_connection_type.resource.credentials_fields.0.enum_values`,
          [{ value: '', label: '' }],
        );
      }
    });

    it('should preserve a credential field with required=false', async () => {
      const result = await client.get(
        `/api/v1/connections${suffix}?namespace=optional-credential&resolve_connection_types=true`,
      );
      expect(result).toMatchContract(schema, {
        ref: `#/components/responses/${response}/content/application~1json/schema`,
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toHaveProperty(
          `${dataPath}.resource.data_connection_type.resource.credentials_fields.0.required`,
          false,
        );
      }
    });
  });
});
