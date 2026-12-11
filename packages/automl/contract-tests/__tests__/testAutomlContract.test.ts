/* eslint-disable camelcase */
/**
 * @jest-environment node
 */
import { ContractApiClient, loadOpenAPISchema } from '@odh-dashboard/contract-tests';

describe('AutoML API Contract Tests', () => {
  const baseUrl = process.env.CONTRACT_MOCK_BFF_URL || 'http://localhost:8080';
  const apiClient = new ContractApiClient({
    baseUrl,
    defaultHeaders: {
      'kubeflow-userid': 'dev-user@example.com',
      'kubeflow-groups': 'system:masters',
    },
  });

  const apiSchema = loadOpenAPISchema('api/openapi/automl.yaml');

  const NS = 'my-project';
  const NS_NO_DSPA = 'no-dspa';
  const SECRET = 'data-connection';
  const BUCKET = 's3-bucket';

  const SUCCEEDED_RUN = '9ec21d90-baa0-4a6b-bb2a-40d9d4b43c54';
  const SUCCEEDED_RUN_2 = 'a4a27f0d-2cbd-4bb9-b501-335ca0ec14b2';
  const TABULAR_CSV_FILE = 'automl input data/TitanicFullMF.csv';
  const TIMESERIES_CSV_FILE = 'automl input data/timeseries/m4_hourly_subset_train.csv';
  const NESTED_CSV_FILE = TIMESERIES_CSV_FILE;

  const KNOWN_REGISTRY = '6fb09186-eb11-4b68-8e3a-8017fb3bf18f';
  const UNKNOWN_REGISTRY = '00000000-0000-0000-0000-000000000000';

  it.each([0, 99, 101])('should reject a schema response with %s sampled rows', (size) => {
    expect({
      data: {
        columns: [{ name: 'value', type: 'string', task_type: 'binary' }],
        parse_warnings: 0,
        sample_size: 100,
        sample_rows: Array.from({ length: size }, () => ['value']),
      },
    }).not.toMatchContract(apiSchema, { ref: '#/components/schemas/S3FileSchemaResponse' });
  });

  describe.each([
    {
      schema: 'CreateTabularRunRequest',
      task: { task_type: 'binary', label_column: 'label' },
    },
    {
      schema: 'CreateTimeSeriesRunRequest',
      task: { task_type: 'timeseries', target: 'target', timestamp_column: 'timestamp' },
    },
  ])('Optional test dataset pairing in $schema', ({ schema, task }) => {
    it.each([
      { name: 'neither field', testData: {}, accepted: true },
      {
        name: 'both fields',
        testData: { test_data_bucket_name: BUCKET, test_data_file_key: 'test.csv' },
        accepted: true,
      },
      { name: 'bucket only', testData: { test_data_bucket_name: BUCKET }, accepted: false },
      { name: 'key only', testData: { test_data_file_key: 'test.csv' }, accepted: false },
    ])('should validate $name', ({ testData, accepted }) => {
      const request = {
        display_name: 'test-dataset-pair',
        train_data_secret_name: SECRET,
        train_data_bucket_name: BUCKET,
        train_data_file_key: TABULAR_CSV_FILE,
        ...task,
        ...testData,
      };
      const contract = { ref: `#/components/schemas/${schema}` };
      if (accepted) {
        expect(request).toMatchContract(apiSchema, contract);
      } else {
        expect(request).not.toMatchContract(apiSchema, contract);
      }
    });
  });

  describe('Time series ID column contract', () => {
    const request = {
      display_name: 'contract-test-id-characters',
      train_data_secret_name: SECRET,
      train_data_bucket_name: BUCKET,
      train_data_file_key: TIMESERIES_CSV_FILE,
      task_type: 'timeseries',
      target: 'target',
      timestamp_column: 'timestamp',
    };
    const contract = { ref: '#/components/schemas/CreateTimeSeriesRunRequest' };

    it('should allow ID omission in the request schema', () => {
      expect(request).toMatchContract(apiSchema, contract);
    });

    it.each([
      ['ASCII', 'item_id', true],
      ['ASCII spaces', ' item id ', true],
      ['leading BOM', '\ufeffitem_id', true],
      ['leading BOM and whitespace', '\ufeff \titem_id\n', true],
      ['Unicode edge whitespace', '\u0085\u00a0item_id\u3000', true],
      ['non-ASCII name', '店', false],
      ['mixed name', 'item_店', false],
      ['accented name', 'café', false],
      ['emoji', 'item_😀', false],
      ['embedded Unicode whitespace', 'item\u00a0id', false],
      ['trailing BOM', 'item_id\ufeff', false],
      ['BOM after whitespace', ' \ufeffitem_id', false],
      ['empty', '', false],
      ['ASCII whitespace', ' \t\n', false],
      ['Unicode whitespace', '\u0085\u00a0\u3000', false],
      ['BOM only', '\ufeff', false],
    ])('should align the contract and BFF for %s', async (_name, idColumn, accepted) => {
      const body = { ...request, id_column: idColumn };
      if (accepted) {
        expect(body).toMatchContract(apiSchema, contract);
      } else {
        expect(body).not.toMatchContract(apiSchema, contract);
      }
      const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, body);
      if (accepted) {
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      } else {
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      }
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

  describe('Model Registries Endpoint', () => {
    it('should return model registries list', async () => {
      const result = await apiClient.get('/api/v1/model-registries');
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/ModelRegistriesResponse/content/application~1json/schema',
        status: 200,
      });
    });
  });

  describe('Secrets Endpoint', () => {
    it('should retrieve all secrets', async () => {
      const result = await apiClient.get(`/api/v1/secrets?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should retrieve storage secrets when type=storage', async () => {
      const result = await apiClient.get(`/api/v1/secrets?namespace=${NS}&type=storage`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/SecretsResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get('/api/v1/secrets');
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('S3 File Endpoint', () => {
    describe('Success Cases', () => {
      it('should successfully download a file from S3', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/paths/~1api~1v1~1s3~1files~1{key}/get/responses/200',
          status: 200,
        });
      }, 8000);
    });

    describe('Error Cases - Missing Parameters', () => {
      it('should return 400 when namespace parameter is missing', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?secretName=test-secret&bucket=my-bucket`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should fall back to DSPA mode when secretName parameter is omitted', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&bucket=${BUCKET}`,
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 when bucket parameter is missing and secret has no AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });
    });

    describe('Error Cases - Empty Parameters', () => {
      it('should return 400 for empty namespace', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=&secretName=test-secret&bucket=my-bucket`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should fall back to DSPA mode for empty secretName', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=&bucket=${BUCKET}`,
        );
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.response.status).toBe(200);
        }
      });

      it('should return 400 for empty bucket when secret has no AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret&bucket=`,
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
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=non-existent-secret&bucket=my-bucket`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(404);
        }
      });

      it('should return 404 when DSPA fallback fails in namespace without DSPA', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(TABULAR_CSV_FILE)}?namespace=${NS_NO_DSPA}`,
        );
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(404);
        }
      });
    });

    describe('Bucket Parameter Fallback', () => {
      it('should accept request without bucket query parameter when secret has AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret-with-bucket`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/paths/~1api~1v1~1s3~1files~1{key}/get/responses/200',
          status: 200,
        });
      }, 8000);

      it('should allow bucket query parameter to override secret AWS_S3_BUCKET', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret-with-bucket&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/paths/~1api~1v1~1s3~1files~1{key}/get/responses/200',
          status: 200,
        });
      }, 8000);
    });

    describe('Key Format Variations', () => {
      it('should handle key with spaces and special characters', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            TABULAR_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/paths/~1api~1v1~1s3~1files~1{key}/get/responses/200',
          status: 200,
        });
      }, 8000);

      it('should handle key with nested path segments', async () => {
        const result = await apiClient.get(
          `/api/v1/s3/files/${encodeURIComponent(
            NESTED_CSV_FILE,
          )}?namespace=${NS}&secretName=test-secret&bucket=${BUCKET}`,
        );
        expect(result).toMatchContract(apiSchema, {
          ref: '#/paths/~1api~1v1~1s3~1files~1{key}/get/responses/200',
          status: 200,
        });
      }, 8000);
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
      form.append('file', new Blob(['col1,col2\nval1,val2'], { type: 'text/csv' }), 'file.csv');
      return form;
    };

    it('should return 201 on successful upload', async () => {
      const form = buildFormDataWithFile();
      const result = await apiClient.postFormData(
        `/api/v1/s3/files/file.csv?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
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
        `/api/v1/s3/files/file.csv?secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should return 400 when request body has no file part', async () => {
      const form = new FormData();
      form.append('other', 'value');
      const result = await apiClient.postFormData(
        `/api/v1/s3/files/file.csv?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('S3 File Schema Endpoint', () => {
    const uploadRowCountFixture = async (filename: string, content: string): Promise<string> => {
      const form = new FormData();
      form.append('file', new Blob([content], { type: 'text/csv' }), filename);
      const uploaded = await apiClient.postFormData(
        `/api/v1/s3/files/${filename}?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
        form,
      );
      expect(uploaded).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3UploadSuccess',
        status: 201,
      });
      if (!uploaded.success) {
        throw new Error('CSV fixture upload failed');
      }
      return (uploaded.response.data as { key: string }).key;
    };

    it('should retrieve the total CSV row count separately from the schema sample', async () => {
      const key = await uploadRowCountFixture(
        'row-count-total.csv',
        `name,value\n${'a,1\n'.repeat(144)}`,
      );
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          key,
        )}?view=row-count&namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3FileRowCountResponse',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.response.data).toEqual({ data: { row_count: 144 } });
      }
    });

    it('should return a contracted CSV validation error for an oversized record', async () => {
      const key = await uploadRowCountFixture(
        'row-count-invalid.csv',
        `name\n${'a'.repeat(1 << 20)}\n`,
      );
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          key,
        )}?view=row-count&namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
      );
      expect(result.error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BadRequest/content/application~1json/schema',
        status: 400,
      });
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });

    it('should retrieve CSV column schema', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          TABULAR_CSV_FILE,
        )}?view=schema&namespace=${NS}&secretName=${SECRET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3FileSchemaResponse',
        status: 200,
      });
    });

    it('should return the inference sample as raw rows in schema column order', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          TABULAR_CSV_FILE,
        )}?view=schema&namespace=${NS}&secretName=${SECRET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3FileSchemaResponse',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const { data } = result.response.data as {
          data: { columns: unknown[]; sample_rows: string[][]; sample_size: number };
        };
        expect(data.sample_size).toBe(100);
        expect(data.sample_rows).toHaveLength(100);
        data.sample_rows.forEach((row) => expect(row).toHaveLength(data.columns.length));
      }
    });

    it('should handle nested path keys', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          NESTED_CSV_FILE,
        )}?view=schema&namespace=${NS}&secretName=${SECRET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/schemas/S3FileSchemaResponse',
        status: 200,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files/${encodeURIComponent(
          TABULAR_CSV_FILE,
        )}?view=schema&secretName=${SECRET}&bucket=${BUCKET}`,
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('S3 Files List Endpoint', () => {
    it('should list files from S3', async () => {
      const result = await apiClient.get(
        `/api/v1/s3/files?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should list only objects under the requested path prefix', async () => {
      const path = 'automl input data/timeseries/';
      const result = await apiClient.get(
        `/api/v1/s3/files?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}&path=${encodeURIComponent(
          path,
        )}`,
      );
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
        status: 200,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        const responseData = result.response.data as {
          data?: {
            prefix?: string;
            contents?: Array<{ key?: string }>;
            common_prefixes?: Array<{ prefix?: string }>;
          };
        };
        expect(responseData.data?.prefix).toBe(path);
        expect(responseData.data?.contents?.length).toBeGreaterThan(0);
        expect(responseData.data?.contents?.every(({ key }) => key?.startsWith(path))).toBe(true);
        expect(
          responseData.data?.common_prefixes?.every(({ prefix }) => prefix?.startsWith(path)),
        ).toBe(true);
      }
    });

    it('should list files via DSPA mode', async () => {
      const result = await apiClient.get(`/api/v1/s3/files?namespace=${NS}`);
      expect(result).toMatchContract(apiSchema, {
        ref: '#/components/responses/S3GetFilesResponse/content/application~1json/schema',
        status: 200,
      });
    });

    it('should return 400 when namespace parameter is missing', async () => {
      const result = await apiClient.get(`/api/v1/s3/files?secretName=${SECRET}&bucket=${BUCKET}`);
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(400);
    });
  });

  describe('Register Model Endpoint', () => {
    it('should return 404 when registryId does not match any registry', async () => {
      const result = await apiClient.post(
        `/api/v1/model-registries/${UNKNOWN_REGISTRY}/models?namespace=${NS}`,
        {
          s3_path: 'path/model.bin',
          model_name: 'test-model',
          version_name: 'v1',
        },
      );
      expect(result.success).toBe(false);
      expect(result.error?.status).toBe(404);
    });

    it('should return 400 for invalid request body', async () => {
      const result = await apiClient.post(
        `/api/v1/model-registries/${KNOWN_REGISTRY}/models?namespace=${NS}`,
        {
          model_name: 'test-model',
        },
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
      it('should create a tabular binary pipeline run', async () => {
        const request = {
          display_name: 'contract-test-tabular',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
        };
        expect(request).toMatchContract(apiSchema, {
          ref: '#/components/schemas/CreateAutoMLRunRequest',
        });
        expect(request).not.toHaveProperty('test_data_bucket_name');
        expect(request).not.toHaveProperty('test_data_file_key');

        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, request);
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should create a tabular run with an optional separate test dataset', async () => {
        const request = {
          display_name: 'contract-test-tabular-with-test-data',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          test_data_bucket_name: BUCKET,
          test_data_file_key: 'automl input data/TitanicFullMF-test.csv',
          label_column: 'target',
          task_type: 'binary',
        };
        expect(request).toMatchContract(apiSchema, {
          ref: '#/components/schemas/CreateAutoMLRunRequest',
        });

        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, request);
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it.each([
        ['bucket without file key', { test_data_bucket_name: BUCKET }],
        ['explicit null pair', { test_data_bucket_name: null, test_data_file_key: null }],
        ['null bucket', { test_data_bucket_name: null, test_data_file_key: 'test.csv' }],
        ['null file key', { test_data_bucket_name: BUCKET, test_data_file_key: null }],
        ['file key without bucket', { test_data_file_key: 'automl input data/test.csv' }],
      ])('should reject a partial test dataset pair: %s', async (_case, testDataFields) => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-partial-test-data',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
          ...testDataFields,
        });
        expect(result.error).toMatchContract(apiSchema, {
          ref: '#/components/responses/BadRequest/content/application~1json/schema',
          status: 400,
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should reject the same training and test object', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-identical-data',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          test_data_bucket_name: BUCKET,
          test_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
        });
        expect(result.success).toBe(false);
        expect(result.error).toMatchContract(apiSchema, {
          ref: '#/components/responses/BadRequest/content/application~1json/schema',
          status: 400,
        });
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should create a tabular pipeline run with all optional fields', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-tabular-full-options',
          description: 'Tabular run with all optional fields',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'multiclass',
          preset: 'speed',
          eval_metric: 'roc_auc_ovo',
          top_n: 5,
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should create a tabular pipeline run with the quality preset', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-tabular-quality',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
          preset: 'quality',
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should return 400 for non-ASCII label_column', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-arabic-label-column',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'لديه روح',
          task_type: 'binary',
        });
        expect(result.success).toBe(false);
        if (!result.success) {
          expect(result.error.status).toBe(400);
        }
      });

      it('should create a tabular regression pipeline run', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-regression',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'price',
          task_type: 'regression',
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should create a timeseries pipeline run', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-timeseries',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          task_type: 'timeseries',
          target: 'sales',
          id_column: 'store_id',
          timestamp_column: 'date',
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it('should create a timeseries pipeline run with the quality preset', async () => {
        const requestBody = {
          display_name: 'contract-test-timeseries-quality',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TIMESERIES_CSV_FILE,
          task_type: 'timeseries',
          target: 'target',
          id_column: 'item_id',
          timestamp_column: 'timestamp',
          preset: 'quality',
        };
        expect(requestBody).toMatchContract(apiSchema, {
          ref: '#/components/schemas/CreateTimeSeriesRunRequest',
        });

        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, requestBody);
        type RunEnvelope = { data?: { run_id?: unknown } };
        const runIdCandidate = result.success
          ? (result.response.data as RunEnvelope | null | undefined)?.data?.run_id
          : undefined;
        const runId = typeof runIdCandidate === 'string' ? runIdCandidate : undefined;

        try {
          expect(result).toMatchContract(apiSchema, {
            ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
            status: 200,
          });
        } finally {
          if (runId) {
            const terminateResult = await apiClient.post(
              `/api/v1/pipeline-runs/${runId}/terminate?namespace=${NS}`,
              {},
            );
            expect(terminateResult.success).toBe(true);
          }
        }
      });

      it('should create a single-item timeseries run without an ID column', async () => {
        const key = 'single-item-contract.csv';
        const csv = `date,sales\n${Array.from(
          { length: 100 },
          (_, i) => `2026-01-${String((i % 28) + 1).padStart(2, '0')},${i + 2}`,
        ).join('\n')}`;
        const form = new FormData();
        form.append('file', new Blob([csv], { type: 'text/csv' }), key);
        const upload = await apiClient.postFormData(
          `/api/v1/s3/files/${key}?namespace=${NS}&secretName=${SECRET}&bucket=${BUCKET}`,
          form,
        );
        expect(upload.success).toBe(true);
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-single-item-timeseries',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: key,
          task_type: 'timeseries',
          target: 'sales',
          timestamp_column: 'date',
        });
        expect(result).toMatchContract(apiSchema, {
          ref: '#/components/responses/CreatePipelineRunResponse/content/application~1json/schema',
          status: 200,
        });
      });

      it.each(['', '   ', '\t\n', '\ufeff'])(
        'should reject a supplied blank time series ID %j before reading CSV',
        async (idColumn) => {
          const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
            display_name: 'contract-test-blank-timeseries-id',
            train_data_secret_name: SECRET,
            train_data_bucket_name: BUCKET,
            train_data_file_key: 'nonexistent-blank-id.csv',
            task_type: 'timeseries',
            target: 'target',
            timestamp_column: 'timestamp',
            id_column: idColumn,
          });
          expect(result.success).toBe(false);
          expect(result.error?.status).toBe(400);
        },
      );

      it('should reject a direct time series request without ID for three or more CSV columns', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'contract-test-missing-timeseries-id',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TIMESERIES_CSV_FILE,
          task_type: 'timeseries',
          target: 'target',
          timestamp_column: 'timestamp',
        });
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should return 400 for missing required fields', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'incomplete-run',
        });
        expect(result.success).toBe(false);
        expect(result.error?.status).toBe(400);
      });

      it('should return 400 for invalid task_type', async () => {
        const result = await apiClient.post(`/api/v1/pipeline-runs?namespace=${NS}`, {
          display_name: 'bad-task-type',
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'unsupported',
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
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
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
          train_data_secret_name: SECRET,
          train_data_bucket_name: BUCKET,
          train_data_file_key: TABULAR_CSV_FILE,
          label_column: 'target',
          task_type: 'binary',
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
          `/api/v1/pipeline-runs/${SUCCEEDED_RUN_2}?namespace=${NS}`,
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
