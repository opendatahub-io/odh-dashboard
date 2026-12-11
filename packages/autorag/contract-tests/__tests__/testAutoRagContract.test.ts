/* eslint-disable camelcase */
/**
 * @jest-environment node
 */
import {
  ContractApiClient,
  ContractSchemaValidator,
  loadOpenAPISchema,
} from '@odh-dashboard/contract-tests';

describe('AutoRAG API Contract Tests', () => {
  const baseUrl = process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080';
  const apiClient = new ContractApiClient({
    baseUrl,
    defaultHeaders: {
      'kubeflow-userid': 'dev-user@example.com',
      'kubeflow-groups': 'system:masters',
    },
  });

  const apiSchema = loadOpenAPISchema('api/openapi/autorag.yaml');

  const NS = 'my-project';
  const NS_NO_DSPA = 'no-dspa';
  const SECRET = 'data-connection';
  const MAAS_SECRET = 'maas';
  const BUCKET = 's3-bucket';

  const SUCCEEDED_RUN = 'e78c5f2a-5726-4e1c-bcb6-60434e77e453';

  describe('OpenAPI schema', () => {
    it('documents string and message-array input values, but not null', () => {
      const components = apiSchema.components as Record<string, unknown>;
      const schemas = components.schemas as Record<string, unknown>;
      const responsesRequest = schemas.ResponsesRequest as Record<string, unknown>;
      const properties = responsesRequest.properties as Record<string, unknown>;
      const input = properties.input as Record<string, unknown>;
      const inputVariants = input.anyOf as Array<Record<string, unknown>>;
      const tools = properties.tools as Record<string, unknown>;
      const toolItem = tools.items as Record<string, unknown>;
      const toolProperties = toolItem.properties as Record<string, unknown>;
      const rankingOptions = toolProperties.ranking_options as Record<string, unknown>;
      const rankingProperties = rankingOptions.properties as Record<string, unknown>;

      expect(inputVariants).toHaveLength(2);
      expect(inputVariants).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ type: 'string' }),
          expect.objectContaining({ type: 'array' }),
        ]),
      );
      expect(properties.model).toEqual(
        expect.objectContaining({ type: 'string', minLength: 1, pattern: '\\S' }),
      );
      expect(properties.max_output_tokens).toEqual(
        expect.objectContaining({ type: 'integer', minimum: 0, maximum: 4096, default: 2048 }),
      );
      expect(responsesRequest.required).toEqual(
        expect.arrayContaining(['model', 'input', 'tools', 'metadata']),
      );
      expect((properties.metadata as { required: string[] }).required).toContain('embedding_model');
      expect((properties.tools as { minItems: number }).minItems).toBe(1);
      expect(rankingProperties.ranker_k).toEqual(
        expect.objectContaining({
          type: 'number',
          minimum: 0,
          exclusiveMinimum: true,
          maximum: 16384,
          exclusiveMaximum: true,
        }),
      );

      const modelSchemaValidator = new ContractSchemaValidator();
      modelSchemaValidator.loadSchema(
        'ResponsesRequestModel',
        properties.model as Record<string, unknown>,
      );

      expect(modelSchemaValidator.validateResponse('   ', 'ResponsesRequestModel').valid).toBe(
        false,
      );
      expect(
        modelSchemaValidator.validateResponse('test-model', 'ResponsesRequestModel').valid,
      ).toBe(true);
    });
  });

  describe('Health Check Endpoint', () => {
    it('should return health status', async () => {
      const result = await apiClient.get('/healthcheck');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.status).toBe(200);
      }
    });
  });

  describe('Responses Endpoint', () => {
    const request = {
      model: 'test-model',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'What is RAG?' }],
        },
      ],
      tools: [{ type: 'file_search', vector_store_ids: ['vs-test'] }],
      metadata: { embedding_model: 'embedding-model' },
    };

    it('should reject a request without the canonical database secret query parameter', async () => {
      const result = await apiClient.post(
        `/api/v1/responses?namespace=${NS}&vectorDbSecretName=legacy&maasSecretName=${MAAS_SECRET}`,
        request,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
      expect(result.error?.data).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({
            code: '400',
            message: expect.any(String),
          }),
        }),
      );
    });

    it('should reject a request missing the database secret query parameter', async () => {
      const result = await apiClient.post(
        `/api/v1/responses?namespace=${NS}&maasSecretName=${MAAS_SECRET}`,
        request,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
      expect(result.error?.data).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({ code: '400', message: expect.any(String) }),
        }),
      );
    });

    it('should reject a request missing the model', async () => {
      const requestWithoutModel = { ...request };
      delete (requestWithoutModel as { model?: string }).model;
      const result = await apiClient.post(
        `/api/v1/responses?namespace=${NS}&dbSecretName=${SECRET}&maasSecretName=${MAAS_SECRET}`,
        requestWithoutModel,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
      expect(result.error?.data).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({ code: '400', message: expect.any(String) }),
        }),
      );
    });

    it('should reject an explicit null input', async () => {
      const result = await apiClient.post(
        `/api/v1/responses?namespace=${NS}&dbSecretName=${SECRET}&maasSecretName=${MAAS_SECRET}`,
        { ...request, input: null },
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
      expect(result.error?.data).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({ code: '400', message: expect.any(String) }),
        }),
      );
    });

    it('should reject max_output_tokens above the documented cap', async () => {
      const result = await apiClient.post(
        `/api/v1/responses?namespace=${NS}&dbSecretName=${SECRET}&maasSecretName=${MAAS_SECRET}`,
        { ...request, max_output_tokens: 4097 },
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
      expect(result.error?.data).toEqual(
        expect.objectContaining({
          error: expect.objectContaining({ code: '400', message: expect.any(String) }),
        }),
      );
    });
  });

  describe('User Endpoint', () => {
    it('should retrieve current user information', async () => {
      const result = await apiClient.get('/api/v1/user');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/ConfigResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Namespaces Endpoint', () => {
    it('should successfully retrieve namespaces', async () => {
      const result = await apiClient.get('/api/v1/namespaces');
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.status).toBe(200);
      }
    });
  });

  describe('MaaS Models Endpoint', () => {
    it('should retrieve user MaaS subscriptions', async () => {
      const result = await apiClient.get(`/api/v1/maas/subscriptions?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/MaaSSubscriptionsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should retrieve models filtered by subscription', async () => {
      const result = await apiClient.get(
        `/api/v1/maas/models?namespace=${NS}&subscription=default-subscription`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/MaaSModelsResponse/content/application~1json/schema',
        status: 200,
      });
      if (result.success) {
        const responseData = result.response.data as {
          data: { models: Array<{ id: string }> };
        };
        expect(responseData.data.models).toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'granite-3-8b-instruct' })]),
        );
        expect(responseData.data.models).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'other-subscription-model' })]),
        );
      }
    });

    it('should retrieve the unfiltered MaaS models list', async () => {
      const result = await apiClient.get(
        `/api/v1/maas/models?namespace=${NS}&secretName=${MAAS_SECRET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/MaaSModelsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get(`/api/v1/maas/models?secretName=${MAAS_SECRET}`);
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should return 400 when secretName parameter is missing', async () => {
      const result = await apiClient.get(`/api/v1/maas/models?namespace=${NS}`);
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should return 400 when both MaaS selectors are provided', async () => {
      const result = await apiClient.get(
        `/api/v1/maas/models?namespace=${NS}&secretName=${MAAS_SECRET}&subscription=default-subscription`,
      );
      expect(result.success).toBe(false);
      if (!result.success) {
        expect({ status: result.error.status, data: result.error.data }).toMatchContract(
          apiSchema,
          {
            ref: '#/components/responses/BadRequest/content/application~1json/schema',
            status: 400,
          },
        );
      }
    });
  });

  describe('Secrets Endpoint', () => {
    it('should retrieve all secrets', async () => {
      const result = await apiClient.get(`/api/v1/secrets?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const secrets = (
          result.response.data as {
            data: {
              name: string;
              data: Record<string, string>;
              databaseProviders?: string[];
            }[];
          }
        ).data;
        const byName = (name: string) => secrets.find((secret) => secret.name === name);
        expect(byName('vector-db')?.databaseProviders).toEqual(['milvus']);
        expect(byName('pgvector-legacy-key')?.databaseProviders).toEqual(['pgvector']);
        expect(byName('neo4j')?.databaseProviders).toEqual(['neo4j']);
        expect(byName('ambiguous-database')?.databaseProviders).toEqual(['milvus', 'neo4j']);
        for (const name of [
          'milvus-empty-uri',
          'milvus-whitespace-uri',
          'pgvector-empty-password',
          'pgvector-whitespace-host',
          'neo4j-empty-password',
          'neo4j-whitespace-uri',
        ]) {
          expect(byName(name)?.databaseProviders).toBeUndefined();
        }
        expect(JSON.stringify(secrets)).not.toContain('https://milvus.example.com:19530');
        expect(JSON.stringify(secrets)).not.toContain('fake-pgvector-password');
        expect(JSON.stringify(secrets)).not.toContain('fake-neo4j-password');
      }
    });

    it('should retrieve storage secrets when type=storage', async () => {
      const result = await apiClient.get(`/api/v1/secrets?namespace=${NS}&type=storage`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should classify only Neo4j secrets containing both URI and password', async () => {
      const result = await apiClient.get(
        `/api/v1/secrets?namespace=${NS}&type=database&provider=neo4j`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const secrets = (
          result.response.data as {
            data: { name: string; databaseProviders?: string[] }[];
          }
        ).data;
        expect(secrets.map((secret) => secret.name)).toEqual(['neo4j', 'neo4j-legacy-key']);
        expect(secrets.map((secret) => secret.databaseProviders)).toEqual([['neo4j'], ['neo4j']]);
      }
    });

    it('should classify canonical and legacy Milvus secrets and redact certificate values', async () => {
      const result = await apiClient.get(`/api/v1/secrets?namespace=${NS}&type=vector-db`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const secrets = (
          result.response.data as {
            data: { name: string; data: Record<string, string>; databaseProviders?: string[] }[];
          }
        ).data;
        expect(secrets.map((secret) => secret.name)).toEqual([
          'vector-db',
          'legacy-milvus',
          'pgvector-legacy-key',
          'ambiguous-database',
        ]);
        expect(secrets[0].data).toHaveProperty('MILVUS_CA_CERT', '[REDACTED]');
        expect(secrets[0].data).not.toHaveProperty('MILVUS_SERVER_CERT');
        expect(secrets[1].data).toHaveProperty('MILVUS_SERVER_CERT', '[REDACTED]');
        expect(secrets.find((secret) => secret.name === 'vector-db')?.databaseProviders).toEqual([
          'milvus',
        ]);
        expect(
          secrets.find((secret) => secret.name === 'pgvector-legacy-key')?.databaseProviders,
        ).toEqual(['pgvector']);
        expect(
          secrets.find((secret) => secret.name === 'pgvector-legacy-key')?.data,
        ).toHaveProperty('MILVUS_SERVER_CERT', '[REDACTED]');
        expect(
          secrets.find((secret) => secret.name === 'ambiguous-database')?.databaseProviders,
        ).toEqual(['milvus', 'neo4j']);
        const responsePayload = JSON.stringify(secrets);
        expect(responsePayload).not.toContain('canonical-ca-certificate');
        expect(responsePayload).not.toContain('legacy-certificate');
        expect(responsePayload).not.toContain('fake-neo4j-password');
      }
    });

    it.each([
      ['milvus', ['vector-db', 'legacy-milvus']],
      ['pgvector', ['pgvector-legacy-key']],
    ])('should classify only non-empty %s credentials', async (provider, expectedNames) => {
      const result = await apiClient.get(
        `/api/v1/secrets?namespace=${NS}&type=database&provider=${provider}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const secrets = (
          result.response.data as {
            data: { name: string; databaseProviders?: string[] }[];
          }
        ).data;
        expect(secrets.map((secret) => secret.name)).toEqual(expectedNames);
        expect(secrets.every((secret) => secret.databaseProviders?.length === 1)).toBe(true);
        expect(secrets.map((secret) => secret.name)).not.toEqual(
          expect.arrayContaining([
            'milvus-empty-uri',
            'milvus-whitespace-uri',
            'pgvector-empty-password',
            'pgvector-whitespace-host',
            'neo4j-empty-password',
            'neo4j-whitespace-uri',
          ]),
        );
      }
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get('/api/v1/secrets');
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('Secret Data Endpoint', () => {
    it('should retrieve a single secret with base64-encoded values', async () => {
      const result = await apiClient.get(`/api/v1/secret/${SECRET}?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretDataResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get(`/api/v1/secret/${SECRET}`);
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('S3 File Download Endpoint', () => {
    const SEED_FILE =
      'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json';

    it('should successfully download a file', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(SEED_FILE)}?namespace=${NS}&secretName=${SECRET}`,
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.status).toBe(200);
      }
    });

    it('should download via DSPA mode when secretName is omitted', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(SEED_FILE)}?namespace=${NS}`,
      );
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.status).toBe(200);
      }
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(SEED_FILE)}?secretName=${SECRET}&bucket=${BUCKET}`,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should return 404 when namespace has no DSPA and secretName is omitted', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(SEED_FILE)}?namespace=${NS_NO_DSPA}`,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(404);
    });
  });

  describe('S3 Files Endpoint', () => {
    describe('Error Cases - Missing Parameters', () => {
      it('should return 400 when namespace parameter is missing', async () => {
        const result = await apiClient.get(
          '/api/v1/s3/files?secretName=test-secret&bucket=my-bucket',
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should fall back to DSPA mode when secretName parameter is omitted', async () => {
        const result = await apiClient.get(`/api/v1/s3/files?namespace=${NS}`);
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 when bucket parameter is missing and secret has no AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should return 400 when all parameters are missing', async () => {
        const result = await apiClient.get('/api/v1/s3/files');
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });
    });
    describe('Error Cases - Empty Parameters', () => {
      it('should return 400 for empty namespace', async () => {
        const result = await apiClient.get(
          '/api/v1/s3/files?namespace=&secretName=test-secret&bucket=my-bucket',
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should fall back to DSPA mode for empty secretName', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=&bucket=${BUCKET}`,
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 for empty bucket when secret has no AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret&bucket=`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });
    });
    describe('Error Cases - Secret Issues', () => {
      it('should return 404 when secret does not exist', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=non-existent-secret&bucket=my-bucket`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(404);
        }
      });

      it('should return 404 when DSPA fallback fails in namespace without DSPA', async () => {
        const result = await apiClient.get(`/api/v1/s3/files?namespace=${NS_NO_DSPA}`);
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(404);
        }
      });
    });
    describe('Bucket Parameter Fallback', () => {
      it('should accept request without bucket query parameter when secret has AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      }, 8000);

      it('should allow bucket query parameter to override secret AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      }, 8000);
    });
    describe('Search parameters handling', () => {
      const searchParamsUri = `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket`;

      describe('path parameter', () => {
        it('should accept request with valid path parameter', async () => {
          const result = await apiClient.get(`${searchParamsUri}&path=folder/subfolder`);
          expect(result).toMatchContract(apiSchema, {
            ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
            status: 200,
          });
        }, 8000);

        it('should return 400 when path is provided but empty', async () => {
          const result = await apiClient.get(`${searchParamsUri}&path=`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });
      });

      describe('search parameter', () => {
        it('should accept request with valid search parameter', async () => {
          const result = await apiClient.get(`${searchParamsUri}&search=myfile`);
          expect(result).toMatchContract(apiSchema, {
            ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
            status: 200,
          });
        }, 8000);

        it('should return 400 when search contains slash characters', async () => {
          const result = await apiClient.get(`${searchParamsUri}&search=folder/file`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });
      });

      describe('next parameter', () => {
        it('should accept request with valid next parameter', async () => {
          const result = await apiClient.get(`${searchParamsUri}&next=some-continuation-token`);
          expect(result).toMatchContract(apiSchema, {
            ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
            status: 200,
          });
        }, 8000);

        it('should return 400 when next is provided but empty', async () => {
          const result = await apiClient.get(`${searchParamsUri}&next=`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });
      });

      describe('limit parameter', () => {
        it('should accept request with valid limit parameter', async () => {
          const result = await apiClient.get(`${searchParamsUri}&limit=20`);
          expect(result).toMatchContract(apiSchema, {
            ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
            status: 200,
          });
        }, 8000);

        it('should return 400 when limit is zero', async () => {
          const result = await apiClient.get(`${searchParamsUri}&limit=0`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });

        it('should return 400 when limit is negative', async () => {
          const result = await apiClient.get(`${searchParamsUri}&limit=-1`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });

        it('should return 400 when limit exceeds 1000', async () => {
          const result = await apiClient.get(`${searchParamsUri}&limit=1001`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });

        it('should return 400 when limit is not a number', async () => {
          const result = await apiClient.get(`${searchParamsUri}&limit=abc`);
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.status).toBe(400);
          }
        });
      });
    });

    describe('Success Cases', () => {
      it('should retrieve files list with bucket from secret', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should retrieve files list with explicit bucket parameter', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should return response with expected S3 list objects structure', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
        expect(result.success).toBe(true);
      });

      it('should retrieve files with path parameter', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&path=autorag%20input%20data`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should retrieve files with search parameter', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&search=myfile`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should retrieve files with limit parameter', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&limit=10`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should retrieve files with next (continuation token) parameter', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&next=some-token`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should retrieve files with combined path, search, and limit parameters', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files?namespace=${NS}&secretName=test-secret-with-bucket&path=autorag%20input%20data&search=report&limit=5`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
          status: 200,
        });
      });
    });
  });

  describe('Enable Managed Pipelines Endpoint', () => {
    describe('Success Cases', () => {
      it('should return 200 when enabling managed pipelines on a namespace with a DSPA', async () => {
        const result = await apiClient.post(
          `/api/v1/managed-pipelines/enable?namespace=${NS}`,
          undefined,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/EnableManagedPipelinesResponse/content/application~1json/schema',
          status: 200,
        });
      });
    });

    describe('Error Cases', () => {
      it('should return 400 when namespace query parameter is missing', async () => {
        const result = await apiClient.post('/api/v1/managed-pipelines/enable', undefined);
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should return 404 when no DSPA exists in namespace', async () => {
        const result = await apiClient.post(
          `/api/v1/managed-pipelines/enable?namespace=${NS_NO_DSPA}`,
          undefined,
        );
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(404);
      });
    });
  });

  describe('List Managed Pipelines Endpoint', () => {
    it('should return discovered managed pipelines', async () => {
      const result = await apiClient.get(`/api/v1/managed-pipelines?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/ManagedPipelinesResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when namespace query parameter is missing', async () => {
      const result = await apiClient.get('/api/v1/managed-pipelines');
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('Create Indexing Pipeline Run Endpoint', () => {
    it('should create an indexing pipeline run with required fields', async () => {
      const result = await apiClient.post(`/api/v1/indexing-pipeline-runs?namespace=${NS}`, {
        display_name: 'contract-indexing-run',
        parameters: {
          embedding_model_id: 'vllm-embedding/ibm-granite/granite-embedding-english-r2',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_key: 'autorag input data/pdf/bank_policies_pdf/documents',
          maas_secret_name: 'maas',
          db_secret_name: 'database',
          chunk_size: 512,
          chunk_overlap: 50,
          chunking_method: 'recursive',
        },
      });
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 for missing required fields', async () => {
      const result = await apiClient.post(`/api/v1/indexing-pipeline-runs?namespace=${NS}`, {
        display_name: 'incomplete-indexing-run',
      });
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('Pipeline Server Status Endpoint', () => {
    it('should return 200 with a ready status on a namespace with a DSPA', async () => {
      const result = await apiClient.get(`/api/v1/pipeline-server/status?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/PipelineServerStatusResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 200 with a not-found status when no DSPA exists in namespace', async () => {
      const result = await apiClient.get(`/api/v1/pipeline-server/status?namespace=${NS_NO_DSPA}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/PipelineServerStatusResponse/content/application~1json/schema',
        status: 200,
      });
      expect((result.response.data as { data: { status: string } }).data.status).toBe('not-found');
    });

    it('should return 400 when namespace query parameter is missing', async () => {
      const result = await apiClient.get('/api/v1/pipeline-server/status');
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('S3 File Upload Endpoint', () => {
    const buildFormDataWithFile = (): FormData => {
      const form = new FormData();
      form.append(
        'file',
        new Blob(['test content'], { type: 'application/octet-stream' }),
        'file.pdf',
      );
      return form;
    };

    it('should return 201 on successful upload', async () => {
      const form = buildFormDataWithFile();
      const result = await apiClient.postFormData(
        `/api/v1/s3/files/file.pdf?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3UploadSuccess',
        status: 201,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const form = buildFormDataWithFile();
      const result = await apiClient.postFormData(
        `/api/v1/s3/files/file.pdf?secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should return 400 when request body has no file part', async () => {
      const form = new FormData();
      form.append('other', 'value');
      const result = await apiClient.postFormData(
        `/api/v1/s3/files/file.pdf?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('Pipeline Runs Endpoints', () => {
    describe('List Pipeline Runs', () => {
      it('should retrieve pipeline runs list', async () => {
        const result = await apiClient.get(`/api/v1/pipeline-runs?namespace=${NS}`);
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/PipelineRunsResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should support pagination parameters', async () => {
        const result = await apiClient.get(
          `/api/v1/pipeline-runs?namespace=${NS}&pageSize=10&page=1`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/PipelineRunsResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should return 404 when namespace has no DSPA', async () => {
        const result = await apiClient.get(`/api/v1/pipeline-runs?namespace=${NS_NO_DSPA}`);
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(404);
      });
    });

    describe('Get Single Pipeline Run', () => {
      it('should retrieve a single pipeline run by ID', async () => {
        const result = await apiClient.get(
          `/api/v1/pipeline-runs/${SUCCEEDED_RUN}?namespace=${NS}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/PipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should reject non-existent run ID', async () => {
        const result = await apiClient.get(
          `/api/v1/pipeline-runs/non-existent-run-id?namespace=${NS}`,
        );
        expect(result.success).toBe(false);
      });
    });

    describe('Create Pipeline Run', () => {
      const validCreateRunRequest = {
        test_data_secret_name: SECRET,
        test_data_bucket_name: BUCKET,
        test_data_key:
          'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
        input_data_secret_name: SECRET,
        input_data_bucket_name: BUCKET,
        input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
        maas_secret_name: MAAS_SECRET,
        db_secret_name: 'vector-db',
        embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
        generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
      };

      type RunEnvelope = {
        data: { runtime_config?: { parameters?: Record<string, unknown> } };
      };

      it('should create a pipeline run with required fields', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-run',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: [
            'autorag input data/pdf/bank_policies_pdf/documents',
            'autorag input data/pdf/bank_policies_pdf/archive',
          ],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
        if (result.success) {
          const parameters = (result.response.data as RunEnvelope).data.runtime_config?.parameters;
          expect(parameters?.input_data_keys).toEqual([
            'autorag input data/pdf/bank_policies_pdf/documents',
            'autorag input data/pdf/bank_policies_pdf/archive',
          ]);
          expect(parameters).not.toHaveProperty('input_data_key');
        }
      });

      it('should create a pipeline run with all optional fields', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'full-options-run',
          description: 'Run with all optional fields',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          optimization_metric: 'unitxt:answer_correctness',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should return 400 for missing required fields', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'incomplete-run',
        });
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should return 400 for invalid optimization metric', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'bad-metric-run',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
          optimization_metric: 'invalid_metric',
        });
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should reject RAGAS metrics for the speed preset', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          ...validCreateRunRequest,
          display_name: 'speed-ragas-metric-run',
          preset: 'speed',
          optimization_metric: 'ragas:faithfulness',
        });

        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should accept RAGAS metrics for the balanced preset', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          ...validCreateRunRequest,
          display_name: 'balanced-ragas-metric-run',
          preset: 'balanced',
          optimization_metric: 'ragas:faithfulness',
        });

        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
        if (result.success) {
          const parameters = (result.response.data as RunEnvelope).data.runtime_config?.parameters;
          expect(parameters?.optimization_metric).toBe('ragas:faithfulness');
        }
      });

      it.each([
        { name: 'default speed', preset: undefined, expected: 'unitxt:faithfulness' },
        { name: 'explicit speed', preset: 'speed', expected: 'unitxt:faithfulness' },
        { name: 'balanced', preset: 'balanced', expected: 'ragas:faithfulness' },
      ])('should normalize bare faithfulness for $name', async ({ name, preset, expected }) => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          ...validCreateRunRequest,
          display_name: `legacy-faithfulness-${name.replace(' ', '-')}-run`,
          ...(preset ? { preset } : {}),
          optimization_metric: 'faithfulness',
        });

        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
        if (result.success) {
          const parameters = (result.response.data as RunEnvelope).data.runtime_config?.parameters;
          expect(parameters?.optimization_metric).toBe(expected);
        }
      });

      it('should return 400 for blank input keys and model identifiers', async () => {
        const validRequest = {
          display_name: 'blank-entry-run',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
        };

        for (const request of [
          { ...validRequest, input_data_keys: [' \t'] },
          { ...validRequest, embedding_models: [' \t'] },
          { ...validRequest, generation_models: [' \t'] },
        ]) {
          const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, request);
          expect(result.success).toBe(false);
          expect(result.error?.status).toBe(400);
        }
      });

      it('should return 400 when a model is selected in both categories', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'overlapping-model-run',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['shared-model'],
          generation_models: ['shared-model'],
        });

        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });
    });

    describe('Terminate Pipeline Run', () => {
      let createdRunId: string;

      it('should create a run to terminate', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'terminate-target',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
        });
        expect(result.success).toBe(true);
        if (result.success) {
          type RunEnvelope = { data: { run_id: string } };
          createdRunId = (result.response.data as RunEnvelope).data.run_id;
          expect(createdRunId).toBeDefined();
        }
      });

      it('should terminate the newly created (PENDING) run', async () => {
        expect(createdRunId).toBeDefined();
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/${createdRunId}/terminate?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 when terminating a SUCCEEDED run', async () => {
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/${SUCCEEDED_RUN}/terminate?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should reject non-existent run ID', async () => {
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/non-existent-run-id/terminate?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(false);
      });
    });

    describe('Retry Pipeline Run', () => {
      let failedRunId: string;

      it('should create and terminate a run to produce a FAILED state', async () => {
        const createResult = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'retry-target',
          test_data_secret_name: SECRET,
          test_data_bucket_name: BUCKET,
          test_data_key:
            'autorag input data/pdf/bank_policies_pdf/all_bank_policies_eval_data_pdf.json',
          input_data_secret_name: SECRET,
          input_data_bucket_name: BUCKET,
          input_data_keys: ['autorag input data/pdf/bank_policies_pdf/documents'],
          maas_secret_name: MAAS_SECRET,
          db_secret_name: 'database',
          embedding_models: ['vllm-embedding/ibm-granite/granite-embedding-english-r2'],
          generation_models: ['vllm-inference/meta-llama/Llama-3.1-8B-Instruct'],
        });
        expect(createResult.success).toBe(true);
        if (createResult.success) {
          type RunEnvelope = { data: { run_id: string } };
          failedRunId = (createResult.response.data as RunEnvelope).data.run_id;
        }
        const terminateResult = await apiClient.post(
          `/api/v1/pipeline-runs/${failedRunId}/terminate?namespace=${NS}`,
          {},
        );
        expect(terminateResult.success).toBe(true);
        await new Promise<void>((resolve) => {
          setTimeout(resolve, 3000);
        });
      });

      it('should retry the FAILED run', async () => {
        expect(failedRunId).toBeDefined();
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/${failedRunId}/retry?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 when retrying a SUCCEEDED run', async () => {
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/${SUCCEEDED_RUN}/retry?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should reject non-existent run ID', async () => {
        const result = await apiClient.post(
          `/api/v1/pipeline-runs/non-existent-run-id/retry?namespace=${NS}`,
          {},
        );
        expect(result.success).toBe(false);
      });
    });

    describe('Delete Pipeline Run', () => {
      it('should delete a SUCCEEDED run', async () => {
        const result = await apiClient.delete(
          `/api/v1/pipeline-runs/${SUCCEEDED_RUN}?namespace=${NS}`,
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should reject non-existent run ID', async () => {
        const result = await apiClient.delete(
          `/api/v1/pipeline-runs/non-existent-run-id?namespace=${NS}`,
        );
        expect(result.success).toBe(false);
      });
    });
  });
});
