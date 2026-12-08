/* eslint-disable camelcase */
import { buildMockRunKF } from '@odh-dashboard/internal/__mocks__/mockRunKF';
import type { PipelineTaskKF } from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import {
  IOTypeKF,
  PipelineArtifactTypeKF,
  RuntimeStateKF,
  TaskPodTypeKF,
  TaskStateKF,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';

const taskState = (state: RuntimeStateKF | undefined): TaskStateKF => {
  switch (state) {
    case RuntimeStateKF.FAILED:
      return TaskStateKF.FAILED;
    case RuntimeStateKF.CANCELED:
      return TaskStateKF.SKIPPED;
    case RuntimeStateKF.SKIPPED:
      return TaskStateKF.SKIPPED;
    case RuntimeStateKF.RUNNING:
    case RuntimeStateKF.PENDING:
      return TaskStateKF.RUNNING;
    default:
      return TaskStateKF.SUCCEEDED;
  }
};

/** Iris training tasks. Pod names match the run-details log fixtures. */
export const irisPipelineTasks = (runId: string): PipelineTaskKF[] =>
  (buildMockRunKF().run_details.task_details ?? []).map((detail) => ({
    name: detail.display_name ?? detail.task_id,
    task_id: detail.task_id,
    run_id: runId,
    state: taskState(detail.state),
    create_time: detail.create_time,
    end_time: detail.end_time,
    pods: (detail.child_tasks ?? []).map((child) => ({
      name: child.pod_name,
      uid: child.pod_name,
      type: TaskPodTypeKF.EXECUTOR,
    })),
  }));

/** Cached create-dataset has no executor pod, so the logs tab shows the cache alert. */
export const cachedCreateDatasetTasks = (runId: string): PipelineTaskKF[] =>
  irisPipelineTasks(runId).map((task) =>
    task.name === 'create-dataset' ? { ...task, state: TaskStateKF.CACHED, pods: [] } : task,
  );

const markdownArtifactUri =
  's3://aballant-pipelines/metrics-visualization-pipeline/16dbff18-a3d5-4684-90ac-4e6198a9da0f/markdown-visualization/markdown_artifact';

/** Metrics-visualization tasks whose artifact ids match the storage intercepts. */
export const metricsVisualizationTasks = (runId: string): PipelineTaskKF[] => [
  {
    name: 'html-visualization',
    task_id: 'html-visualization',
    run_id: runId,
    state: TaskStateKF.SUCCEEDED,
    outputs: {
      artifacts: [
        {
          type: IOTypeKF.OUTPUT,
          artifact_key: 'html_artifact',
          artifacts: [
            {
              artifact_id: '18',
              name: 'html_artifact',
              type: PipelineArtifactTypeKF.HTML,
              uri: 's3://aballant-pipelines/metrics-visualization-pipeline/5e873c64-39fa-4dd4-83db-eff0cdd1e274/html-visualization/html_artifact',
            },
          ],
        },
      ],
    },
  },
  {
    name: 'markdown-visualization',
    task_id: 'markdown-visualization',
    run_id: runId,
    state: TaskStateKF.SUCCEEDED,
    outputs: {
      artifacts: [
        {
          type: IOTypeKF.OUTPUT,
          artifact_key: 'markdown_artifact',
          artifacts: [
            {
              artifact_id: '16',
              name: 'markdown_artifact',
              type: PipelineArtifactTypeKF.MARKDOWN,
              uri: markdownArtifactUri,
            },
          ],
        },
      ],
    },
  },
];

/** Classification artifact 8 carries the registered-model metadata the runs table used to read from MLMD. */
export const registeredModelTask = (runId: string): PipelineTaskKF => ({
  name: 'register-model',
  task_id: `${runId}-register-model`,
  run_id: runId,
  state: TaskStateKF.SUCCEEDED,
  outputs: {
    artifacts: [
      {
        type: IOTypeKF.OUTPUT,
        artifact_key: 'metrics',
        artifacts: [
          {
            artifact_id: '8',
            name: 'registered model metrics',
            type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
            metadata: {
              registeredModelName: 'model',
              registeredModelId: '1',
              modelVersionName: '1',
              modelVersionId: '1',
              modelRegistryName: 'model-registry',
            },
          },
        ],
      },
    ],
  },
});

export const interceptRunTasks = (
  namespace: string,
  runId: string,
  tasks: PipelineTaskKF[],
): void => {
  cy.intercept(
    {
      method: 'GET',
      pathname: `/api/service/pipelines/${namespace}/dspa/apis/v2beta1/runs/${runId}/tasks`,
    },
    { tasks },
  );
};

/** Any run on the runs table gets the registered-model task. Ids stay on repeated query keys. */
export const interceptRegisteredModelTasks = (namespace: string): void => {
  cy.intercept(
    {
      method: 'GET',
      url: new RegExp(
        `/api/service/pipelines/${namespace}/dspa/apis/v2beta1/runs/[^/?]+/tasks(?:\\?|$)`,
      ),
    },
    (req) => {
      const match = req.url.match(/\/runs\/([^/?]+)\/tasks/);
      const runId = match?.[1] ? decodeURIComponent(match[1]) : '';
      req.reply({ tasks: [registeredModelTask(runId)] });
    },
  );
};

/**
 * ListArtifactTasks uses repeated keys (`run_ids=a&run_ids=b`), not one comma-joined value.
 */
export const interceptArtifactTasks = (namespace: string): void => {
  cy.intercept(
    {
      method: 'GET',
      pathname: `/api/service/pipelines/${namespace}/dspa/apis/v2beta1/artifact_tasks`,
    },
    (req) => {
      const runIds = new URL(req.url).searchParams.getAll('run_ids');
      runIds.forEach((runId) => {
        expect(runId, 'artifact task run id').to.not.include(',');
      });
      req.reply({ artifact_tasks: [] });
    },
  );
};
