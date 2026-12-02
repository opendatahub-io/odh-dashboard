import { useQueries } from '@tanstack/react-query';
import React from 'react';
import {
  useS3CacheActions,
  useS3ListFilesQuery,
  useS3FileFetchers,
} from '@odh-dashboard/autox-core/ui/hooks';
import {
  isCanonicalRawPattern,
  parsePatternArtifact,
  type RawPatternArtifact,
} from '~/app/hooks/patternSchema';
import { normalizeLegacyPattern } from '~/app/hooks/legacyPattern';
import { useAutoragOutputDir } from '~/app/hooks/useAutoragOutputDir';
import type { AutoragPattern } from '~/app/types/autoragPattern';
import type { PipelineRun, S3CommonPrefix } from '~/app/types';
import { isSafeS3PathSegment } from '~/app/utilities/utils';

const DANGEROUS_ARTIFACT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const RAG_PATTERNS_DIRECTORY = 'rag_patterns';

// Keep the AutoRAG parent marker local: AutoML has a different artifact hierarchy.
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
    parts[parts.length - 2] !== RAG_PATTERNS_DIRECTORY
  ) {
    return true;
  }
  const name = parts.pop();
  return name === undefined || DANGEROUS_ARTIFACT_KEYS.has(name);
};

export const getDuplicateArtifactNames = (names: readonly string[]): Set<string> => {
  const counts = new Map<string, number>();
  names.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  return new Set([...counts].filter(([, count]) => count > 1).map(([name]) => name));
};

export const hasDuplicateArtifactNames = (names: string[]): boolean =>
  getDuplicateArtifactNames(names).size > 0;

/* eslint-disable camelcase */
export function normalizePattern(
  raw: RawPatternArtifact,
  vectorIoProviderId?: string,
): AutoragPattern {
  if (!isCanonicalRawPattern(raw)) {
    return normalizeLegacyPattern(raw, vectorIoProviderId);
  }

  return {
    name: raw.name,
    ...((typeof raw.rank === 'number' || raw.rank === null) && {
      rank: raw.rank,
    }),
    ...(raw.metrics_convention !== undefined && {
      metrics_convention: raw.metrics_convention,
    }),
    iteration: raw.iteration,
    max_combinations: raw.max_combinations,
    duration_seconds: raw.duration_seconds,
    settings: {
      ...raw.settings,
      store_binding: raw.settings.store_binding ?? raw.settings.vector_store_binding,
    },
    evaluation: raw.evaluation,
    inference: raw.inference,
    indexing: raw.indexing,
  };
}
/* eslint-enable camelcase */

type UseAutoragResultsReturn = {
  patterns: Record<string, AutoragPattern>;
  failedPatterns: string[];
  /** True when discovery or artifact loading did not produce the complete result set. */
  resultsIncomplete: boolean;
  /** True while any discovered result query is refreshing cached data. */
  resultsRefreshing: boolean;
  isLoading: boolean;
  isError: boolean;
  error: Error | undefined;
  refetch: () => Promise<void>;
  ragPatternsBasePath?: string;
};

export type AutoragResultsCompletenessFlags = {
  isInitialLoading: boolean;
  hasStructureError: boolean;
  hasTemplatesOptimizationError: boolean;
  hasRagPatternsError: boolean;
  hasFailedPatterns: boolean;
  hasSkippedPatternDirectories: boolean;
  hasDuplicatePatternNames: boolean;
};

export const isAutoragResultsIncomplete = (flags: AutoragResultsCompletenessFlags): boolean =>
  Object.values(flags).some(Boolean);

export type SettledAutoragResultSnapshot = {
  key: string;
  patterns: Record<string, AutoragPattern>;
  resultsIncomplete: boolean;
};

export function selectSettledAutoragResults(
  currentPatterns: Record<string, AutoragPattern>,
  currentResultSettled: boolean,
  currentResultsIncomplete: boolean,
  resultCacheKey: string,
  cached?: SettledAutoragResultSnapshot,
): {
  patterns: Record<string, AutoragPattern>;
  resultsIncomplete: boolean;
  hasSettledCache: boolean;
} {
  const settledCache = cached?.key === resultCacheKey ? cached : undefined;
  return {
    patterns: currentResultSettled || !settledCache ? currentPatterns : settledCache.patterns,
    resultsIncomplete:
      currentResultSettled || !settledCache
        ? currentResultsIncomplete
        : settledCache.resultsIncomplete,
    hasSettledCache: settledCache !== undefined,
  };
}

