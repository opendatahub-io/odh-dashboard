import { useQueries } from '@tanstack/react-query';
import React from 'react';
import {
  useS3ListFilesQuery,
  useS3ListFilesQueries,
  useS3FileFetchers,
  useS3CacheActions,
} from '@odh-dashboard/autox-core/ui/hooks';
import { AutomlModelSchema, isRawTimeseriesModelV34 } from '~/app/hooks/modelSchema';
import type { AutomlModel } from '~/app/context/AutomlResultsContext';
import type { PipelineRun, S3ListObjectsResponse } from '~/app/types';
import { useAutomlOutputDir } from '~/app/hooks/useAutomlOutputDir';
import {
  findTrainingTaskPrefix,
  isSafeS3PathSegment,
  normalizeMetricKey,
} from '~/app/utilities/utils';

const DANGEROUS_ARTIFACT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MODEL_ARTIFACTS_DIRECTORY = 'models_artifact';

// Keep the AutoML parent marker local: AutoRAG has a different artifact hierarchy.
const isDirectChildPrefix = (prefix: unknown, parentPrefix: string): boolean => {
  if (typeof prefix !== 'string' || prefix.length === 0) {
    return false;
  }
  const expectedPrefix = `${parentPrefix.replace(/\/+$/, '')}/`;
  if (!prefix.startsWith(expectedPrefix) || !prefix.endsWith('/')) {
    return false;
  }
  const relativeParts = prefix.slice(expectedPrefix.length).split('/').filter(Boolean);
  return (
    relativeParts.length === 1 &&
    relativeParts.every((part) => part !== '.' && part !== '..') &&
    !DANGEROUS_ARTIFACT_KEYS.has(relativeParts[0] ?? '')
  );
};

export const isSkippedArtifactPrefix = (
  prefixObj: { prefix?: unknown },
  parentPrefix?: string,
): boolean => {
  if (typeof prefixObj.prefix !== 'string' || prefixObj.prefix.length === 0) {
    return true;
  }
  if (parentPrefix !== undefined && !isDirectChildPrefix(prefixObj.prefix, parentPrefix)) {
    return true;
  }
  const parts = prefixObj.prefix.split('/').filter(Boolean);
  if (parts.length === 0) {
    return true;
  }
  if (
    parts.some((part) => part === '.' || part === '..') ||
    parts[parts.length - 2] !== MODEL_ARTIFACTS_DIRECTORY
  ) {
    return true;
  }
  const name = parts.pop();
  return name === undefined || DANGEROUS_ARTIFACT_KEYS.has(name);
};

const isSkippedChildPrefix = (prefixObj: { prefix?: unknown }, parentPrefix?: string): boolean => {
  if (
    typeof prefixObj.prefix !== 'string' ||
    prefixObj.prefix.length === 0 ||
    parentPrefix === undefined
  ) {
    return true;
  }
  const normalizedParent = `${parentPrefix.replace(/\/+$/, '')}/`;
  if (!prefixObj.prefix.startsWith(normalizedParent) || !prefixObj.prefix.endsWith('/')) {
    return true;
  }
  const childParts = prefixObj.prefix.slice(normalizedParent.length).split('/').filter(Boolean);
  return (
    childParts.length !== 1 ||
    childParts.some((part) => part === '.' || part === '..') ||
    DANGEROUS_ARTIFACT_KEYS.has(childParts[0] ?? '')
  );
};

export const isSafeArtifactRelativePath = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length === 0 || value.startsWith('/')) {
    return false;
  }
  const segments = value.split(/[\\/]/);
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
};

export const isArtifactPathForModel = (value: unknown, modelName: string): value is string =>
  isSafeArtifactRelativePath(value) && value.startsWith(`${modelName}/`);

export const isExpectedArtifactIdentity = (expected: string, actual: string): boolean =>
  expected === actual;

export const getDuplicateArtifactNames = (names: readonly string[]): Set<string> => {
  const counts = new Map<string, number>();
  names.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
};

export const hasDuplicateArtifactNames = (names: string[]): boolean =>
  getDuplicateArtifactNames(names).size > 0;

export type SettledAutomlResultSnapshot = {
  key: string;
  models: Record<string, AutomlModel>;
  resultsIncomplete: boolean;
};

