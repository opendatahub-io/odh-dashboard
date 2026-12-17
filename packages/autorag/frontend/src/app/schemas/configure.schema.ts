import * as z from 'zod';
import {
  MAX_DESCRIPTION_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  MIN_RAG_PATTERNS,
  MAX_RAG_PATTERNS,
  PRESETS,
  PRESET_FASTER,
  OPTIMIZATION_METRICS,
  DEFAULT_OPTIMIZATION_METRIC,
  getOptimizationMetricsForPreset,
} from '~/app/utilities/const';
import { createSchema } from '~/app/utilities/schema';

export const SUPPORTED_VECTOR_STORE_PROVIDER_TYPES = ['milvus', 'pgvector', 'neo4j'] as const;
export const RAG_OPTIMIZATION_METRICS = z.enum([...OPTIMIZATION_METRICS]);

export const EXPERIMENT_SETTINGS_FIELDS = ['embedding_models', 'generation_models'] as const;

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
function createConfigureSchema() {
  return createSchema({
    // Make sure all fields (including optional ones) have a default to ensure RHF works as intended.
    /* eslint-disable camelcase */
    schema: z.object({
      display_name: z
        .string()
        .trim()
        .min(1)
        .refine(
          (val) => Array.from(val).length <= MAX_DISPLAY_NAME_LENGTH,
          `Display name must be at most ${MAX_DISPLAY_NAME_LENGTH} characters`,
        )
        .default(''),
      description: z
        .string()
        .trim()
        .refine(
          (val) => Array.from(val).length <= MAX_DESCRIPTION_LENGTH,
          `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
        )
        .default('')
        .optional(),

      input_data_secret_name: z.string().min(1).default(''),
      input_data_bucket_name: z.string().min(1).default(''),
      input_data_keys: z.array(z.string().trim().min(1)).min(1).max(10).default([]),

      test_data_secret_name: z.string().min(1).default(''),
      test_data_bucket_name: z.string().min(1).default(''),
      test_data_key: z.string().min(1).default(''),

      preset: z.enum(PRESETS).default(PRESET_FASTER),
      maas_secret_name: z.string().default(''),
      maas_subscription: z.string().default(''),
      db_secret_name: z.string().min(1).default(''),

      generation_models: z.array(z.string().trim().min(1)).min(1).default([]),
      embedding_models: z.array(z.string().trim().min(1)).min(1).default([]),

      optimization_metric: RAG_OPTIMIZATION_METRICS.default(DEFAULT_OPTIMIZATION_METRIC),
      // Note: the upper bound is enforced in `validators` below (applied only to `full`, the
      // schema used for new form submissions) rather than as a field-level `.max()`. A
      // field-level max would also apply to `base`, which is used to parse persisted
      // `runtime_config.parameters` from historical runs created under the previous, higher
      // limit — those must still parse successfully when loading/reconfiguring old runs.
      optimization_max_rag_patterns: z
        .number()
        .min(MIN_RAG_PATTERNS, `Minimum number of RAG patterns is ${MIN_RAG_PATTERNS}`)
        .default(5),

      // Output-only run metadata populated by the pipeline after language detection.
      detected_language: z.string().optional(),
      // Percentage confidence on a 0–100 scale.
      detected_language_confidence: z
        .number()
        .min(0, 'Language detection confidence must be at least 0')
        .max(100, 'Language detection confidence must be at most 100')
        .optional(),
    }),
    /* eslint-enable camelcase */
    validators: [
      (data) => {
        const generationModelIds = new Set(data.generation_models);
        return data.embedding_models.flatMap((modelId, index) =>
          generationModelIds.has(modelId)
            ? [
                {
                  code: 'custom' as const,
                  input: modelId,
                  message: `Model "${modelId}" cannot be selected as both a generation and embedding model`,
                  path: ['embedding_models', index],
                },
              ]
            : [],
        );
      },
      (data) => {
        const hasSecret = data.maas_secret_name.trim().length > 0;
        const hasSubscription = data.maas_subscription.trim().length > 0;
        if (hasSecret === hasSubscription) {
          return [
            {
              code: 'custom' as const,
              message: 'Choose exactly one MaaS model access source',
              path: ['maas_secret_name'],
              input: data.maas_secret_name,
            },
          ];
        }
        return [];
      },
      (data) =>
        data.optimization_max_rag_patterns > MAX_RAG_PATTERNS
          ? [
              {
                code: 'custom' as const,
                message: `Maximum number of RAG patterns is ${MAX_RAG_PATTERNS}`,
                path: ['optimization_max_rag_patterns'],
                input: data.optimization_max_rag_patterns,
              },
            ]
          : [],
      (data) =>
        getOptimizationMetricsForPreset(data.preset).includes(data.optimization_metric)
          ? []
          : [
              {
                code: 'custom' as const,
                message: `Optimization metric "${data.optimization_metric}" is not available for preset "${data.preset}"`,
                path: ['optimization_metric'],
                input: data.optimization_metric,
              },
            ],
    ],
    /* eslint-disable no-param-reassign */
    transformers: [
      (data) => {
        if (data.description === '') {
          delete data.description;
        }
        const maasSecretName = data.maas_secret_name.trim();
        const maasSubscription = data.maas_subscription.trim();
        if (maasSecretName === '') {
          Reflect.deleteProperty(data, 'maas_secret_name');
        } else {
          Reflect.set(data, 'maas_secret_name', maasSecretName);
        }
        if (maasSubscription === '') {
          Reflect.deleteProperty(data, 'maas_subscription');
        } else {
          Reflect.set(data, 'maas_subscription', maasSubscription);
        }
        delete data.detected_language;
        delete data.detected_language_confidence;
        return data;
      },
    ],
    /* eslint-enable no-param-reassign */
  });
}

export type ConfigureSchema = z.infer<ReturnType<typeof createConfigureSchema>['base']>;

export { createConfigureSchema };
