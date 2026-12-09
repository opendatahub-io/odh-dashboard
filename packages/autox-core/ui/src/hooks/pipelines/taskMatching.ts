import type { PipelineRunTaskDetail } from '../../api/pipelines/types';
import { RuntimeStateKF, type RunDetailsKF, type TaskDetailKF } from '../../api/pipelines/kfTypes';

/**
 * Shared KFP task-matching helpers for resolving pipeline components to their
 * executor tasks and S3 artifact directories. Moved here from the autorag and
 * automl `useComponentStatuses` hooks (where they were duplicated verbatim).
 */

export function componentIdToTaskId(componentId: string): string {
  return componentId.replace(/_/g, '-');
}

/** Tasks on a run. `run_details.task_details` is not read. */
export function pipelineRunTasks(
  run?: {
    tasks?: PipelineRunTaskDetail[];
  } | null,
): PipelineRunTaskDetail[] {
  return run?.tasks ?? [];
}

/**
 * Names that identify a task for component matching and S3 directories.
 * `name` is the spec task name and the artifact directory. `display_name`
 * is the same directory on the old task_details payload. `task_id` is the
 * runtime id; fake data sometimes stores the spec name there.
 */
export function taskIdentityNames(task: {
  task_id?: string;
  name?: string;
  display_name?: string;
}): string[] {
  const names = [task.name, task.display_name, task.task_id].filter(
    (name): name is string => name != null && name !== '',
  );
  return [...new Set(names)];
}

/**
 * Identity used to name a task and to exclude system tasks.
 * `name` is the spec task name. KFP overwrites `display_name` with shared
 * labels such as "Condition Branch", so that label is not an identity.
 */
const taskLabel = (task: PipelineRunTaskDetail): string =>
  task.name || task.display_name || task.task_id;

function runtimeState(state: string | undefined): RuntimeStateKF | undefined {
  switch (state) {
    case RuntimeStateKF.RUNTIME_STATE_UNSPECIFIED:
      return RuntimeStateKF.RUNTIME_STATE_UNSPECIFIED;
    case RuntimeStateKF.PENDING:
      return RuntimeStateKF.PENDING;
    case RuntimeStateKF.RUNNING:
      return RuntimeStateKF.RUNNING;
    case RuntimeStateKF.SUCCEEDED:
      return RuntimeStateKF.SUCCEEDED;
    case RuntimeStateKF.SKIPPED:
      return RuntimeStateKF.SKIPPED;
    case RuntimeStateKF.FAILED:
      return RuntimeStateKF.FAILED;
    case RuntimeStateKF.CANCELING:
      return RuntimeStateKF.CANCELING;
    case RuntimeStateKF.CANCELED:
      return RuntimeStateKF.CANCELED;
    case RuntimeStateKF.CACHED:
      return RuntimeStateKF.CACHED;
    case RuntimeStateKF.PAUSED:
      return RuntimeStateKF.PAUSED;
    default:
      return undefined;
  }
}

/**
 * Project `run.tasks` into the RunDetails shape the topology helpers already
 * match on. `display_name` is the spec task name (`name`). KFP overwrites the
 * API display_name to labels such as "Condition Branch", and the topology
 * matcher treats display_name as the node id. `start_time` falls back to
 * `create_time` because PipelineTask has no start.
 */
export function runDetailsFromTasks(
  tasks: PipelineRunTaskDetail[] | undefined,
): RunDetailsKF | undefined {
  if (tasks == null) {
    return undefined;
  }
  // RunDetailsKF keeps the KFP task_details field names the topology helpers match on.
  /* eslint-disable camelcase */
  const taskDetails: TaskDetailKF[] = tasks.map((task) => ({
    run_id: task.run_id ?? '',
    task_id: task.task_id,
    display_name: task.name || task.display_name,
    create_time: task.create_time ?? task.start_time ?? '',
    start_time: task.start_time ?? task.create_time ?? '',
    end_time: task.end_time ?? '',
    execution_id: task.execution_id,
    state: runtimeState(task.state),
    state_history: task.state_history?.map((entry) => ({
      update_time: entry.update_time,
      state: entry.state ?? '',
    })),
    parent_task_id: task.parent_task_id,
  }));
  return { task_details: taskDetails };
  /* eslint-enable camelcase */
}

/** Match a component's base task id or a KFP branch suffix variant (e.g. `-2`). */
export function matchesComponentTaskName(taskName: string, componentId: string): boolean {
  const baseTaskId = componentIdToTaskId(componentId);
  if (taskName === baseTaskId) {
    return true;
  }

  const suffixPrefix = `${baseTaskId}-`;
  if (!taskName.startsWith(suffixPrefix)) {
    return false;
  }

  const suffix = taskName.slice(suffixPrefix.length);
  return /^\d+$/.test(suffix);
}

