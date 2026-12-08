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

const COMPARE_OUTPUT_TYPES = new Set<IOTypeKF>([
  IOTypeKF.OUTPUT,
  IOTypeKF.ITERATOR_OUTPUT,
  IOTypeKF.ONE_OF_OUTPUT,
]);

type TaskOutputArtifact = Omit<CompareArtifact, 'run'>;

/** User outputs. Executor logs and input relationships stay out. */
const isCompareOutputGroup = (group: IOArtifactKF): boolean =>
  COMPARE_OUTPUT_TYPES.has(group.type) && group.artifact_key !== EXECUTOR_LOGS_KEY;

/**
 * A loop or condition parent re-links an artifact the producing task already owns.
 * Keep that copy when the producing task is not in this run.
 * Producer names are matched inside the task's run, so another compared run cannot hide it.
 */
const isPropagatedCopy = (
  task: PipelineTaskKF,
  group: IOArtifactKF,
  tasks: PipelineTaskKF[],
): boolean => {
  const producerName = group.producer?.task_name;
  if (!producerName || producerName === task.name) {
    return false;
  }
  return tasks.some(
    (other) =>
      other.run_id === task.run_id && other.task_id !== task.task_id && other.name === producerName,
  );
};

/** protojson omits an empty repeated field, so a missing list is an empty group. */
const groupArtifacts = (group: IOArtifactKF): ArtifactKF[] => {
  const { artifacts } = group;
  return Array.isArray(artifacts) ? artifacts : [];
};

const comparableOutputGroups = (task: PipelineTaskKF, tasks: PipelineTaskKF[]): IOArtifactKF[] =>
  (task.outputs?.artifacts ?? []).filter(
    (group) => isCompareOutputGroup(group) && !isPropagatedCopy(task, group, tasks),
  );

const outputArtifacts = (
  run: PipelineRunKF,
  task: PipelineTaskKF,
  tasks: PipelineTaskKF[],
): TaskOutputArtifact[] => {
  const taskName = task.name;
  const collected: TaskOutputArtifact[] = [];

  comparableOutputGroups(task, tasks).forEach((group) => {
    const artifacts = groupArtifacts(group);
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

const isEmptyOutputGroup = (
  task: PipelineTaskKF,
  group: IOArtifactKF,
  tasks: PipelineTaskKF[],
): boolean =>
  groupArtifacts(group).length === 0 &&
  isCompareOutputGroup(group) &&
  !isPropagatedCopy(task, group, tasks);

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
  tasks.some((task) =>
    (task.outputs?.artifacts ?? []).some((group) => isEmptyOutputGroup(task, group, tasks)),
  );

/** Artifact ids to load for empty output groups that have a matching artifact-task link. */
export const linkedOutputArtifactIds = (
  tasks: PipelineTaskKF[],
  links: ArtifactTaskKF[],
): string[] => {
  const ids = new Set<string>();
  tasks.forEach((task) => {
    (task.outputs?.artifacts ?? []).forEach((group) => {
      if (!isEmptyOutputGroup(task, group, tasks)) {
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
    if (!groups?.some((group) => isEmptyOutputGroup(task, group, tasks))) {
      return task;
    }
    return {
      ...task,
      outputs: {
        ...task.outputs,
        artifacts: groups.map((group) => {
          if (!isEmptyOutputGroup(task, group, tasks)) {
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
    outputArtifacts(run, task, tasks).map((artifact) => ({
      ...artifact,
      run,
    })),
  );
