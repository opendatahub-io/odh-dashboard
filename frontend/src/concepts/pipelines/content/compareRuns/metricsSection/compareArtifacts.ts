/* eslint-disable camelcase -- KFP v2beta1 field names */
import {
  ArtifactKF,
  ArtifactTaskKF,
  IOArtifactKF,
  IOTypeKF,
  PipelineArtifactTypeKF,
  PipelineRunKF,
  PipelineTaskKF,
} from '#~/concepts/pipelines/kfTypes';
import { combineMetricArtifacts } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/metricArtifacts';
import { CompareArtifact } from './types';

const EXECUTOR_LOGS_KEY = 'executor-logs';

type TaskOutputArtifact = Omit<CompareArtifact, 'run'>;

const outputArtifacts = (run: PipelineRunKF, task: PipelineTaskKF): TaskOutputArtifact[] => {
  const taskName = task.name;
  const collected: TaskOutputArtifact[] = [];

  task.outputs?.artifacts?.forEach((group) => {
    if (group.type !== IOTypeKF.OUTPUT || group.artifact_key === EXECUTOR_LOGS_KEY) {
      return;
    }
    const { artifacts } = group;
    // Linked artifacts are copied onto empty groups before this runs.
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
        id: `${run.run_id}:${task.task_id}:${group.artifact_key}:${artifact.artifact_id}`,
        taskName,
        artifactKey: group.artifact_key,
        artifact,
      });
    });
  });

  return collected;
};

const isEmptyOutputGroup = (group: IOArtifactKF): boolean =>
  group.artifact_key !== EXECUTOR_LOGS_KEY && group.artifacts.length === 0;

const linkMatchesGroup = (
  task: PipelineTaskKF,
  group: IOArtifactKF,
  link: ArtifactTaskKF,
): boolean =>
  link.run_id === task.run_id &&
  link.task_id === task.task_id &&
  link.key === group.artifact_key &&
  link.type === group.type;

/** True when ListTasks left an output group with no embedded artifacts. */
export const runHasEmptyOutputGroup = (tasks: PipelineTaskKF[]): boolean =>
  tasks.some((task) => (task.outputs?.artifacts ?? []).some(isEmptyOutputGroup));

/** Artifact ids to load for empty output groups that have a matching artifact-task link. */
export const linkedOutputArtifactIds = (
  tasks: PipelineTaskKF[],
  links: ArtifactTaskKF[],
): string[] => {
  const ids = new Set<string>();
  tasks.forEach((task) => {
    (task.outputs?.artifacts ?? []).forEach((group) => {
      if (!isEmptyOutputGroup(group)) {
        return;
      }
      links.forEach((link) => {
        if (linkMatchesGroup(task, group, link)) {
          ids.add(link.artifact_id);
        }
      });
    });
  });
  return [...ids];
};

/**
 * Copy linked artifacts onto output groups that ListTasks returned empty.
 * An embedded artifact stays in place.
 */
export const tasksWithLinkedOutputArtifacts = (
  tasks: PipelineTaskKF[],
  links: ArtifactTaskKF[],
  artifactsById: ReadonlyMap<string, ArtifactKF>,
): PipelineTaskKF[] =>
  tasks.map((task) => {
    const groups = task.outputs?.artifacts;
    if (!groups?.some(isEmptyOutputGroup)) {
      return task;
    }
    return {
      ...task,
      outputs: {
        ...task.outputs,
        artifacts: groups.map((group) => {
          if (!isEmptyOutputGroup(group)) {
            return group;
          }
          const artifacts = links.flatMap((link) => {
            if (!linkMatchesGroup(task, group, link)) {
              return [];
            }
            const artifact = artifactsById.get(link.artifact_id);
            return artifact ? [artifact] : [];
          });
          return artifacts.length > 0 ? { ...group, artifacts } : group;
        }),
      },
    };
  });

/**
 * Output artifacts for one run. Scalar metrics that share an output key are one artifact,
 * so compare columns stay "task > metrics" instead of one column per scalar name.
 */
export const compareArtifactsFromTasks = (
  run: PipelineRunKF,
  tasks: PipelineTaskKF[],
): CompareArtifact[] =>
  tasks.flatMap((task) =>
    outputArtifacts(run, task).map((artifact) => ({
      ...artifact,
      run,
    })),
  );