export function selectSettledAutomlResults(
  currentModels: Record<string, AutomlModel>,
  currentResultSettled: boolean,
  currentResultsIncomplete: boolean,
  resultCacheKey: string,
  cached?: SettledAutomlResultSnapshot,
): {
  models: Record<string, AutomlModel>;
  resultsIncomplete: boolean;
  hasSettledCache: boolean;
} {
  const settledCache = cached?.key === resultCacheKey ? cached : undefined;
  return {
    models: currentResultSettled || !settledCache ? currentModels : settledCache.models,
    resultsIncomplete:
      currentResultSettled || !settledCache
        ? currentResultsIncomplete
        : settledCache.resultsIncomplete,
    hasSettledCache: settledCache !== undefined,
  };
}

// Timeseries runs return acronym metric keys (e.g. "MAE") while tabular runs
// return snake_case keys (e.g. "mean_absolute_error"). normalizeMetricsToSnakeCase
// is used to normalize keys so downstream code only handles one form. See RHOAIENG-59989.
function normalizeMetricsToSnakeCase(testData: Record<string, number>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(testData)) {
    result[normalizeMetricKey(key)] = value;
  }
  return result;
}

type UseAutomlResultsReturn = {
  models: Record<string, AutomlModel>;
  failedModels: string[];
  /** True when discovery or artifact loading did not produce the complete result set. */
  resultsIncomplete: boolean;
  /** True while any discovered result query is refreshing cached data. */
  resultsRefreshing: boolean;
  isLoading: boolean;
  isError: boolean;
  error: Error | undefined;
  modelsBasePath?: string;
  refetch: () => Promise<void>;
};

export type AutomlResultsCompletenessFlags = {
  isInitialLoading: boolean;
  hasError: boolean;
  hasSkippedModelDirectories: boolean;
  hasEmptyModelArtifactListing: boolean;
  hasDuplicateModelNames: boolean;
  hasSkippedExecutionDirectories: boolean;
  hasMissingTrainingTaskDirectory: boolean;
  hasEmptyExecutionDirectoryListing: boolean;
  hasFailedArtifactQuery: boolean;
  hasFailedModels: boolean;
};

export const isAutomlResultsIncomplete = (flags: AutomlResultsCompletenessFlags): boolean =>
  Object.values(flags).some(Boolean);

/**
 * Custom hook to fetch and process AutoML model results from S3.
 * Models are outputted into the following directory structure
 *      Tabular:     autogluon-tabular-training-pipeline/xxx/<training-task>/yyy/models_artifact/WeightedEnsemble_L5_FULL
 *      Time series: autogluon-timeseries-training-pipeline/xxx/<training-task>/yyy/models_artifact/RecursiveTabular_FULL
 * where xxx is the kubeflow pipeline run_id, yyy is a nondeterministic ID, and
 * <training-task> is discovered dynamically (e.g. autogluon-models-training or
 * autogluon-models-training-2 depending on preset-based condition branches).
 *
 * ## Testing Strategy
 *
 * **DO NOT exhaustively unit test this hook directly.**
 *
 * This hook has cascading async query stages that make it extremely difficult to unit test:
 * 1. S3 list query → model directories
 * 2. Artifact queries (one per directory) → model artifact paths
 * 3. Model JSON queries (one per model, enabled AFTER artifacts complete) → model data
 *
 * The cascading `useQueries` with conditional `enabled` flags creates complex timing dependencies
 * that are difficult to mock and lead to flaky tests.
 *
 * **Instead, test this hook through:**
 * - `AutomlResultsContext.spec.tsx` - Tests the context that orchestrates this hook
 * - `AutomlResultsPage.spec.tsx` - Tests the page-level integration
 * - Cypress tests - End-to-end testing with real async flows
 *
 * Narrow lifecycle tests for cache invalidation and pure integrity/completeness
 * helpers are intentional; avoid mocking the entire cascade for every artifact case.
 * This provides better coverage of real-world usage and is more maintainable.
 *
 * This hook handles the cascade of queries needed to fetch AutoML results:
 * 1. Fetches S3 files to get model directories
 * 2. Fetches model artifacts for each directory
 * 3. Fetches model.json for each model
 * 4. Collects all models into a Record keyed by model name
 *
 * @param runId - The pipeline run ID
 * @param namespace - The Kubernetes namespace
 * @param pipelineRun - The pipeline run object (optional, for metadata)
 * @returns Object containing models, loading state, and error state
 */
