import * as React from 'react';
import useFetch, {
  FetchStateCallbackPromise,
  FetchStateObject,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetch';
import { K8sAPIOptions } from '#~/k8sTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { isPipelineRunFinished } from '#~/concepts/pipelines/apiHooks/usePipelineRunById';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { ArtifactTaskKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { POLL_INTERVAL } from '#~/utilities/const';

const LIST_ARTIFACT_TASKS_PAGE_SIZE = 100;
/** Stop a missing or repeating page token from walking forever. 100 pages is 10k links. */
const MAX_ARTIFACT_TASK_PAGES = 100;

export const listAllArtifactTasks = async (
  api: PipelineAPIs,
  opts: K8sAPIOptions,
  runId: string,
): Promise<ArtifactTaskKF[]> => {
  const artifactTasks: ArtifactTaskKF[] = [];
  const seenTokens = new Set<string>();
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_ARTIFACT_TASK_PAGES; page++) {
    const response = await api.listArtifactTasks(opts, {
      // One id is still the repeated-key form (`run_ids=runId`), not `run_ids={runId}`.
      runIds: [runId],
      pageSize: LIST_ARTIFACT_TASKS_PAGE_SIZE,
      pageToken,
    });
    artifactTasks.push(...(response.artifact_tasks ?? []));
    const nextToken = response.next_page_token;
    if (!nextToken) {
      return artifactTasks;
    }
    if (seenTokens.has(nextToken)) {
      throw new Error(`ListArtifactTasks page token repeated for run ${runId}`);
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  throw new Error(`ListArtifactTasks for run ${runId} exceeded ${MAX_ARTIFACT_TASK_PAGES} pages`);
};

const useArtifactsForPipelineRun = (
  run: PipelineRunKF | null,
): FetchStateObject<ArtifactTaskKF[]> => {
  const { api } = usePipelinesAPI();
  const isFinished = isPipelineRunFinished(run);

  const call = React.useCallback<FetchStateCallbackPromise<ArtifactTaskKF[]>>(
    (opts) => {
      if (!run?.run_id) {
        return Promise.reject(new NotReadyError('No pipeline run'));
      }
      return listAllArtifactTasks(api, opts, run.run_id);
    },
    [api, run?.run_id],
  );

  return useFetch(call, [], {
    refreshRate: !run || isFinished ? 0 : POLL_INTERVAL,
    initialPromisePurity: true,
  });
};

export default useArtifactsForPipelineRun;
