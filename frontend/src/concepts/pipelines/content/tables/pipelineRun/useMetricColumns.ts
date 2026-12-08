import React from 'react';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { scalarMetricRows } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/metricArtifacts';
import { getRegisteredModelData } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils';
import useCompareRunArtifacts from '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts';
import { ArtifactProperty } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/types';
import { RunWithMetrics } from '#~/concepts/pipelines/content/tables/pipelineRun/types';
import { getMetricsColumnsLocalStorageKey } from './utils';

export const useMetricColumnNames = (
  metricsNames: Set<string>,
  experimentId?: string,
): string[] => {
  const metricsColumnsLocalStorageKey = getMetricsColumnsLocalStorageKey(experimentId);
  const metricsColumnsLocalStorageItem = localStorage.getItem(metricsColumnsLocalStorageKey) ?? '';
  const storedMetricsColumnNames: string[] | undefined = metricsColumnsLocalStorageItem
    ? JSON.parse(metricsColumnsLocalStorageItem)
    : undefined;
  const [firstDefaultMetricColumn, secondDefaultMetricColumn] = [...metricsNames];

  // Defaults include at least 1 and no more than 2 metrics.
  const defaultMetricsColumnNames = React.useMemo(
    () => [
      ...(firstDefaultMetricColumn ? [firstDefaultMetricColumn] : []),
      ...(secondDefaultMetricColumn ? [secondDefaultMetricColumn] : []),
    ],
    [firstDefaultMetricColumn, secondDefaultMetricColumn],
  );
  const metricsColumnNames = storedMetricsColumnNames ?? defaultMetricsColumnNames;

  // Set default metric columns in localStorage when no prior stored
  // columns exist and at least 1 metric exists to use as a default.
  React.useEffect(() => {
    if (
      metricsColumnsLocalStorageKey &&
      !storedMetricsColumnNames &&
      defaultMetricsColumnNames.length
    ) {
      localStorage.setItem(
        metricsColumnsLocalStorageKey,
        JSON.stringify(defaultMetricsColumnNames),
      );
    }
  }, [defaultMetricsColumnNames, metricsColumnsLocalStorageKey, storedMetricsColumnNames]);

  return metricsColumnNames;
};

export const useMetricColumns = (
  runs: PipelineRunKF[],
  experimentId?: string,
): {
  runs: RunWithMetrics[];
  metricsColumnNames: string[];
  runArtifactsLoaded: boolean;
  runArtifactsError: Error | undefined;
  failedRunIds: string[];
  partialRunIds: string[];
  refreshRunArtifacts: () => void;
} => {
  const [compareLoad, runArtifactsLoaded, runArtifactsError, refreshRunArtifacts] =
    useCompareRunArtifacts(runs);
  const compareRuns = compareLoad.runs;
  const metricsNames = new Set<string>();

  const runsWithMetrics: RunWithMetrics[] = runs.map((run) => ({
    ...run,
    modelRegistered: compareRuns.some(
      (compareRun) =>
        compareRun.run.run_id === run.run_id &&
        compareRun.artifacts.some((compareArtifact) =>
          getRegisteredModelData(compareArtifact.artifact.metadata),
        ),
    ),
    metrics: compareRuns.reduce((acc: ArtifactProperty[], compareRun) => {
      if (compareRun.run.run_id !== run.run_id) {
        return acc;
      }
      compareRun.artifacts.forEach((compareArtifact) => {
        if (compareArtifact.artifact.type !== PipelineArtifactTypeKF.METRIC) {
          return;
        }
        scalarMetricRows(compareArtifact.artifact).forEach((metric) => {
          metricsNames.add(metric.name);
          acc.push(metric);
        });
      });
      return acc;
    }, []),
  }));

  const metricsColumnNames = useMetricColumnNames(metricsNames, experimentId);

  return {
    runs: runsWithMetrics,
    metricsColumnNames,
    runArtifactsLoaded,
    runArtifactsError,
    failedRunIds: compareLoad.failedRunIds,
    partialRunIds: compareLoad.partialRunIds,
    refreshRunArtifacts: () => {
      void refreshRunArtifacts();
    },
  };
};