export function useAutomlResults(
  runId?: string,
  namespace?: string,
  pipelineRun?: PipelineRun,
): UseAutomlResultsReturn {
  const { fetchS3Json } = useS3FileFetchers();
  const { invalidateS3Results } = useS3CacheActions();
  // Step 0: Discover the training task directory under the run prefix.
  // The pipeline uses preset-based condition branches that produce different task
  // names (e.g. "autogluon-models-training" for balanced, "autogluon-models-training-2"
  // for speed). Instead of hardcoding the exact name, we list all directories at
  // {rootDir}/{runId}/ and pattern-match for the training task.
  const shouldFetchS3Files =
    pipelineRun?.state === 'SUCCEEDED' &&
    isSafeS3PathSegment(runId) &&
    pipelineRun.run_id === runId;
  const { rootDir, modelGenerationDir } = useAutomlOutputDir(pipelineRun);
  const runLevelPrefix = shouldFetchS3Files ? `${rootDir}/${runId}` : undefined;

  // Lists all task directories under the run (e.g. automl-data-loader/,
  // autogluon-models-training-2/, leaderboard-evaluation-2/, etc.).
  // S3 common_prefixes are the "directory" entries returned by ListObjectsV2
  // when using a delimiter — each one is a shared key prefix ending in "/".
  const {
    data: runLevelFiles,
    isLoading: isRunLevelLoading,
    isFetching: isRunLevelFetching,
    isError: isRunLevelError,
  } = useS3ListFilesQuery(namespace, runLevelPrefix);

  // Find the training task directory whose name starts with the expected pattern
  const candidateModelsPrefix = React.useMemo(
    () =>
      runLevelFiles?.common_prefixes.length
        ? findTrainingTaskPrefix(runLevelFiles.common_prefixes, modelGenerationDir, runLevelPrefix)
        : undefined,
    [runLevelFiles, modelGenerationDir, runLevelPrefix],
  );

  // Step 1: Fetch execution-ID directories under the discovered training task directory
  const {
    data: s3Files,
    isLoading: isS3Loading,
    isFetching: isS3Fetching,
    isError: isS3Error,
  } = useS3ListFilesQuery(namespace, candidateModelsPrefix);

  // Only expose modelsBasePath when S3 listing succeeded and returned results
  const modelsBasePath =
    isRunLevelLoading || isS3Loading || isS3Error || !s3Files?.common_prefixes?.length // eslint-disable-line @typescript-eslint/no-unnecessary-condition -- s3Files can be undefined when query is disabled
      ? undefined
      : candidateModelsPrefix;

  // Step 2: Fetch model artifact directories from each common prefix
  const modelArtifactPaths = (s3Files?.common_prefixes ?? [])
    .filter((prefixObj) => typeof prefixObj.prefix === 'string' && prefixObj.prefix.length > 0)
    .filter((prefixObj) => !isSkippedChildPrefix(prefixObj, candidateModelsPrefix))
    .map((prefixObj) => `${prefixObj.prefix}${MODEL_ARTIFACTS_DIRECTORY}`);
  const modelArtifactQueryResults = useS3ListFilesQueries(namespace, modelArtifactPaths);
  const modelArtifactQueries = {
    data: modelArtifactQueryResults
      .map((result, index) => ({
        data: result.data,
        parentPath: modelArtifactPaths[index],
        result,
      }))
      .filter(
        (
          listing,
        ): listing is {
          data: S3ListObjectsResponse;
          parentPath: string;
          result: (typeof modelArtifactQueryResults)[number];
        } => listing.data !== undefined,
      ),
    isPending: modelArtifactQueryResults.some((r) => r.isPending),
    isFetching: modelArtifactQueryResults.some((r) => r.isFetching),
    isError:
      modelArtifactQueryResults.length > 0 &&
      modelArtifactQueryResults.every((r) => r.isError && r.data === undefined),
  };

  // Step 3: Extract all model paths from the artifact directories
  const modelDirectories = React.useMemo(
    () =>
      modelArtifactQueries.data.flatMap(({ data: artifactResult, parentPath }) => {
        const prefixes = artifactResult.common_prefixes;
        return prefixes
          .filter(
            (prefixObj) => typeof prefixObj.prefix === 'string' && prefixObj.prefix.length > 0,
          )
          .filter((prefixObj) => !isSkippedArtifactPrefix(prefixObj, parentPath))
          .map((prefixObj) => {
            // Extract model name from prefix like ".../${modelArtifactsDirectory}/WeightedEnsemble_L5_FULL/"
            const { prefix } = prefixObj;
            const parts = prefix.split('/').filter(Boolean);
            if (parts.length === 0) {
              // eslint-disable-next-line no-console
              console.warn(`Skipping model with invalid prefix: ${prefix}`);
              return null;
            }
            const name = parts[parts.length - 1]; // Last segment is the model name

            // Security: Validate name to prevent prototype pollution
            if (DANGEROUS_ARTIFACT_KEYS.has(name)) {
              // eslint-disable-next-line no-console
              console.warn(`Skipping model with dangerous name: ${name} in directory ${prefix}`);
              return null;
            }

            return {
              name,
              directory: prefix,
              // Parent path up to models_artifact/ (excludes the model name).
              // Used as the base for resolving predictor and notebook paths,
              // which already include the model name as their first segment.
              artifactDirectory: `${parts.slice(0, -1).join('/')}/`,
            };
          })
          .filter(
            (item): item is { name: string; directory: string; artifactDirectory: string } =>
              item !== null,
          );
      }),
    [modelArtifactQueries.data],
  );

  // Step 4: Fetch model.json for each model directory
  const modelQueries = useQueries({
    queries: modelDirectories.map(({ name, directory, artifactDirectory }) => {
      const modelJsonPath = `${directory}model.json`;
      return {
        queryKey: ['s3File', namespace, modelJsonPath],
        queryFn: async ({ signal }) => {
          if (!namespace) {
            throw new Error('namespace is required');
          }

          const validated = await fetchS3Json(namespace, modelJsonPath, {
            signal,
            schema: AutomlModelSchema,
          });

          if (!isExpectedArtifactIdentity(name, validated.name)) {
            throw new Error(
              `Model identity mismatch: directory "${name}" contains model named "${validated.name}"`,
            );
          }

          const resolveArtifactPath = (relativePath: unknown, fieldName: string): string => {
            if (!isArtifactPathForModel(relativePath, name)) {
              throw new Error(
                `Model "${name}" contains an unsafe or foreign ${fieldName} artifact path`,
              );
            }
            return `${artifactDirectory}${relativePath}`;
          };

          // Rewrite relative location paths to absolute S3 paths.
          // Timeseries (3.4) uses `notebooks` (plural, directory); all others use `notebook` (file).
          // V35 and timeseries have `location.metrics`; legacy tabular does not.
          const notebook = isRawTimeseriesModelV34(validated)
            ? resolveArtifactPath(
                `${validated.location.notebooks}/automl_predictor_notebook.ipynb`,
                'notebook',
              )
            : resolveArtifactPath(validated.location.notebook, 'notebook');

          const locationMetrics =
            'metrics' in validated.location
              ? resolveArtifactPath(validated.location.metrics, 'metrics')
              : undefined;

          const metricsConvention = validated.metrics_convention; // eslint-disable-line camelcase
          const model: AutomlModel = {
            name: validated.name,
            ...((typeof validated.rank === 'number' || validated.rank === null) && {
              rank: validated.rank,
            }),
            ...(metricsConvention !== undefined && {
              // eslint-disable-next-line camelcase
              metrics_convention: metricsConvention,
            }),
            location: {
              // eslint-disable-next-line camelcase
              model_directory: directory,
              predictor: resolveArtifactPath(validated.location.predictor, 'predictor'),
              notebook,
              ...(locationMetrics != null && { metrics: locationMetrics }),
            },
            metrics: {
              // eslint-disable-next-line camelcase
              test_data: normalizeMetricsToSnakeCase(validated.metrics.test_data),
            },
          };

          return { name, model };
        },
        enabled: Boolean(
          namespace && modelDirectories.length > 0 && !modelArtifactQueries.isPending,
        ),
        retry: false,
      };
    }),
    combine: (results) => {
      // eslint-disable-next-line no-console
      results.forEach((r, i) => {
        if (r.isError) {
          // eslint-disable-next-line no-console
          console.error(
            `Model query failed for AutoML model "${modelDirectories[i]?.name}" (directory: "${modelDirectories[i]?.directory}")`,
            r.error,
          );
        }
      });
      if (results.length > 0 && results.every((r) => r.isError)) {
        // eslint-disable-next-line no-console
        console.error(
          'ALL AutoML model queries failed. Total:',
          results.length,
          'Errors:',
          results.map((r, i) => ({
            model: modelDirectories[i]?.name,
            directory: modelDirectories[i]?.directory,
            error: r.error,
          })),
        );
      }
      return {
        // React Query retains cached data when a background refetch fails.
        // Keep that data visible while the error flags force a safe fallback.
        data: results.filter((r) => r.data != null).map((r) => r.data!),
        isPending: results.some((r) => r.isPending),
        isFetching: results.some((r) => r.isFetching),
        isError: results.length > 0 && results.every((r) => r.isError && r.data == null),
        failedModels: results
          .map((r, i) => (r.isError && r.data == null ? modelDirectories[i]?.name : null))
          .filter((name): name is string => Boolean(name)),
      };
    },
  });

  // Step 5: Collect models into a Record keyed by model name
  const resultCacheKey = `${namespace ?? ''}:${runId ?? ''}:${rootDir}:${modelGenerationDir}`;
  const settledModelsRef = React.useRef<SettledAutomlResultSnapshot>();
  const backgroundRefreshKeyRef = React.useRef<string>();
  const currentModels = React.useMemo(() => {
    if (modelQueries.isPending || modelDirectories.length === 0) {
      return {};
    }

    // Security: Create results with null prototype to prevent prototype pollution
    const results: Record<string, AutomlModel> = Object.create(null);
    const duplicateNames = getDuplicateArtifactNames(
      modelQueries.data.map((entry) => entry.name).filter((name): name is string => Boolean(name)),
    );

    modelQueries.data.forEach((entry) => {
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- defensive: queryFn guarantees these but runtime data may diverge
      if (!entry.name || !entry.model) {
        // eslint-disable-next-line no-console
        console.warn(
          `Skipping model with incomplete data: ${JSON.stringify({
            name: entry.name,
            hasModel: !!entry.model,
          })}`,
        );
        return;
      }

      const { name: modelName, model } = entry;

      // Security: Additional validation to reject dangerous keys
      if (DANGEROUS_ARTIFACT_KEYS.has(modelName)) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping model with dangerous name: ${modelName}`);
        return;
      }
      if (duplicateNames.has(modelName)) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping duplicate AutoML model identity: ${modelName}`);
        return;
      }

      results[modelName] = model;
    });

    return results;
  }, [modelDirectories, modelQueries.data, modelQueries.isPending]);

  // Determine overall error state
  const hasError =
    (isRunLevelError && runLevelFiles === undefined) ||
    (isS3Error && s3Files === undefined) ||
    modelArtifactQueries.isError ||
    modelQueries.isError;
  const hasSkippedModelDirectories = modelArtifactQueries.data.some((artifactResult) =>
    artifactResult.data.common_prefixes.some((prefix) =>
      isSkippedArtifactPrefix(prefix, artifactResult.parentPath),
    ),
  );
  const hasEmptyModelArtifactListing = modelArtifactQueries.data.some(
    (artifactResult) => artifactResult.data.common_prefixes.length === 0,
  );
  const loadedModelNames = modelQueries.data
    .map((entry) => entry.name)
    .filter((name): name is string => Boolean(name));
  const hasDuplicateModelNames = hasDuplicateArtifactNames(loadedModelNames);
  const hasSkippedExecutionDirectories =
    s3Files?.common_prefixes.some((prefixObj) =>
      isSkippedChildPrefix(prefixObj, candidateModelsPrefix),
    ) ?? false;
  const hasMissingTrainingTaskDirectory =
    runLevelFiles !== undefined && candidateModelsPrefix === undefined;
  const hasEmptyExecutionDirectoryListing =
    s3Files !== undefined && s3Files.common_prefixes.length === 0;
  const isInitialLoading =
    isRunLevelLoading ||
    isS3Loading ||
    modelArtifactQueries.isPending ||
    modelQueries.isPending ||
    (!s3Files && isS3Fetching);
  const resultsRefreshing =
    isRunLevelFetching ||
    isS3Fetching ||
    modelArtifactQueries.isFetching ||
    modelQueries.isFetching;
  const hasFailedArtifactQuery = modelArtifactQueryResults.some(
    (result) => result.isError && result.data === undefined,
  );
  const hasPartialModelFailures = modelQueries.failedModels.length > 0;
  // Cached background refreshes retain the last settled result set and rank
  // authority; only terminal discovery/artifact problems invalidate authority.
  const currentResultsIncomplete = isAutomlResultsIncomplete({
    isInitialLoading,
    hasError,
    hasSkippedModelDirectories,
    hasEmptyModelArtifactListing,
    hasDuplicateModelNames,
    hasSkippedExecutionDirectories,
    hasMissingTrainingTaskDirectory,
    hasEmptyExecutionDirectoryListing,
    hasFailedArtifactQuery,
    hasFailedModels: hasPartialModelFailures,
  });
  const currentResultSettled = !(
    isRunLevelLoading ||
    isS3Loading ||
    modelArtifactQueries.isPending ||
    modelQueries.isPending ||
    (isRunLevelError && runLevelFiles === undefined) ||
    (isS3Error && s3Files === undefined) ||
    (modelArtifactQueries.isError && modelArtifactQueries.data.length === 0) ||
    (modelQueries.isError && modelQueries.data.length === 0)
  );
  const hasSettledCacheForCurrentKey = settledModelsRef.current?.key === resultCacheKey;
  const shouldRetainSettledResults =
    hasSettledCacheForCurrentKey &&
    (isRunLevelFetching ||
      isS3Fetching ||
      modelArtifactQueries.isFetching ||
      modelQueries.isFetching ||
      (backgroundRefreshKeyRef.current === resultCacheKey &&
        (hasFailedArtifactQuery || hasPartialModelFailures)));
  const effectiveResultSettled = currentResultSettled && !shouldRetainSettledResults;
  const selectedResults = selectSettledAutomlResults(
    currentModels,
    effectiveResultSettled,
    currentResultsIncomplete,
    resultCacheKey,
    settledModelsRef.current,
  );
  const { models, resultsIncomplete } = selectedResults;
  const modelsLoading = isInitialLoading && !selectedResults.hasSettledCache;

  React.useEffect(() => {
    if (resultsRefreshing && settledModelsRef.current?.key === resultCacheKey) {
      backgroundRefreshKeyRef.current = resultCacheKey;
    }
    if (effectiveResultSettled) {
      settledModelsRef.current = {
        key: resultCacheKey,
        models: currentModels,
        resultsIncomplete: currentResultsIncomplete,
      };
      if (!hasFailedArtifactQuery && !hasPartialModelFailures) {
        backgroundRefreshKeyRef.current = undefined;
      }
    } else if (settledModelsRef.current?.key !== resultCacheKey) {
      settledModelsRef.current = undefined;
      backgroundRefreshKeyRef.current = undefined;
    }
  }, [
    currentModels,
    currentResultsIncomplete,
    effectiveResultSettled,
    hasFailedArtifactQuery,
    hasPartialModelFailures,
    resultCacheKey,
    resultsRefreshing,
  ]);

  // Determine the first error encountered
  const error = hasError
    ? (isRunLevelError ? new Error('Failed to discover training task directory') : undefined) ||
      (isS3Error ? new Error('Failed to list model directories') : undefined) ||
      (modelArtifactQueries.isError ? new Error('Failed to list model artifacts') : undefined) ||
      (modelQueries.isError ? new Error('Failed to fetch model data') : undefined)
    : undefined;
  // Keep cached records visible after a background error; surface the error
  // state only when no prior result set is available to render.
  const isError = hasError && Object.keys(models).length === 0;

  const refetch = React.useCallback(
    () => invalidateS3Results(namespace),
    [invalidateS3Results, namespace],
  );

  return {
    models,
    failedModels: modelQueries.failedModels,
    resultsIncomplete,
    resultsRefreshing,
    isLoading: modelsLoading,
    isError,
    error: isError ? error : undefined,
    modelsBasePath,
    refetch,
  };
}