const UUID_DIRECTORY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ArtifactDirectoryResolution = {
  id?: string;
  error?: string;
};

/**
 * Resolves the artifact directory only when the S3 listing identifies exactly one UUID child.
 * Common prefixes do not include recency metadata, so multiple candidates are ambiguous.
 */
export function resolveArtifactDirectory(
  prefixes: S3CommonPrefix[],
  basePath: string,
): ArtifactDirectoryResolution {
  const normalizedBasePath = basePath.replace(/\/+$/, '');
  const expectedPrefix = `${normalizedBasePath}/`;
  const ids: string[] = [];
  for (const { prefix } of prefixes) {
    if (!prefix.startsWith(expectedPrefix) || !prefix.endsWith('/')) {
      return {
        error: `Malformed artifact directory prefix in ${basePath}`,
      };
    }
    const remainder = prefix.slice(expectedPrefix.length).split('/').filter(Boolean);
    const id = remainder.length === 1 ? remainder[0] : undefined;
    if (!id || !UUID_DIRECTORY_PATTERN.test(id)) {
      return {
        error: `Unexpected artifact directory prefix in ${basePath}; expected UUID child directories`,
      };
    }
    ids.push(id);
  }
  const uniqueIds = [...new Set(ids)];

  if (uniqueIds.length === 1) {
    return { id: uniqueIds[0] };
  }

  if (uniqueIds.length > 1) {
    return {
      error: `Multiple UUID directories found in ${basePath}; artifact recency is not available from the S3 listing`,
    };
  }

  return {
    error: `No UUID directory found in ${basePath}. Expected a UUID child directory`,
  };
}

/**
 * Custom hook to fetch and process AutoRAG pattern results from S3.
 *
 * This hook handles the complex cascade of queries needed to fetch AutoRAG results:
 * 1. Lists S3 objects in rag-templates-optimization/ to discover the non-deterministic UUID directory
 * 2. Lists pattern directories (Pattern1, Pattern2, etc.) from {uuid}/rag_patterns/
 * 3. Fetches pattern.json from each pattern directory
 * 4. Transforms all data into the final AutoragPattern format
 *
 * ## Testing Strategy
 *
 * **DO NOT exhaustively unit test this hook directly.**
 *
 * This hook has cascading async query stages with conditional dependencies that make it
 * extremely difficult to unit test with mocks. The pattern queries only start after the
 * UUID discovery completes, requiring multiple render cycles with complex timing.
 *
 * **Instead, test this hook through:**
 * - `AutoragResultsContext.spec.tsx` - Tests the context that orchestrates this hook
 * - `AutoragResultsPage.spec.tsx` - Tests the page-level integration
 * - Cypress tests - End-to-end testing with real async flows
 *
 * Narrow lifecycle tests for cache invalidation and pure integrity/completeness
 * helpers are intentional; avoid mocking the entire cascade for every artifact case.
 *
 * See `__tests__/TESTING.md` for details.
 *
 * @param runId - The pipeline run ID
 * @param namespace - The Kubernetes namespace
 * @param pipelineRun - The pipeline run object (optional, for metadata)
 * @returns Object containing patterns, loading state, and error state
 */
