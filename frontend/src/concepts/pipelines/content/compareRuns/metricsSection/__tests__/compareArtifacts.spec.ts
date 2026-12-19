/* eslint-disable camelcase -- KFP v2beta1 field names */
import {
  ArtifactKF,
  IOArtifactKF,
  IOTypeKF,
  PipelineArtifactTypeKF,
  PipelineRunKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import {
  compareArtifactsFromTasks,
  tasksWithLinkedOutputArtifacts,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/compareArtifacts';
import { filterCompareArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/utils';
import { MetricsType } from '#~/concepts/pipelines/content/compareRuns/metricsSection/const';
import { generateTableStructure } from '#~/concepts/pipelines/content/compareRuns/metricsSection/scalar/utils';

const run = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;

const task = (overrides: Partial<PipelineTaskKF>): PipelineTaskKF => ({
  name: 'record-metrics',
  task_id: 'task-1',
  run_id: 'run-a',
  ...overrides,
});

const metric = (name: string, value: number): ArtifactKF => ({
  artifact_id: `${name}-id`,
  name,
  type: PipelineArtifactTypeKF.METRIC,
  number_value: value,
  metadata: { _kfp_schema_version: '0.0.1', [name]: value },
});

describe('compareArtifactsFromTasks', () => {
  it('should combine scalar metrics under the output key', () => {
    const artifacts = compareArtifactsFromTasks(run, [
      task({
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'metrics',
              artifacts: [metric('accuracy', 0.91), metric('loss', 0.09)],
            },
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'executor-logs',
              artifacts: [metric('executor-logs', 0)],
            },
          ],
        },
      }),
    ]);

    expect(artifacts).toHaveLength(1);
    expect(artifacts[0]?.id).toBe('task-1:metrics');
    expect(artifacts[0]?.taskName).toBe('record-metrics');
    expect(artifacts[0]?.artifactKey).toBe('metrics');
    expect(
      generateTableStructure([{ run, artifacts }]).data.map((row) => [row.key, row.values]),
    ).toEqual([
      ['accuracy', ['0.91']],
      ['loss', ['0.09']],
    ]);
  });

  it('should keep confusion matrix and ROC artifacts on their own outputs', () => {
    const artifacts = compareArtifactsFromTasks(run, [
      task({
        name: 'record-roc',
        task_id: 'roc',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'classification_metrics',
              artifacts: [
                {
                  artifact_id: 'roc-id',
                  name: 'classification_metrics',
                  type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
                  metadata: {
                    confidenceMetrics: [
                      { confidenceThreshold: 0.5, falsePositiveRate: 0.1, recall: 0.9 },
                    ],
                  },
                },
              ],
            },
          ],
        },
      }),
      task({
        name: 'record-confusion-matrix',
        task_id: 'matrix',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'classification_metrics',
              artifacts: [
                {
                  artifact_id: 'matrix-id',
                  name: 'classification_metrics',
                  type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
                  metadata: {
                    confusionMatrix: {
                      annotationSpecs: [{ displayName: '0' }],
                      rows: [{ row: [1] }],
                    },
                  },
                },
              ],
            },
          ],
        },
      }),
    ]);
    const packaged = [{ run, artifacts }];

    expect(
      filterCompareArtifacts(packaged, MetricsType.ROC_CURVE).flatMap((item) => item.artifacts),
    ).toEqual([expect.objectContaining({ taskName: 'record-roc' })]);
    expect(
      filterCompareArtifacts(packaged, MetricsType.CONFUSION_MATRIX).map(
        (item) => item.artifacts[0]?.taskName,
      ),
    ).toEqual(['record-confusion-matrix']);
  });

  it('should keep a shared artifact selectable on each run', () => {
    const shared = {
      artifact_id: 'shared-roc',
      name: 'classification_metrics',
      type: PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
      metadata: {
        confidenceMetrics: [{ confidenceThreshold: 0.5, falsePositiveRate: 0.1, recall: 0.9 }],
      },
    };
    const output = {
      type: IOTypeKF.OUTPUT,
      artifact_key: 'classification_metrics',
      artifacts: [shared],
    };
    const runA = compareArtifactsFromTasks(run, [
      task({ task_id: 'task-a', outputs: { artifacts: [output] } }),
    ]);
    const runB = compareArtifactsFromTasks(
      { run_id: 'run-b', display_name: 'Run B' } as PipelineRunKF,
      [task({ task_id: 'task-b', run_id: 'run-b', outputs: { artifacts: [output] } })],
    );

    expect(runA[0]?.id).toBe('run-a:task-a:classification_metrics:shared-roc');
    expect(runB[0]?.id).toBe('run-b:task-b:classification_metrics:shared-roc');
  });

  it('should use a linked artifact when the output group has none embedded', () => {
    const html = {
      artifact_id: 'html-uuid',
      name: 'html',
      type: PipelineArtifactTypeKF.HTML,
      uri: 's3://bucket/page',
    };
    const tasks = tasksWithLinkedOutputArtifacts(
      [
        task({
          outputs: {
            artifacts: [
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'metrics',
                artifacts: [metric('accuracy', 0.91)],
              },
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'html',
                artifacts: [],
              },
            ],
          },
        }),
      ],
      [
        {
          artifact_id: 'html-uuid',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'html',
        },
        {
          artifact_id: 'metrics-link',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'metrics',
        },
      ],
      new Map([['html-uuid', html]]),
    );
    const artifacts = compareArtifactsFromTasks(run, tasks);

    expect(artifacts.map((artifact) => artifact.artifact.artifact_id)).toEqual([
      'accuracy-id',
      'html-uuid',
    ]);
    expect(artifacts[1]?.artifact.type).toBe(PipelineArtifactTypeKF.HTML);
  });

  it('should include an iterator output on the producing task and skip the parent copy', () => {
    const produced = metric('accuracy', 0.91);
    const artifacts = compareArtifactsFromTasks(run, [
      task({
        name: 'train',
        task_id: 'iter-0',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.ITERATOR_OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'train' },
              artifacts: [produced],
            },
            {
              type: IOTypeKF.ITERATOR_OUTPUT,
              artifact_key: 'executor-logs',
              producer: { task_name: 'train' },
              artifacts: [metric('executor-logs', 0)],
            },
          ],
        },
      }),
      task({
        name: 'loop',
        task_id: 'loop-1',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.ITERATOR_OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'train' },
              artifacts: [produced],
            },
          ],
        },
      }),
    ]);

    expect(artifacts.map((artifact) => artifact.taskName)).toEqual(['train']);
    expect(artifacts[0]?.artifact.artifact_id).toBe('accuracy-id');
  });

  it('should keep a one-of output when its producing task is absent and skip it when the branch is present', () => {
    const produced = metric('accuracy', 0.5);
    const onlyParent = compareArtifactsFromTasks(run, [
      task({
        name: 'condition',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.ONE_OF_OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'missing-branch' },
              artifacts: [produced],
            },
          ],
        },
      }),
    ]);
    const withBranch = compareArtifactsFromTasks(run, [
      task({
        name: 'branch',
        task_id: 'branch-1',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'branch' },
              artifacts: [produced],
            },
          ],
        },
      }),
      task({
        name: 'condition',
        task_id: 'cond-1',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.ONE_OF_OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'branch' },
              artifacts: [produced],
            },
          ],
        },
      }),
    ]);

    expect(onlyParent).toHaveLength(1);
    expect(withBranch.map((artifact) => artifact.taskName)).toEqual(['branch']);
  });

  it('should keep a propagated output when the producing task belongs to another run', () => {
    const produced = metric('accuracy', 0.4);
    const artifacts = compareArtifactsFromTasks(run, [
      task({
        name: 'condition',
        task_id: 'cond-a',
        run_id: 'run-a',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.ONE_OF_OUTPUT,
              artifact_key: 'metrics',
              producer: { task_name: 'train' },
              artifacts: [produced],
            },
          ],
        },
      }),
      task({
        name: 'train',
        task_id: 'train-b',
        run_id: 'run-b',
        outputs: {
          artifacts: [
            {
              type: IOTypeKF.OUTPUT,
              artifact_key: 'metrics',
              artifacts: [metric('loss', 0.1)],
            },
          ],
        },
      }),
    ]);

    expect(artifacts.map((artifact) => artifact.taskName)).toEqual(['condition', 'train']);
  });

  it('should read an output group that omits its artifacts field', () => {
    const omitted = {
      type: IOTypeKF.OUTPUT,
      artifact_key: 'metrics',
    } as IOArtifactKF;
    const tasks = tasksWithLinkedOutputArtifacts(
      [task({ outputs: { artifacts: [omitted] } })],
      [
        {
          artifact_id: 'accuracy-id',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'metrics',
        },
      ],
      new Map([['accuracy-id', metric('accuracy', 0.91)]]),
    );

    expect(compareArtifactsFromTasks(run, tasks)[0]?.artifact.artifact_id).toBe('accuracy-id');
  });
});
