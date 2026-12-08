/* eslint-disable camelcase */
import { createConfigureSchema } from '~/app/schemas/configure.schema';

describe('Configure Schema', () => {
  const schema = createConfigureSchema();

  const validData = {
    display_name: 'Test Run',
    input_data_secret_name: 'input-secret',
    input_data_bucket_name: 'input-bucket',
    input_data_keys: ['input/data.csv'],
    test_data_secret_name: 'test-secret',
    test_data_bucket_name: 'test-bucket',
    test_data_key: 'test/data.csv',
    maas_secret_name: 'maas-secret',
    maas_subscription: '',
    db_secret_name: 'vector-db-secret',
    generation_models: ['gpt-4'],
    embedding_models: ['text-embedding-3'],
    optimization_metric: 'unitxt:faithfulness' as const,
    optimization_max_rag_patterns: 10,
  };

  it('should use canonical defaults', () => {
    expect(schema.defaults.input_data_keys).toEqual([]);
    expect(schema.defaults.maas_secret_name).toBe('');
    expect(schema.defaults.maas_subscription).toBe('');
    expect(schema.defaults.db_secret_name).toBe('');
    expect(schema.defaults).not.toHaveProperty('input_data_key');
    expect(schema.defaults).not.toHaveProperty('ogx_secret_name');
    expect(schema.defaults).not.toHaveProperty('vector_io_provider_id');
  });

  it('should accept canonical connection and corpus fields', () => {
    expect(schema.full.safeParse(validData).success).toBe(true);
  });

  it('should reject RAGAS metrics for the speed preset', () => {
    const result = schema.full.safeParse({
      ...validData,
      preset: 'speed',
      optimization_metric: 'ragas:faithfulness',
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['optimization_metric'],
            message: expect.stringContaining('not available for preset "speed"'),
          }),
        ]),
      );
    }
  });

  it('should accept RAGAS metrics for the balanced preset', () => {
    expect(
      schema.full.safeParse({
        ...validData,
        preset: 'balanced',
        optimization_metric: 'ragas:faithfulness',
      }).success,
    ).toBe(true);
  });

  it('should accept valid speed preset metrics', () => {
    expect(
      schema.full.safeParse({
        ...validData,
        preset: 'speed',
        optimization_metric: 'unitxt:answer_correctness',
      }).success,
    ).toBe(true);
  });

  it('should accept one valid canonical corpus location', () => {
    const result = schema.full.safeParse({ ...validData, input_data_keys: ['input/data.csv'] });
    expect(result.success).toBe(true);
  });

  it('should reject empty canonical corpus locations', () => {
    const result = schema.full.safeParse({ ...validData, input_data_keys: [] });
    expect(result.success).toBe(false);
  });

  it('should reject missing canonical connection fields', () => {
    const result = schema.full.safeParse({
      ...validData,
      maas_secret_name: '',
      db_secret_name: '',
    });
    expect(result.success).toBe(false);
  });

  it('should reject a missing MaaS source while retaining the database connection', () => {
    const result = schema.full.safeParse({
      ...validData,
      maas_secret_name: '',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['maas_secret_name'],
          }),
        ]),
      );
    }
  });

  it('should accept a subscription source without a manual Secret', () => {
    const result = schema.full.safeParse({
      ...validData,
      maas_secret_name: '',
      maas_subscription: 'enterprise-subscription',
    });
    expect(result.success).toBe(true);
  });

  it('should reject requests with both MaaS sources', () => {
    const result = schema.full.safeParse({
      ...validData,
      maas_subscription: 'enterprise-subscription',
    });
    expect(result.success).toBe(false);
  });

  it('should retain multiple canonical corpus locations for restored runs', () => {
    const result = schema.full.safeParse({
      ...validData,
      input_data_keys: ['input/a.pdf', 'input/b.pdf'],
    });
    expect(result.success).toBe(true);
  });

  it('should reject more than ten canonical corpus locations', () => {
    const result = schema.full.safeParse({
      ...validData,
      input_data_keys: Array.from({ length: 11 }, (_, index) => `input/${index}.pdf`),
    });
    expect(result.success).toBe(false);
  });

  it('should reject whitespace-only canonical corpus locations and model IDs', () => {
    const result = schema.full.safeParse({
      ...validData,
      input_data_keys: ['  '],
      generation_models: ['\t'],
      embedding_models: ['\n'],
    });
    expect(result.success).toBe(false);
  });

  it('should reject model IDs selected in both categories', () => {
    const result = schema.full.safeParse({
      ...validData,
      generation_models: ['shared-model'],
      embedding_models: ['shared-model'],
    });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            path: ['embedding_models', 0],
            message: expect.stringContaining('shared-model'),
          }),
        ]),
      );
    }
  });
});