/** KFP emits a lightweight `-driver` task per component; exclude it from status lookup. */
export const isKfpDriverTaskName = (taskName: string): boolean => taskName.endsWith('-driver');

/**
 * KFP emits system tasks alongside the component tasks: a pipeline wrapper
 * named `<pipelineName>-<random suffix>`, the `root` DAG task, and generic
 * `executor` tasks. They fail whenever the run does and produce no S3 executor
 * logs, so they must never be attributed as the failed step.
 *
 * The wrapper is only recognizable when the pipeline name is known (products
 * pass their S3 rootDir, which is named after the pipeline).
 */
export function isKfpSystemTaskName(taskName: string, pipelineName?: string): boolean {
  if (taskName === 'root' || taskName === 'executor') {
    return true;
  }
  return pipelineName != null && taskName.startsWith(`${pipelineName}-`);
}

/**
 * Resolve the executor task for a component from run details.
 * Task names may include a KFP branch numeric suffix (e.g. `-2`); that suffix
 * disambiguates conditional branches and is unrelated to retries or recency.
 * At most one matching executor task is expected per component.
 */
export function findComponentTaskInRunDetails(
  taskDetails: PipelineRunTaskDetail[],
  componentId: string,
): PipelineRunTaskDetail | undefined {
  return findComponentTasksInRunDetails(taskDetails, componentId)[0];
}

/**
 * All non-driver executor tasks matching the component (base name or a `-N`
 * branch suffix). Usually exactly one; fan-out components may yield several.
 */
export function findComponentTasksInRunDetails(
  taskDetails: PipelineRunTaskDetail[],
  componentId: string,
): PipelineRunTaskDetail[] {
  return taskDetails.filter((taskDetail) =>
    taskIdentityNames(taskDetail).some(
      (name) => !isKfpDriverTaskName(name) && matchesComponentTaskName(name, componentId),
    ),
  );
}

/**
 * Task key for `useTaskExecutorError` naming the run's first failed executor
 * task — the step where the pipeline stopped. The key is the spec task name
 * (`name`), then `display_name`, then `task_id`. A shared display label would
 * match a different task when the executor log is resolved.
 *
 * `componentIds` is the product's stage-map component list in pipeline order.
 * When provided, the first component whose KFP task failed is used: KFP also
 * emits system tasks (a pipeline wrapper named after the pipeline, `root`, and
 * generic `executor` tasks) that fail whenever the run does and appear before
 * the component tasks in the listing, so raw task order cannot identify the
 * failed step. When none of the components failed, there is no step log to
 * attribute the failure to.
 *
 * Without a component list (the run failed before the stage map was
 * published), falls back to the first failed task that is neither a driver
 * nor a system task. `pipelineName` (the product's S3 rootDir, named after
 * the pipeline) is needed to recognize the pipeline-wrapper system task.
 */
export function findFirstFailedTaskKey(
  taskDetails: PipelineRunTaskDetail[],
  componentIds: string[] = [],
  pipelineName?: string,
): string | undefined {
  for (const componentId of componentIds) {
    const failed = findComponentTasksInRunDetails(taskDetails, componentId).find(
      (taskDetail) => taskDetail.state === 'FAILED',
    );
    if (failed) {
      return taskLabel(failed);
    }
  }
  if (componentIds.length > 0) {
    return undefined;
  }
  const failed = taskDetails.find(
    (taskDetail) =>
      taskDetail.state === 'FAILED' &&
      !isKfpDriverTaskName(taskLabel(taskDetail)) &&
      !isKfpSystemTaskName(taskLabel(taskDetail), pipelineName),
  );
  return failed ? taskLabel(failed) : undefined;
}

/**
 * Find the task's S3 directory in a run-directory listing by exact leaf-name
 * match. Callers must pass only names the selected task itself owns (its
 * display name, task id): S3 lists branch dirs lexicographically (`x-10/`
 * before `x-2/`, and both before the base `x/`), and when the selected task
 * crashed before uploading artifacts its directory is simply absent — in
 * that case a component-name candidate would otherwise adopt a successful
 * branch sibling's directory and attribute the wrong step's log to the
 * failure. Returns the prefix as listed (with trailing slash), or `undefined`
 * when none match.
 */
export function findTaskDirPrefix(
  commonPrefixes: { prefix: string }[],
  candidateNames: string[],
): string | undefined {
  const dirNameOf = (prefix: string): string => {
    const segments = prefix.split('/').filter(Boolean);
    return segments[segments.length - 1] ?? '';
  };
  return commonPrefixes.find(({ prefix }) => candidateNames.includes(dirNameOf(prefix)))?.prefix;
}
