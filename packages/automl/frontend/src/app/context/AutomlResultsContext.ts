import * as React from 'react';
import type { ConfigureSchema } from '~/app/schemas/configure.schema';
import { createConfigureSchema } from '~/app/schemas/configure.schema';
import type { ComponentStageMap } from '~/app/hooks/useComponentStageMap';
import type { PipelineRun } from '~/app/types';
import { DEFAULT_EVAL_METRIC_BY_TASK } from '~/app/utilities/const';
import { getBestModelFromStageMap, getTaskType, resolveBestModelKey } from '~/app/utilities/utils';
import type { AutomlInference } from '~/app/hooks/modelSchema';

const configureSchema = createConfigureSchema();

/* eslint-disable camelcase */
export type AutomlModel = {
  name: string;
  location: {
    model_directory: string;
    predictor: string;
    notebook: string;
    metrics?: string;
  };
  metrics: {
    test_data: Record<string, number>;
  };
  /** Parsed from model.json's `inference` block; absent in older model.json files. */
  inference?: AutomlInference;
};
/* eslint-enable camelcase */

export type AutomlResultsContextProps = {
  pipelineRun?: PipelineRun;
  pipelineRunLoading?: boolean;
  models: Record<string, AutomlModel>;
  modelsLoading?: boolean;
  modelsError?: boolean;
  modelsLoadError?: Error;
  onRetryModels?: () => Promise<void>;
  parameters?: Partial<ConfigureSchema>;
  modelsBasePath?: string;
  componentStageMap?: ComponentStageMap;
  componentStageMapLoading?: boolean;
  componentStageMapError?: boolean;
  /** Raw best_model from the build_leaderboard stage in the component stage map. */
  stageMapBestModel?: string;
  /** Resolved key in `models` for `stageMapBestModel`, when available. */
  bestModelKey?: string;
};

export const AutomlResultsContext = React.createContext<AutomlResultsContextProps | undefined>(
  undefined,
);

export const useAutomlResultsContext = (): AutomlResultsContextProps => {
  const context = React.useContext(AutomlResultsContext);
  if (!context) {
    throw new Error('useAutomlResultsContext must be used within AutomlResultsContext.Provider');
  }
  return context;
};

export function getAutomlContext({
  pipelineRun,
  models = {},
  pipelineRunLoading,
  modelsLoading,
  modelsBasePath,
  modelsError,
  modelsLoadError,
  onRetryModels,
  componentStageMap,
  componentStageMapLoading,
  componentStageMapError,
}: {
  pipelineRun?: PipelineRun;
  models?: Record<string, AutomlModel>;
  pipelineRunLoading?: boolean;
  modelsLoading?: boolean;
  modelsBasePath?: string;
  modelsError?: boolean;
  modelsLoadError?: Error;
  onRetryModels?: () => Promise<void>;
  componentStageMap?: ComponentStageMap;
  componentStageMapLoading?: boolean;
  componentStageMapError?: boolean;
}): AutomlResultsContextProps {
  const inputParams = pipelineRun?.runtime_config?.parameters;

  // Validate runtime_config.parameters against ConfigureSchema to ensure type safety
  const baseSchema = configureSchema.base;
  const parseResult = baseSchema.partial().safeParse(inputParams ?? {});

  let parameters: Partial<ConfigureSchema> = {};
  if (parseResult.success) {
    parameters = parseResult.data;
    // eslint-disable-next-line camelcase
    parameters.task_type = getTaskType(pipelineRun) ?? 'timeseries';
  } else {
    // Fallback to default task_type even on parse failure
    // eslint-disable-next-line no-console, camelcase
    console.warn('Failed to parse pipeline runtime parameters:', parseResult.error);
    // Recover fields independently: invalid metadata must not discard a valid dataset location.
    const recoveredParameters: Partial<ConfigureSchema> = {};
    for (const name of [
      'train_data_secret_name',
      'train_data_bucket_name',
      'train_data_file_key',
      'test_data_bucket_name',
      'test_data_file_key',
      'label_column',
      'target',
      'id_column',
      'timestamp_column',
      'known_covariates_names',
    ] as const) {
      const fieldResult = baseSchema.shape[name].optional().safeParse(inputParams?.[name]);
      if (fieldResult.success && fieldResult.data !== undefined) {
        Object.assign(recoveredParameters, { [name]: fieldResult.data });
      }
    }
    parameters = {
      ...recoveredParameters,
      // eslint-disable-next-line camelcase
      task_type: getTaskType(pipelineRun) ?? 'timeseries',
    };
  }

  // Populate eval_metric with the task-type default when missing from stored parameters
  // (e.g. runs created before the eval_metric feature, or when the default was used)
  if (parameters.eval_metric === undefined && parameters.task_type) {
    // eslint-disable-next-line camelcase
    parameters.eval_metric = DEFAULT_EVAL_METRIC_BY_TASK[parameters.task_type];
  }

  const stageMapBestModel = getBestModelFromStageMap(componentStageMap);
  const bestModelKey = resolveBestModelKey(models, stageMapBestModel);

  return {
    pipelineRun,
    pipelineRunLoading,
    models,
    modelsLoading,
    modelsError,
    modelsLoadError,
    onRetryModels,
    parameters,
    modelsBasePath,
    componentStageMap,
    componentStageMapLoading,
    componentStageMapError,
    stageMapBestModel,
    bestModelKey,
  };
}
