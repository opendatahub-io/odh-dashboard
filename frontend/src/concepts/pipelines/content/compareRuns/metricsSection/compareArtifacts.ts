/* eslint-disable camelcase -- KFP v2beta1 field names */
import {
  ArtifactKF,
  IOTypeKF,
  PipelineArtifactTypeKF,
  PipelineRunKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import { combineMetricArtifacts } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/metricArtifacts';
import { CompareArtifact } from './types';

const EXECUTOR_LOGS_KEY = 'executor-logs';

type TaskOutputArtifact = Omit<CompareArtifact, 'run'>;

const outputArtifacts = (task: PipelineTaskKF): TaskOutputArtifact[] => {
  const taskName = task.name;
  const collected: TaskOutputArtifact[] = [];

  task.outputs?.artifacts?.forEach((group) => {
    if (group.type !== IOTypeKF.OUTPUT || group.artifact_key === EXECUTOR_LOGS_KEY) {
      return;
    }
    const { artifacts } = group;
    if (artifacts.length === 0) {
      return;
    }
    const metrics =
      artifacts.every((artifact) => artifact.type === PipelineArtifactTypeKF.METRIC) &&
      combineMetricArtifacts(artifacts);
    if (metrics) {
      collected.push({
        id: `${task.task_id}:${group.artifact_key}`,
        taskName,
        artifactKey: group.artifact_key,
        artifact: metrics,
      });
      return;
    }
    artifacts.forEach((artifact) => {
      collected.push({
        id: artifact.artifact_id,
        taskName,
        artifactKey: group.artifact_key,
        artifact,
      });
    });
  });

  return collected;
};

/**
 * Output artifacts for one run. Scalar metrics that share an output key are one artifact,
 * so compare columns stay "task > metrics" instead of one column per scalar name.
 */
export const compareArtifactsFromTasks = (
  run: PipelineRunKF,
  tasks: PipelineTaskKF[],
): CompareArtifact[] =>
  tasks.flatMap((task) =>
    outputArtifacts(task).map((artifact) => ({
      ...artifact,
      run,
    })),
  );

export const httpUri = (value?: string): string | undefined =>
  value && (value.startsWith('https://') || value.startsWith('http://')) ? value : undefined;

/** A document body stored on the artifact, when the resource carries one. */
export const documentText = (artifact: ArtifactKF): string | undefined => {
  const entries = Object.entries(artifact.metadata ?? {});
  for (const [key, value] of entries) {
    if (key.startsWith('_kfp_') || typeof value !== 'string' || httpUri(value)) {
      continue;
    }
    if (value.trim()) {
      return value;
    }
  }
  return undefined;
};