export function useAutoragResults(
  runId?: string,
  namespace?: string,
  pipelineRun?: PipelineRun,
): UseAutoragResultsReturn {
  const { fetchS3Json } = useS3FileFetchers();
  // Step 1: Fetch S3 files to discover the non-deterministic UUID directory
  const shouldFetchS3Files =
    pipelineRun?.state === 'SUCCEEDED' &&
    isSafeS3PathSegment(runId) &&
    pipelineRun.run_id === runId;
  const { rootDir, patternGenerationDir } = useAutoragOutputDir(pipelineRun);
  const templatesOptimizationPath = shouldFetchS3Files
    ? `${rootDir}/${runId}/${patternGenerationDir}`
    : undefined;
  const {
    data: templatesOptimizationData,
    isLoading: isTemplatesOptimizationLoading,
    isFetching: isTemplatesOptimizationFetching,
    isError: isTemplatesOptimizationError,
  } = useS3ListFilesQuery(namespace, templatesOptimizationPath);

  // Step 1b: Extract the non-deterministic UUID directory. The listing exposes no recency
  // metadata for common prefixes, so multiple UUID directories must be treated as ambiguous.
  const artifactDirectoryResolution = React.useMemo(() => {
    if (!templatesOptimizationData || !templatesOptimizationPath) {
      return {};
    }

    return resolveArtifactDirectory(
      templatesOptimizationData.common_prefixes,
      templatesOptimizationPath,
    );
  }, [templatesOptimizationData, templatesOptimizationPath]);
  const nonDeterministicId = artifactDirectoryResolution.id;

  // Step 2: List pattern directories (Pattern1, Pattern2, etc.) from {uuid}/rag_patterns/
  const candidateRagPatternsPrefix = nonDeterministicId
    ? `${rootDir}/${runId}/${patternGenerationDir}/${nonDeterministicId}/rag_patterns`
    : undefined;
  const {
    data: ragPatternsData,
    isLoading: isRagPatternsLoading,
    isFetching: isRagPatternsFetching,
    isError: isRagPatternsError,
  } = useS3ListFilesQuery(namespace, candidateRagPatternsPrefix);

  // Only expose ragPatternsBasePath when S3 listing succeeded and returned results
  const ragPatternsBasePath =
    isRagPatternsLoading || isRagPatternsError || !ragPatternsData?.common_prefixes?.length // eslint-disable-line @typescript-eslint/no-unnecessary-condition -- ragPatternsData can be undefined when query is disabled
      ? undefined
      : candidateRagPatternsPrefix;

  // Step 2b: Extract pattern directory names
  const patternDirectories = React.useMemo(() => {
    if (!ragPatternsData?.common_prefixes) {
      return [];
    }

    return ragPatternsData.common_prefixes
      .filter(
        (prefixObj: S3CommonPrefix) =>
          typeof prefixObj.prefix === 'string' && prefixObj.prefix.length > 0,
      )
      .filter((prefixObj) => !isSkippedArtifactPrefix(prefixObj, candidateRagPatternsPrefix))
      .map((prefixObj: S3CommonPrefix) => {
        // Extract pattern name from prefix like "...rag_patterns/Pattern1/"
        const { prefix } = prefixObj;
        const parts = prefix.split('/').filter(Boolean);
        if (parts.length === 0) {
          // eslint-disable-next-line no-console
          console.warn(`Skipping pattern with invalid prefix: ${prefix}`);
          return null;
        }
        const name = parts[parts.length - 1]; // Last segment is the pattern name (Pattern1, Pattern2, etc.)

        // Security: Validate name to prevent prototype pollution
        if (DANGEROUS_ARTIFACT_KEYS.has(name)) {
          // eslint-disable-next-line no-console
          console.warn(`Skipping pattern with dangerous name: ${name} in directory ${prefix}`);
          return null;
        }

        return {
          name,
          directory: prefix,
        };
      })
      .filter((item): item is { name: string; directory: string } => item !== null);
  }, [candidateRagPatternsPrefix, ragPatternsData]);

  // Validate file structure and create error messages for missing/unexpected directories
  const structureError = React.useMemo(() => {
    // Only check for errors if we're supposed to be fetching and initial queries have completed
    if (!shouldFetchS3Files || isTemplatesOptimizationLoading) {
      return null;
    }

    // Check if non-deterministic UUID directory was found
    if (templatesOptimizationData && artifactDirectoryResolution.error) {
      return new Error(artifactDirectoryResolution.error);
    }

    // Check if rag_patterns directory exists and has content
    if (
      nonDeterministicId &&
      !isRagPatternsLoading &&
      ragPatternsData &&
      patternDirectories.length === 0
    ) {
      return new Error(
        `No pattern directories found in ${ragPatternsBasePath}/. Expected pattern directories like Pattern1, Pattern2, etc.`,
      );
    }

    return null;
  }, [
    shouldFetchS3Files,
    isTemplatesOptimizationLoading,
    templatesOptimizationData,
    artifactDirectoryResolution,
    nonDeterministicId,
    isRagPatternsLoading,
    ragPatternsData,
    patternDirectories,
    ragPatternsBasePath,
  ]);

  // Step 3: Fetch pattern.json for each pattern directory
  const patternQueries = useQueries({
    queries: patternDirectories.map(({ name, directory }) => {
      const patternJsonPath = `${directory}pattern.json`;
      return {
        queryKey: ['s3File', namespace, patternJsonPath],
        queryFn: async ({ signal }) => {
          if (!namespace || !patternJsonPath) {
            throw new Error('namespace and key are required');
          }

          const raw = parsePatternArtifact(
            await fetchS3Json(namespace, patternJsonPath, { signal }),
          );

          const params = pipelineRun?.runtime_config?.parameters;
          const providerId =
            params && 'vector_io_provider_id' in params
              ? String(params.vector_io_provider_id)
              : undefined;

          const normalized = normalizePattern(raw, providerId);

          if (normalized.name !== name) {
            throw new Error(
              `Pattern identity mismatch: directory "${name}" contains pattern named "${normalized.name}"`,
            );
          }

          return {
            patternName: name,
            directory,
            data: normalized,
          };
        },
        enabled: Boolean(namespace && patternDirectories.length > 0),
        retry: false,
      };
    }),
    combine: (results) => ({
      // React Query retains cached data when a background refetch fails.
      // Keep that data visible while the error flags force a safe fallback.
      data: results.filter((r) => r.data != null).map((r) => r.data),
      isPending: results.some((r) => r.isPending),
      isFetching: results.some((r) => r.isFetching),
      isError: results.length > 0 && results.every((r) => r.isError && r.data == null),
      failedPatterns: results
        .map((r, i) => (r.isError && r.data == null ? patternDirectories[i]?.name : null))
        .filter((name): name is string => Boolean(name)),
    }),
  });

  // Step 4: Transform data into final AutoragPattern format
  const resultCacheKey = `${namespace ?? ''}:${runId ?? ''}`;
  const settledPatternsRef = React.useRef<SettledAutoragResultSnapshot>();
  const backgroundRefreshKeyRef = React.useRef<string>();
  const currentPatterns = React.useMemo(() => {
    if (patternQueries.isPending || patternDirectories.length === 0) {
      return {};
    }

    // Security: Create results with null prototype to prevent prototype pollution
    const results: Record<string, AutoragPattern> = Object.create(null);
    const duplicateNames = getDuplicateArtifactNames(
      patternQueries.data
        .map((entry) => entry.patternName)
        .filter((name): name is string => Boolean(name)),
    );

    patternQueries.data.forEach((entry) => {
      // Skip entries that failed to load or are missing
      if (!entry.patternName) {
        // eslint-disable-next-line no-console
        console.warn('Skipping pattern: missing pattern name');
        return;
      }
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (!entry.data) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping pattern ${entry.patternName}: failed to load data`);
        return;
      }

      const { patternName, data: patternData } = entry;

      // Security: Additional validation to reject dangerous keys
      if (DANGEROUS_ARTIFACT_KEYS.has(patternName)) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping pattern with dangerous name: ${patternName}`);
        return;
      }
      if (duplicateNames.has(patternName)) {
        // eslint-disable-next-line no-console
        console.warn(`Skipping duplicate AutoRAG pattern identity: ${patternName}`);
        return;
      }

      results[patternName] = patternData;
    });

    return results;
  }, [patternDirectories, patternQueries.data, patternQueries.isPending]);

  // Determine overall error state
  const hasError =
    Boolean(structureError) ||
    (isTemplatesOptimizationError && templatesOptimizationData === undefined) ||
    (isRagPatternsError && ragPatternsData === undefined) ||
    patternQueries.isError;

  // If there's a structure error, log it for debugging
  React.useEffect(() => {
    if (structureError) {
      // eslint-disable-next-line no-console
      console.error('AutoRAG file structure error:', structureError.message);
    }
  }, [structureError]);

  // Determine the first error encountered
  const error =
    structureError ||
    (isTemplatesOptimizationError
      ? new Error('Failed to list templates optimization directory')
      : undefined) ||
    (isRagPatternsError ? new Error('Failed to list RAG patterns directory') : undefined) ||
    (patternQueries.isError ? new Error('Failed to fetch pattern data') : undefined);
  const isInitialLoading =
    isTemplatesOptimizationLoading ||
    isRagPatternsLoading ||
    patternQueries.isPending ||
    (!templatesOptimizationData && isTemplatesOptimizationFetching);
  const resultsRefreshing =
    isTemplatesOptimizationFetching || isRagPatternsFetching || patternQueries.isFetching;
  const hasPartialPatternFailures = patternQueries.failedPatterns.length > 0;
  // Cached background refreshes retain the last settled result set and rank
  // authority; only terminal discovery/artifact problems invalidate authority.
  const hasSkippedPatternDirectories =
    ragPatternsData?.common_prefixes.some((prefix) =>
      isSkippedArtifactPrefix(prefix, candidateRagPatternsPrefix),
    ) ?? false;
  const loadedPatternNames = patternQueries.data
    .map((entry) => entry.patternName)
    .filter((name): name is string => Boolean(name));
  const hasDuplicatePatternNames = hasDuplicateArtifactNames(loadedPatternNames);
  const currentResultsIncomplete = isAutoragResultsIncomplete({
    isInitialLoading,
    hasStructureError: Boolean(structureError),
    hasTemplatesOptimizationError:
      isTemplatesOptimizationError && templatesOptimizationData === undefined,
    hasRagPatternsError: isRagPatternsError && ragPatternsData === undefined,
    hasFailedPatterns: hasPartialPatternFailures,
    hasSkippedPatternDirectories,
    hasDuplicatePatternNames,
  });
  const settledEmptyDiscovery =
    !isTemplatesOptimizationLoading &&
    !isRagPatternsLoading &&
    !isTemplatesOptimizationError &&
    !isRagPatternsError &&
    templatesOptimizationData !== undefined &&
    (Boolean(artifactDirectoryResolution.error) ||
      (ragPatternsData !== undefined && patternDirectories.length === 0));
  const currentResultSettled =
    settledEmptyDiscovery ||
    !(
      isTemplatesOptimizationLoading ||
      isRagPatternsLoading ||
      patternQueries.isPending ||
      (isTemplatesOptimizationError && templatesOptimizationData === undefined) ||
      (isRagPatternsError && ragPatternsData === undefined) ||
      (patternQueries.isError && patternQueries.data.length === 0)
    );
  const hasSettledCacheForCurrentKey = settledPatternsRef.current?.key === resultCacheKey;
  const shouldRetainSettledResults =
    hasSettledCacheForCurrentKey &&
    (isTemplatesOptimizationFetching ||
      isRagPatternsFetching ||
      patternQueries.isFetching ||
      (backgroundRefreshKeyRef.current === resultCacheKey && hasPartialPatternFailures));
  const effectiveResultSettled = currentResultSettled && !shouldRetainSettledResults;
  const selectedResults = selectSettledAutoragResults(
    currentPatterns,
    effectiveResultSettled,
    currentResultsIncomplete,
    resultCacheKey,
    settledPatternsRef.current,
  );
  const { patterns, resultsIncomplete } = selectedResults;
  const patternsLoading = isInitialLoading && !selectedResults.hasSettledCache;

  React.useEffect(() => {
    if (resultsRefreshing && settledPatternsRef.current?.key === resultCacheKey) {
      backgroundRefreshKeyRef.current = resultCacheKey;
    }
    if (effectiveResultSettled) {
      settledPatternsRef.current = {
        key: resultCacheKey,
        patterns: currentPatterns,
        resultsIncomplete: currentResultsIncomplete,
      };
      if (!hasPartialPatternFailures) {
        backgroundRefreshKeyRef.current = undefined;
      }
    } else if (settledPatternsRef.current?.key !== resultCacheKey) {
      settledPatternsRef.current = undefined;
      backgroundRefreshKeyRef.current = undefined;
    }
  }, [
    currentPatterns,
    currentResultsIncomplete,
    effectiveResultSettled,
    hasPartialPatternFailures,
    resultCacheKey,
    resultsRefreshing,
  ]);

  // Keep cached records visible after a background error; surface the error
  // state only when no prior result set is available to render.
  const isError = hasError && Object.keys(patterns).length === 0;

  const { invalidateS3Results } = useS3CacheActions();
  const refetch = React.useCallback(async () => {
    await invalidateS3Results(namespace);
  }, [invalidateS3Results, namespace]);

  return {
    patterns,
    failedPatterns: patternQueries.failedPatterns,
    resultsIncomplete,
    resultsRefreshing,
    isLoading: patternsLoading,
    isError,
    error: isError ? error : undefined,
    refetch,
    ragPatternsBasePath,
  };
}
