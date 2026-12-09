/* eslint-disable camelcase */
import {
  PRESET_FASTER,
  TASK_TYPE_BINARY,
  TASK_TYPE_MULTICLASS,
  TASK_TYPE_REGRESSION,
  TASK_TYPE_TIMESERIES,
  TASK_TYPES,
} from '~/app/utilities/const';
import { createConfigureSchema } from '~/app/schemas/configure.schema';

describe('createConfigureSchema', () => {
  const schema = createConfigureSchema();

  describe('defaults', () => {
    it('should have an empty task_type by default', () => {
      expect(schema.defaults.task_type).toBe('');
    });

    it('should not default to any valid prediction type', () => {
      const validTypes: string[] = [...TASK_TYPES];
      expect(validTypes).not.toContain(schema.defaults.task_type);
    });

    it('should default preset to faster', () => {
      expect(schema.defaults.preset).toBe(PRESET_FASTER);
    });
  });

  describe('validation', () => {
    it('should reject empty task_type on submit', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
    });

    it('should accept valid task_type values', () => {
      const baseData = {
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        target_column: 'col1',
      };

      for (const taskType of [TASK_TYPE_BINARY, TASK_TYPE_MULTICLASS, TASK_TYPE_REGRESSION]) {
        const result = schema.full.safeParse({ ...baseData, task_type: taskType });
        expect(result.success).toBe(true);
      }
    });

    it('should accept timeseries with required timeseries fields', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
      });
      expect(result.success).toBe(true);
    });

    it('should require a test file when separate datasets are selected', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'train.csv',
        dataset_split_mode: 'separate',
        task_type: TASK_TYPE_BINARY,
        target_column: 'target',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues).toEqual(
          expect.arrayContaining([expect.objectContaining({ path: ['test_data_file_key'] })]),
        );
      }
    });

    it.each([
      ['data/train.csv', false],
      ['other/train.csv', true],
      ['data/Train.csv', true],
    ])('should validate a separate test file %s (valid: %s)', (testFileKey, isValid) => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'data/train.csv',
        test_data_file_key: testFileKey,
        dataset_split_mode: 'separate',
        task_type: TASK_TYPE_BINARY,
        target_column: 'target',
      });
      expect(result.success).toBe(isValid);
      if (!result.success) {
        expect(result.error.issues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              path: ['test_data_file_key'],
              message: 'Test data must use a different file from training data',
            }),
          ]),
        );
      }
    });

    it('should submit a single-item time series without an ID column', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        training_data_column_count: 2,
        id_column: 'stale-id',
        target_column: 'amount',
        timestamp_column: 'observed',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data).not.toHaveProperty('id_column');
        expect(result.data).not.toHaveProperty('training_data_column_count');
        expect(result.data.task_type).toBe(TASK_TYPE_TIMESERIES);
      }
    });

    it.each([undefined, 0, 1, 3, 4])(
      'should require an ID selection for column count %s',
      (columnCount) => {
        const data = {
          ...schema.defaults,
          display_name: 'test',
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'file.csv',
          task_type: TASK_TYPE_TIMESERIES,
          target_column: 'amount',
          timestamp_column: 'observed',
          ...(columnCount === undefined ? {} : { training_data_column_count: columnCount }),
        };
        for (const idColumn of [undefined, '', '   ']) {
          const result = schema.full.safeParse({ ...data, id_column: idColumn });
          expect(result.success).toBe(false);
          if (!result.success) {
            expect(result.error.issues).toEqual(
              expect.arrayContaining([expect.objectContaining({ path: ['id_column'] })]),
            );
          }
        }
        const valid = schema.full.safeParse({ ...data, id_column: 'item' });
        expect(valid.success).toBe(true);
        if (valid.success) {
          expect(valid.data.id_column).toBe('item');
          expect(valid.data).not.toHaveProperty('training_data_column_count');
        }
      },
    );

    it('should load reconfigured parameters without column count and validate after metadata arrives', () => {
      const data = {
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'amount',
        timestamp_column: 'observed',
      };
      // Reconfiguration loads through the base schema, before fetching dataset metadata.
      const loaded = schema.base.partial().parse(data);
      expect(loaded.training_data_column_count).toBeUndefined();
      expect(schema.full.safeParse(loaded).success).toBe(false);
      for (const idColumn of [undefined, '', '   ']) {
        const result = schema.full.safeParse({
          ...loaded,
          training_data_column_count: 2,
          id_column: idColumn,
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data).not.toHaveProperty('id_column');
          expect(result.data).not.toHaveProperty('training_data_column_count');
        }
      }
    });

    it('should require target_column for all task types', () => {
      for (const taskType of TASK_TYPES) {
        const data: Record<string, unknown> = {
          ...schema.defaults,
          display_name: 'test',
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'file.csv',
          task_type: taskType,
        };
        if (taskType === TASK_TYPE_TIMESERIES) {
          data.id_column = 'id_col';
          data.timestamp_column = 'ts_col';
        }
        const result = schema.full.safeParse(data);
        expect(result.success).toBe(false);
        if (!result.success) {
          const paths = result.error.issues.map((i) => i.path.join('.'));
          expect(paths).toContain('target_column');
        }
      }
    });

    it('should reject whitespace-only target_column for all task types', () => {
      for (const taskType of TASK_TYPES) {
        const data: Record<string, unknown> = {
          ...schema.defaults,
          display_name: 'test',
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'file.csv',
          task_type: taskType,
          target_column: '   ',
        };
        if (taskType === TASK_TYPE_TIMESERIES) {
          data.id_column = 'id_col';
          data.timestamp_column = 'ts_col';
        }
        const result = schema.full.safeParse(data);
        expect(result.success).toBe(false);
        if (!result.success) {
          const paths = result.error.issues.map((i) => i.path.join('.'));
          expect(paths).toContain('target_column');
        }
      }
    });

    it('should not require target_column when task_type is empty', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
      });
      // Should fail because task_type is invalid (empty), NOT because target_column is missing
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('task_type');
        expect(paths).not.toContain('target_column');
      }
    });

    it('should reject target_column equal to timestamp_column for timeseries', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'same_col',
        id_column: 'id_col',
        timestamp_column: 'same_col',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const targetIssues = result.error.issues.filter(
          (i) => i.path.join('.') === 'target_column',
        );
        expect(targetIssues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              message: 'Target column must be different from timestamp column',
            }),
          ]),
        );
      }
    });

    it('should reject target_column equal to id_column for timeseries', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'same_col',
        id_column: 'same_col',
        timestamp_column: 'ts_col',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const targetIssues = result.error.issues.filter(
          (i) => i.path.join('.') === 'target_column',
        );
        expect(targetIssues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              message: 'Target column must be different from ID column',
            }),
          ]),
        );
      }
    });

    it('should reject target_column included in known_covariates_names for timeseries', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
        known_covariates_names: ['covar1', 'target_col', 'covar2'],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const targetIssues = result.error.issues.filter(
          (i) => i.path.join('.') === 'target_column',
        );
        expect(targetIssues).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              message: 'Target column must not be included in known covariates',
            }),
          ]),
        );
      }
    });

    it('should accept display_name at max length (250 Unicode characters)', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'a'.repeat(250),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
    });

    it('should reject display_name exceeding max length (251 Unicode characters)', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'a'.repeat(251),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('display_name');
      }
    });

    it('should accept display_name with 250 emoji characters (proper Unicode counting)', () => {
      // 250 emojis = 250 Unicode code points
      // JavaScript .length would count this as 500 (each emoji is 2 UTF-16 code units)
      // Array.from().length correctly counts as 250 Unicode characters
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: '😀'.repeat(250),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
    });

    it('should reject display_name with 251 emoji characters', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: '😀'.repeat(251),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('display_name');
      }
    });

    it('should accept display_name with 250 multi-byte characters', () => {
      // The limit is character-based (MySQL varchar(256) counts characters, not bytes).
      // 250 × 'é' (U+00E9) = 250 characters but 500 bytes in UTF-8.
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'é'.repeat(250),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
    });

    it('should reject display_name with 251 multi-byte characters', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'é'.repeat(251),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('display_name');
      }
    });

    it('should accept description at max length (255 Unicode characters)', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        description: 'a'.repeat(255),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
    });

    it('should reject description exceeding max length (256 Unicode characters)', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        description: 'a'.repeat(256),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('description');
      }
    });

    it('should accept description with 255 emoji characters (proper Unicode counting)', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        description: '😀'.repeat(255),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
    });

    it('should reject description with 256 emoji characters', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        description: '😀'.repeat(256),
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('description');
      }
    });

    it('should reject invalid task_type values', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: 'invalid',
        target_column: 'col1',
      });
      expect(result.success).toBe(false);
    });
  });

  describe('prediction_length validation', () => {
    it.each([
      { predictionLength: 0, valid: false },
      { predictionLength: 1, valid: true },
      { predictionLength: 100, valid: true },
      { predictionLength: 101, valid: false },
    ])(
      'should validate forecast length $predictionLength as $valid',
      ({ predictionLength, valid }) => {
        const result = schema.full.safeParse({
          ...schema.defaults,
          display_name: 'forecast',
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'file.csv',
          task_type: TASK_TYPE_TIMESERIES,
          target_column: 'value',
          timestamp_column: 'timestamp',
          training_data_column_count: 2,
          prediction_length: predictionLength,
        });

        expect(result.success).toBe(valid);
        if (!result.success) {
          expect(result.error.issues.map((issue) => issue.path.join('.'))).toEqual([
            'prediction_length',
          ]);
        } else {
          expect(result.data.prediction_length).toBe(predictionLength);
        }
      },
    );
  });

  describe('top_n validation', () => {
    it('should accept top_n at maximum for tabular task types', () => {
      const baseData = {
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        target_column: 'col1',
        top_n: 10,
      };

      for (const taskType of [TASK_TYPE_BINARY, TASK_TYPE_MULTICLASS, TASK_TYPE_REGRESSION]) {
        const result = schema.full.safeParse({ ...baseData, task_type: taskType });
        expect(result.success).toBe(true);
      }
    });

    it('should reject top_n exceeding maximum for tabular task types', () => {
      const baseData = {
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        target_column: 'col1',
        top_n: 11,
      };

      for (const taskType of [TASK_TYPE_BINARY, TASK_TYPE_MULTICLASS, TASK_TYPE_REGRESSION]) {
        const result = schema.full.safeParse({ ...baseData, task_type: taskType });
        expect(result.success).toBe(false);
        if (!result.success) {
          const topNIssue = result.error.issues.find((i) => i.path.includes('top_n'));
          expect(topNIssue).toBeDefined();
          expect(topNIssue?.message).toContain('10');
        }
      }
    });

    it('should accept top_n at maximum for timeseries task type', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
        top_n: 7,
      });
      expect(result.success).toBe(true);
    });

    it('should reject top_n exceeding maximum for timeseries task type', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
        top_n: 8,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const topNIssue = result.error.issues.find((i) => i.path.includes('top_n'));
        expect(topNIssue).toBeDefined();
        expect(topNIssue?.message).toContain('7');
      }
    });

    it('should reject top_n below minimum', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        top_n: 0,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const topNIssue = result.error.issues.find((i) => i.path.includes('top_n'));
        expect(topNIssue).toBeDefined();
        expect(topNIssue?.message).toContain('Minimum');
      }
    });
  });

  describe('eval_metric validation', () => {
    const baseData = {
      ...schema.defaults,
      display_name: 'test',
      train_data_secret_name: 'secret',
      train_data_bucket_name: 'bucket',
      train_data_file_key: 'file.csv',
      target_column: 'col1',
    };

    it('should accept eval_metric as undefined', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_BINARY,
      });
      expect(result.success).toBe(true);
    });

    it('should accept valid classification metric for binary task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_BINARY,
        eval_metric: 'f1',
      });
      expect(result.success).toBe(true);
    });

    it('should accept valid classification metric for multiclass task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_MULTICLASS,
        eval_metric: 'roc_auc_ovo',
      });
      expect(result.success).toBe(true);
    });

    it('should accept valid regression metric for regression task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_REGRESSION,
        eval_metric: 'r2',
      });
      expect(result.success).toBe(true);
    });

    it('should accept valid timeseries metric for timeseries task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_TIMESERIES,
        eval_metric: 'MASE',
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
      });
      expect(result.success).toBe(true);
    });

    it('should reject regression metric for binary task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_BINARY,
        eval_metric: 'r2',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('eval_metric');
      }
    });

    it('should reject multiclass-only metric for binary task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_BINARY,
        eval_metric: 'roc_auc_ovo',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('eval_metric');
      }
    });

    it('should reject binary-only metric for multiclass task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_MULTICLASS,
        eval_metric: 'roc_auc',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('eval_metric');
      }
    });

    it('should reject classification metric for regression task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_REGRESSION,
        eval_metric: 'accuracy',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('eval_metric');
      }
    });

    it('should reject tabular metric for timeseries task type', () => {
      const result = schema.full.safeParse({
        ...baseData,
        task_type: TASK_TYPE_TIMESERIES,
        eval_metric: 'accuracy',
        target_column: 'target_col',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('eval_metric');
      }
    });
  });

  describe('non-ASCII column names', () => {
    const baseValid = {
      ...schema.defaults,
      display_name: 'test',
      train_data_secret_name: 'secret',
      train_data_bucket_name: 'bucket',
      train_data_file_key: 'file.csv',
    };

    it('should reject non-ASCII target_column for tabular tasks', () => {
      const result = schema.full.safeParse({
        ...baseValid,
        task_type: TASK_TYPE_BINARY,
        target_column: 'لديه روح',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.join('.') === 'target_column');
        expect(issue?.message).toMatch(/ASCII/i);
      }
    });

    it('should reject non-ASCII id_column for timeseries tasks', () => {
      const result = schema.full.safeParse({
        ...baseValid,
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'sales',
        id_column: 'معرف',
        timestamp_column: 'date',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const issue = result.error.issues.find((i) => i.path.join('.') === 'id_column');
        expect(issue?.message).toMatch(/ASCII/i);
      }
    });

    it('should reject non-ASCII known covariates', () => {
      const result = schema.full.safeParse({
        ...baseValid,
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'sales',
        id_column: 'store_id',
        timestamp_column: 'date',
        known_covariates_names: ['promo', 'متغير'],
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths.some((p) => p.startsWith('known_covariates_names'))).toBe(true);
      }
    });
  });

  describe('transformers', () => {
    it('should include the test dataset pair for separate datasets using the training bucket', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'training-bucket',
        train_data_file_key: 'train.csv',
        dataset_split_mode: 'separate',
        test_data_file_key: 'test.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'target',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.test_data_bucket_name).toBe('training-bucket');
        expect(result.data.test_data_file_key).toBe('test.csv');
        expect(result.data).not.toHaveProperty('dataset_split_mode');
      }
    });

    it.each([undefined, 'auto'])(
      'should omit the test dataset pair for auto-split mode %s',
      (mode) => {
        const result = schema.full.safeParse({
          ...schema.defaults,
          dataset_split_mode: mode,
          display_name: 'test',
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'train.csv',
          test_data_bucket_name: 'stale-bucket',
          test_data_file_key: 'stale-test.csv',
          task_type: TASK_TYPE_BINARY,
          target_column: 'target',
        });
        expect(result.success).toBe(true);
        if (result.success) {
          expect(result.data).not.toHaveProperty('test_data_bucket_name');
          expect(result.data).not.toHaveProperty('test_data_file_key');
          expect(result.data).not.toHaveProperty('dataset_split_mode');
        }
      },
    );

    it('should map target_column to label_column for tabular task types', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'my_label',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.label_column).toBe('my_label');
        expect(result.data).not.toHaveProperty('target_column');
        expect(result.data).not.toHaveProperty('target');
        expect(result.data).not.toHaveProperty('id_column');
        expect(result.data).not.toHaveProperty('timestamp_column');
        expect(result.data).not.toHaveProperty('prediction_length');
        expect(result.data).not.toHaveProperty('known_covariates_names');
      }
    });

    it('should set eval_metric to task-type default when undefined', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_REGRESSION,
        target_column: 'col1',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.eval_metric).toBe('r2');
      }
    });

    it('should preserve explicit eval_metric on submit', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        eval_metric: 'f1',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.eval_metric).toBe('f1');
      }
    });

    it('should map target_column to target for timeseries task type', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'forecast_val',
        id_column: 'id_col',
        timestamp_column: 'ts_col',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.target).toBe('forecast_val');
        expect(result.data).not.toHaveProperty('target_column');
        expect(result.data).not.toHaveProperty('label_column');
      }
    });

    it('should reject invalid preset value', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        preset: 'invalid_preset',
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        const paths = result.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('preset');
      }
    });

    it('should pass preset value through without transformation', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        preset: 'speed',
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.preset).toBe('speed');
      }

      const balancedResult = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        preset: 'balanced',
      });
      expect(balancedResult.success).toBe(true);
      if (balancedResult.success) {
        expect(balancedResult.data.preset).toBe('balanced');
      }

      const qualityResult = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_BINARY,
        target_column: 'col1',
        preset: 'quality',
      });
      expect(qualityResult.success).toBe(true);
      if (qualityResult.success) {
        expect(qualityResult.data.preset).toBe('quality');
      }
    });

    it('should accept quality preset for timeseries training', () => {
      const result = schema.full.safeParse({
        ...schema.defaults,
        display_name: 'test',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'file.csv',
        task_type: TASK_TYPE_TIMESERIES,
        target_column: 'target',
        id_column: 'item_id',
        timestamp_column: 'timestamp',
        training_data_column_count: 3,
        preset: 'quality',
      });

      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.preset).toBe('quality');
        expect(result.data.target).toBe('target');
      }
    });
  });
});
