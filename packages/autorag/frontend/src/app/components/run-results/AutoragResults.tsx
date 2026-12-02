import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { Alert, AlertActionCloseButton, Stack, StackItem } from '@patternfly/react-core';
import React from 'react';
import { useNavigate, useParams } from 'react-router';
import { useFetchS3File } from '@odh-dashboard/autox-core/ui/hooks';
import { isRunInTerminalState } from '~/app/types/pipeline';
import { useAutoragResultsContext } from '~/app/context/AutoragResultsContext';
import { isTaskSucceeded } from '~/app/hooks/useComponentStageMap';
import { useCreateIndexingPipelineRunMutation } from '~/app/hooks/useCreateIndexingPipelineRunMutation';
import { useNotification } from '~/app/hooks/useNotification';
import { useManagedPipelinesQuery } from '~/app/hooks/useManagedPipelinesQuery';
import { useTreeViewData } from '~/app/topology/tree-view';
import { transformPipelineData } from '~/app/topology/tree-view/transformPipelineData';
import { useAutoragTaskTopology } from '~/app/topology/useAutoragTaskTopology';
import { buildStageMapTopology } from '~/app/topology/buildStageMapTopology';
import type { RunDetailsKF } from '~/app/types/pipeline';
import {
  downloadBlob,
  formatPatternName,
  normalizePipelineRunState,
  sanitizeFilename,
} from '~/app/utilities/utils';
import { buildIndexingPipelineRunRequest } from '~/app/utilities/indexingPipeline';
import { computePatternRankMap, getPatternRankFallbackReason } from '~/app/utilities/metricUtils';
import { resolveDatabaseSecretName, resolveMaaSSecretName } from '~/app/utilities/responses';
import {
  fireAutoragNotebookDownloaded,
  fireAutoragPatternDetailsViewed,
  type PlaygroundOpenedSource,
  type ViewCodeEntrySource,
} from '~/app/utilities/tracking';
import {
  shouldShowStageMapUnavailableNotice,
  type PipelineTreeLoadingMode,
} from './pipelineStatusLabels';
import AutoragLeaderboard from './AutoragLeaderboard';
import AutoragPipelineVisualization from './AutoragPipelineVisualization';
import RunIndexingPipelineModal from './RunIndexingPipelineModal';
import './AutoragResults.scss';

const PatternDetailsModal = React.lazy(() => import('./PatternDetailsModal/PatternDetailsModal'));

const isAbortError = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

type AutoragResultsProps = {
  onTryPattern?: (patternName: string, source: PlaygroundOpenedSource) => void;
  onViewCode?: (patternName: string, source: ViewCodeEntrySource) => void;
};

