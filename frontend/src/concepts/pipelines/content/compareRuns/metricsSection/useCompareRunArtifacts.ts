import React from 'react';
import useFetchState, {
  FetchState,
  FetchStateCallbackPromise,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { K8sAPIOptions } from '#~/k8sTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import {
  ArtifactKF,
  ArtifactTaskKF,
  PipelineRunKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import {
  ArtifactTaskPageLimitError,
  listAllArtifactTasks,
} from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { listAllTasks } from '#~/concepts/pipelines/apiHooks/useTasksForPipelineRun';
import { allSettledPromises } from '#~/utilities/allSettledPromises';
import {
  compareArtifactsFromTasks,
  linkedOutputArtifactIds,
  runHasEmptyOutputGroup,
  tasksWithLinkedOutputArtifacts,
} from './compareArtifacts';
import { CompareRunArtifactsResult } from './types';

const EMPTY_COMPARE_RUN_ARTIFACTS: CompareRunArtifactsResult = {
  runs: [],
  failedRunIds: [],
  partialRunIds: [],
};

const isAbortReason = (opts: K8sAPIOptions, reason: unknown): boolean =>
  Boolean(opts.signal?.aborted) || (reason instanceof Error && reason.name === 'AbortError');

const throwIfAborted = (opts: K8sAPIOptions, reasons: unknown[]): void => {
  const reason = reasons.find((item) => isAbortReason(opts, item));
  if (reason === undefined) {
    return;
  }
  if (reason instanceof Error) {
    throw reason;
  }
  throw new Error('The operation was aborted.');
};

type LoadedTaskList = {
  run: PipelineRunKF;
  tasks: PipelineTaskKF[];
  failed: boolean;
};

export const loadCompareRunArtifacts = async (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runs: PipelineRunKF[],
): Promise<CompareRunArtifactsResult> => {
  const selected = runs.filter((run) => run.run_id.length > 0);
  if (selected.length === 0) {
    return { runs: [], failedRunIds: [], partialRunIds: [] };
  }

  // One run's task list can fail without discarding the runs that loaded.
  const [loadedTaskLists, failedTaskLists] = await allSettledPromises<LoadedTaskList, unknown>(
    selected.map(async (run) => {
      try {
        return { run, tasks: await listAllTasks(api, opts, run.run_id), failed: false };
      } catch (error) {
        if (isAbortReason(opts, error)) {
          throw error;
        }
        return { run, tasks: [], failed: true };
      }
    }),
  );
  throwIfAborted(
    opts,
    failedTaskLists.map((failure) => failure.reason),
  );

  const taskLists = loadedTaskLists.map((result) => result.value);
  const failedRunIds = taskLists.flatMap((item) => (item.failed ? [item.run.run_id] : []));
  const loadedLists = taskLists.filter((item) => !item.failed);

  const runIdsNeedingLinks = loadedLists.flatMap((item) =>
    runHasEmptyOutputGroup(item.tasks) ? [item.run.run_id] : [],
  );
  const links: ArtifactTaskKF[] = [];
  const linkFailedRunIds = new Set<string>();
  if (runIdsNeedingLinks.length > 0) {
    // One run's page walk can fail without dropping links already loaded for the others.
    const [loadedLinkLists, failedLinkLists] = await allSettledPromises<
      { runId: string; links: ArtifactTaskKF[]; truncated: boolean },
      unknown
    >(
      runIdsNeedingLinks.map(async (runId) => {
        try {
          return { runId, links: await listAllArtifactTasks(api, opts, runId), truncated: false };
        } catch (error) {
          if (isAbortReason(opts, error)) {
            throw error;
          }
          const kept =
            error instanceof ArtifactTaskPageLimitError && error.runId === runId ? error.tasks : [];
          return { runId, links: kept, truncated: true };
        }
      }),
    );
    throwIfAborted(
      opts,
      failedLinkLists.map((failure) => failure.reason),
    );
    loadedLinkLists.forEach((result) => {
      links.push(...result.value.links);
      if (result.value.truncated) {
        linkFailedRunIds.add(result.value.runId);
      }
    });
  }

  const artifactsById = new Map<string, ArtifactKF>();
  // Producer-name checks stay inside each run. Another run can reuse the same task name.
  const linkedIds = [
    ...new Set(loadedLists.flatMap((item) => linkedOutputArtifactIds(item.tasks, links))),
  ];
  const [loadedLinks, failedLinks] = await allSettledPromises<
    { artifactId: string; artifact?: ArtifactKF; failed: boolean },
    unknown
  >(
    linkedIds.map(async (artifactId) => {
      try {
        return {
          artifactId,
          artifact: await api.getArtifactResource(opts, artifactId),
          failed: false,
        };
      } catch (error) {
        if (isAbortReason(opts, error)) {
          throw error;
        }
        return { artifactId, failed: true };
      }
    }),
  );
  throwIfAborted(
    opts,
    failedLinks.map((failure) => failure.reason),
  );
  const failedArtifactIds = new Set<string>();
  loadedLinks.forEach((result) => {
    if (result.value.failed || !result.value.artifact) {
      failedArtifactIds.add(result.value.artifactId);
      return;
    }
    artifactsById.set(result.value.artifactId, result.value.artifact);
  });

  const incompleteRunIds = new Set<string>(linkFailedRunIds);
  links.forEach((link) => {
    if (failedArtifactIds.has(link.artifact_id)) {
      incompleteRunIds.add(link.run_id);
    }
  });
  const failedRunIdSet = new Set(failedRunIds);
  const partialRunIds = selected.flatMap((run) =>
    incompleteRunIds.has(run.run_id) && !failedRunIdSet.has(run.run_id) ? [run.run_id] : [],
  );

  return {
    failedRunIds,
    partialRunIds,
    runs: loadedLists.map((item) => ({
      run: item.run,
      artifacts: compareArtifactsFromTasks(
        item.run,
        tasksWithLinkedOutputArtifacts(item.tasks, links, artifactsById),
      ),
    })),
  };
};

const useCompareRunArtifacts = (runs: PipelineRunKF[]): FetchState<CompareRunArtifactsResult> => {
  const { api } = usePipelinesAPI();

  const call = React.useCallback<FetchStateCallbackPromise<CompareRunArtifactsResult>>(
    (opts) => loadCompareRunArtifacts(api, opts, runs),
    [api, runs],
  );

  return useFetchState(call, EMPTY_COMPARE_RUN_ARTIFACTS);
};

export default useCompareRunArtifacts;