function AutoragResults({ onTryPattern, onViewCode }: AutoragResultsProps): React.JSX.Element {
  const trackEvent = useTrackEvent();
  const { namespace, runId: routeRunId } = useParams<{ namespace: string; runId: string }>();
  const fetchS3File = useFetchS3File();
  const navigate = useNavigate();
  const notification = useNotification();
  const {
    pipelineRun,
    patterns,
    patternsLoading,
    ragPatternsBasePath,
    componentStageMap,
    componentStageMapLoading,
    componentStageMapError,
    parameters,
    rankOnePatternKey,
    patternRankMap,
    optimizationMetric,
  } = useAutoragResultsContext();
  const [selectedPatternKey, setSelectedPatternKey] = React.useState<string | null>(null);
  const [runIndexingPatternName, setRunIndexingPatternName] = React.useState<string | null>(null);
  const [runIndexingError, setRunIndexingError] = React.useState<string | null>(null);

  const {
    data: managedPipelines,
    isError: managedPipelinesQueryFailed,
    error: managedPipelinesQueryError,
  } = useManagedPipelinesQuery(namespace);
  const indexingPipelineAvailable = React.useMemo(
    () => managedPipelines?.some((pipeline) => pipeline.pipeline_type === 'indexing') ?? false,
    [managedPipelines],
  );

  React.useEffect(() => {
    if (!managedPipelinesQueryFailed) {
      return;
    }
    notification.warning(
      'Unable to check managed pipelines',
      managedPipelinesQueryError instanceof Error
        ? `Some features may not be available. ${managedPipelinesQueryError.message}`
        : 'Some features may not be available.',
    );
  }, [managedPipelinesQueryFailed, managedPipelinesQueryError, notification]);
  const createIndexingRunMutation = useCreateIndexingPipelineRunMutation(namespace ?? '');

  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
  const runDetails = pipelineRun?.run_details as RunDetailsKF | undefined;
  const effectivePatternRankMap =
    patternRankMap ?? computePatternRankMap(patterns, optimizationMetric);
  const effectiveRankOnePatternKey =
    rankOnePatternKey ??
    Object.keys(effectivePatternRankMap).find((key) => effectivePatternRankMap[key] === 1);
  const rankFallbackWarningRef = React.useRef<string>();

  React.useEffect(() => {
    const hasInvalidArtifactRanks = getPatternRankFallbackReason(patterns) === 'invalid';
    const conventions = new Set(
      Object.values(patterns).map((pattern) => pattern.metrics_convention ?? 'legacy'),
    );
    const hasUnsupportedMetricConvention = [...conventions].some(
      (convention) => convention !== 'legacy' && convention !== 'natural_v1',
    );
    const hasMixedMetricConventions = conventions.size > 1;
    const runKey = pipelineRun?.run_id ?? 'unknown-run';
    if (
      !patternsLoading &&
      (hasInvalidArtifactRanks || hasUnsupportedMetricConvention || hasMixedMetricConventions) &&
      rankFallbackWarningRef.current !== runKey
    ) {
      rankFallbackWarningRef.current = runKey;
      // eslint-disable-next-line no-console
      console.warn(
        `[AutoRAG ranks] Artifact ranking metadata is incomplete or inconsistent for ${runKey}; using legacy metric fallback.`,
      );
    }
  }, [patterns, patternsLoading, pipelineRun?.run_id]);

  const runState = React.useMemo(
    () => normalizePipelineRunState(pipelineRun?.state),
    [pipelineRun?.state],
  );

  const leaderboardPatternNames = React.useMemo(() => Object.keys(patterns), [patterns]);

  const stageMapNodes = React.useMemo(
    () =>
      componentStageMap
        ? buildStageMapTopology(
            componentStageMap,
            runDetails,
            runState,
            typeof parameters?.optimization_max_rag_patterns === 'number'
              ? parameters.optimization_max_rag_patterns
              : undefined,
            leaderboardPatternNames.length > 0 ? leaderboardPatternNames : undefined,
            patterns,
          )
        : [],
    [
      componentStageMap,
      runDetails,
      runState,
      parameters?.optimization_max_rag_patterns,
      leaderboardPatternNames,
      patterns,
    ],
  );
  const fallbackNodes = useAutoragTaskTopology(pipelineRun?.pipeline_spec, runDetails, runState);
  const inferredFailureWarningRef = React.useRef<string>();
  React.useEffect(() => {
    const inferredNode = stageMapNodes.find((node) => node.data?.inferredFailure);
    if (!inferredNode) {
      return;
    }
    const warningKey = `${pipelineRun?.run_id ?? 'unknown-run'}:${inferredNode.id}`;
    if (inferredFailureWarningRef.current === warningKey) {
      return;
    }
    inferredFailureWarningRef.current = warningKey;
    // eslint-disable-next-line no-console
    console.warn(
      `[AutoRAG topology] Inferred failed node ${inferredNode.id}${
        pipelineRun?.run_id ? ` for run ${pipelineRun.run_id}` : ''
      }; no exact component failure was available.`,
    );
  }, [pipelineRun?.run_id, stageMapNodes]);
  const pipelineSpec = pipelineRun?.pipeline_spec?.pipeline_spec ?? pipelineRun?.pipeline_spec;
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- pipelineSpec shape varies at runtime
  const hasStageMapTask = Boolean(pipelineSpec?.root?.dag?.tasks?.['publish-component-stage-map']);
  const useStageMap = hasStageMapTask && !componentStageMapError;

  // Prefer stage-map nodes when transformable; otherwise keep showing pipeline_spec fallback.
  const treeSourceNodes = React.useMemo(() => {
    if (!(useStageMap && stageMapNodes.length > 0)) {
      return fallbackNodes;
    }
    const transformResult = transformPipelineData({ stageMapNodes });
    return transformResult.status === 'ok' ? stageMapNodes : fallbackNodes;
  }, [useStageMap, stageMapNodes, fallbackNodes]);

  const treeViewData = useTreeViewData(
    patterns,
    treeSourceNodes,
    effectiveRankOnePatternKey,
    optimizationMetric,
    effectivePatternRankMap,
  );

  const runIsTerminal = isRunInTerminalState(runState);
  const stageMapPublished = isTaskSucceeded(pipelineRun);
  const runId = pipelineRun?.run_id;
  const [readyRunId, setReadyRunId] = React.useState<string | undefined>();

  React.useEffect(() => {
    if (readyRunId === runId || !useStageMap || !runId) {
      return;
    }

    const stageMapReady = Boolean(componentStageMap) && !componentStageMapLoading;
    const patternsReady = !runIsTerminal || !patternsLoading;

    if (stageMapReady && patternsReady) {
      setReadyRunId(runId);
    }
  }, [
    readyRunId,
    runId,
    useStageMap,
    componentStageMap,
    componentStageMapLoading,
    patternsLoading,
    runIsTerminal,
  ]);

  const treeLoadingMode = React.useMemo((): PipelineTreeLoadingMode | undefined => {
    if (!useStageMap) {
      return undefined;
    }
    if (!stageMapPublished && !runIsTerminal && !componentStageMap) {
      return 'preparing';
    }
    // Hold the initial tree behind the loader until status merges and patterns settle.
    // After that, background polling updates nodes in place without re-showing the loader.
    if (readyRunId !== runId) {
      const awaitingStageMap = !componentStageMap && componentStageMapLoading;
      const awaitingStabilization =
        Boolean(componentStageMap) &&
        (componentStageMapLoading || (runIsTerminal && patternsLoading));
      if (awaitingStageMap || awaitingStabilization) {
        return 'hydrating';
      }
    }
    return undefined;
  }, [
    useStageMap,
    componentStageMap,
    stageMapPublished,
    runIsTerminal,
    componentStageMapLoading,
    patternsLoading,
    readyRunId,
    runId,
  ]);

  const rankMap = effectivePatternRankMap;

  const patternKeys = React.useMemo(() => Object.keys(patterns), [patterns]);
  const patternsArray = React.useMemo(
    () => patternKeys.map((key) => patterns[key]),
    [patternKeys, patterns],
  );

  const selectedIndex = React.useMemo(
    () => (selectedPatternKey !== null ? patternKeys.indexOf(selectedPatternKey) : -1),
    [selectedPatternKey, patternKeys],
  );

  React.useEffect(() => {
    if (selectedPatternKey !== null && selectedIndex < 0) {
      setSelectedPatternKey(null);
    }
  }, [selectedIndex, selectedPatternKey]);

  const runIndexingPattern = runIndexingPatternName ? patterns[runIndexingPatternName] : undefined;

  const [downloadError, setDownloadError] = React.useState<{
    patternName: string;
    message: string;
  } | null>(null);
  const downloadGeneration = React.useRef(0);
  const activeDownloadControllers = React.useRef(new Set<AbortController>());

  React.useLayoutEffect(() => {
    const controllers = activeDownloadControllers.current;
    downloadGeneration.current += 1;
    controllers.forEach((controller) => controller.abort());
    controllers.clear();
    setDownloadError(null);

    return () => {
      downloadGeneration.current += 1;
      controllers.forEach((controller) => controller.abort());
      controllers.clear();
    };
  }, [namespace, routeRunId]);

  const handleViewDetails = React.useCallback(
    (patternKey: string) => {
      setSelectedPatternKey(patternKey);
      fireAutoragPatternDetailsViewed(trackEvent, 'resultsTable');
    },
    [trackEvent],
  );

  const handleOpenRunIndexing = React.useCallback(
    (patternName: string) => {
      setRunIndexingError(null);
      createIndexingRunMutation.reset();
      setRunIndexingPatternName(patternName);
    },
    [createIndexingRunMutation],
  );

  const handleCloseRunIndexing = React.useCallback(() => {
    if (createIndexingRunMutation.isPending) {
      return;
    }
    setRunIndexingPatternName(null);
    setRunIndexingError(null);
  }, [createIndexingRunMutation.isPending]);

  const handleConfirmRunIndexing = React.useCallback(
    async ({ runName, description }: { runName: string; description?: string }) => {
      if (!namespace || !runIndexingPattern) {
        setRunIndexingError('Pattern or namespace is not available. Please try again.');
        return;
      }

      const requestOrError = buildIndexingPipelineRunRequest(
        runIndexingPattern,
        runName,
        description,
      );
      if ('error' in requestOrError) {
        setRunIndexingError(requestOrError.error);
        return;
      }

      setRunIndexingError(null);
      try {
        const run = await createIndexingRunMutation.mutateAsync(requestOrError);
        setRunIndexingPatternName(null);
        const runPath = `/develop-train/pipelines/runs/${namespace}/runs/${run.run_id}`;
        notification.success('Indexing pipeline run has been started', undefined, [
          {
            title: 'View run',
            onClick: () => navigate(runPath),
          },
        ]);
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
        setRunIndexingError(errorMessage);
      }
    },
    [namespace, runIndexingPattern, createIndexingRunMutation, notification, navigate],
  );

  const handleSaveNotebook = React.useCallback(
    async (patternName: string, notebookType: 'indexing' | 'inference') => {
      setDownloadError(null);

      if (!namespace) {
        setDownloadError({
          patternName,
          message: 'Namespace is not available. Please try again.',
        });
        return;
      }

      if (!ragPatternsBasePath) {
        setDownloadError({
          patternName,
          message: 'Pattern base path is not available. Please try again.',
        });
        return;
      }

      const notebookFilenames: Record<string, string> = {
        indexing: 'indexing.ipynb',
        inference: 'inference.ipynb',
      };
      const notebookKey = `${ragPatternsBasePath}/${patternName}/${notebookFilenames[notebookType]}`;
      const controller = new AbortController();
      const requestGeneration = downloadGeneration.current;
      activeDownloadControllers.current.add(controller);

      try {
        const notebook = await fetchS3File(namespace, notebookKey, {
          signal: controller.signal,
        });
        if (requestGeneration !== downloadGeneration.current || controller.signal.aborted) {
          return;
        }
        const displayName = sanitizeFilename(pipelineRun?.display_name || 'pipeline');
        // formatPatternName joins the label with a non-breaking space; filenames omit it (PatternA).
        const patternLabel = formatPatternName(patternName).replace(/\u00a0/g, '');
        const safePatternName = sanitizeFilename(patternLabel);
        const filename = `${displayName}_${safePatternName}_${notebookType}_notebook.ipynb`;
        downloadBlob(notebook, filename);
        fireAutoragNotebookDownloaded(trackEvent, notebookType);
      } catch (error) {
        if (
          isAbortError(error) ||
          requestGeneration !== downloadGeneration.current ||
          controller.signal.aborted
        ) {
          return;
        }
        const errorMessage = error instanceof Error ? error.message : 'An unknown error occurred';
        setDownloadError({
          patternName,
          message: `Failed to download ${notebookType} notebook: ${errorMessage}`,
        });
      } finally {
        activeDownloadControllers.current.delete(controller);
      }
    },
    [trackEvent, fetchS3File, namespace, ragPatternsBasePath, pipelineRun?.display_name],
  );

  const runIndexingHandler = indexingPipelineAvailable ? handleOpenRunIndexing : undefined;

  return (
    <>
      <Stack hasGutter className="autorag-results pf-v6-u-h-auto">
        {downloadError && (
          <StackItem>
            <Alert
              variant="danger"
              title="Notebook download failed"
              actionClose={<AlertActionCloseButton onClose={() => setDownloadError(null)} />}
            >
              <strong>Pattern: {formatPatternName(downloadError.patternName)}</strong>
              <br />
              {downloadError.message}
            </Alert>
          </StackItem>
        )}
        <StackItem>
          <AutoragPipelineVisualization
            key={pipelineRun?.run_id}
            runTitle="AutoRAG pipeline run"
            runState={runState}
            treeViewData={treeViewData}
            treeLoadingMode={treeLoadingMode}
            componentStageMap={componentStageMap}
            pipelineRun={pipelineRun}
            namespace={namespace}
            showStageMapUnavailableNotice={shouldShowStageMapUnavailableNotice({
              hasStageMapTask,
              hasComponentStageMap: Boolean(componentStageMap),
              componentStageMapLoading: Boolean(componentStageMapLoading),
              treeLoadingMode,
              runIsTerminal,
            })}
          />
        </StackItem>
        <StackItem>
          <AutoragLeaderboard
            onViewDetails={handleViewDetails}
            onSaveNotebook={handleSaveNotebook}
            onTryPattern={
              onTryPattern ? (patternName) => onTryPattern(patternName, 'resultsTable') : undefined
            }
            onViewCode={
              onViewCode ? (patternName) => onViewCode(patternName, 'resultsTable') : undefined
            }
            onRunIndexingPipeline={runIndexingHandler}
          />
        </StackItem>
      </Stack>
      {selectedPatternKey !== null && selectedIndex >= 0 && (
        <React.Suspense fallback={null}>
          <PatternDetailsModal
            isOpen
            onClose={() => setSelectedPatternKey(null)}
            patterns={patternsArray}
            patternKeys={patternKeys}
            selectedIndex={selectedIndex}
            rank={rankMap[patternKeys[selectedIndex]]}
            patternRankMap={rankMap}
            optimizationMetric={optimizationMetric}
            onPatternChange={(index) => setSelectedPatternKey(patternKeys[index] ?? null)}
            namespace={namespace}
            ragPatternsBasePath={ragPatternsBasePath}
            databaseSecretName={resolveDatabaseSecretName(parameters)}
            maasSecretName={resolveMaaSSecretName(parameters)}
            onSaveNotebook={handleSaveNotebook}
            onTryPattern={
              onTryPattern
                ? (patternName) => onTryPattern(patternName, 'patternDetails')
                : undefined
            }
            onViewCode={
              onViewCode ? (patternName) => onViewCode(patternName, 'patternDetails') : undefined
            }
            onRunIndexingPipeline={runIndexingHandler}
          />
        </React.Suspense>
      )}
      <RunIndexingPipelineModal
        isOpen={runIndexingPatternName !== null}
        onClose={handleCloseRunIndexing}
        onConfirm={handleConfirmRunIndexing}
        isSubmitting={createIndexingRunMutation.isPending}
        pattern={runIndexingPattern}
        sourceRunName={pipelineRun?.display_name}
        errorMessage={runIndexingError}
      />
    </>
  );
}

export default AutoragResults;
