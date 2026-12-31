import { PipelineTaskKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineTask } from '#~/concepts/pipelines/topology';
import { findTaskForSpec, tasksInScope } from '#~/concepts/pipelines/topology/parseUtils';
import { PipelineNodeModelExpanded } from '#~/concepts/topology/types';

const specKeyForNode = (nodeId: string): string =>
  nodeId.includes('~') ? nodeId.slice(nodeId.lastIndexOf('~') + 1) : nodeId;

const parentNodeId = (nodeId: string): string | undefined =>
  nodeId.includes('~') ? nodeId.slice(0, nodeId.lastIndexOf('~')) : undefined;

/**
 * The PipelineTask record for a selected graph node.
 * Iteration groups store their task id on iterationParentTaskId.
 * A child is matched inside that parent's task, so two loops that reuse a name stay apart.
 */
export const runtimeTaskForNode = (
  node: PipelineNodeModelExpanded,
  nodes: PipelineNodeModelExpanded[],
  tasks: PipelineTaskKF[],
): PipelineTaskKF | undefined => {
  const pipelineTask: PipelineTask | undefined = node.data?.pipelineTask;
  if (!pipelineTask || pipelineTask.type === 'artifact') {
    return undefined;
  }

  if (pipelineTask.iterationParentTaskId) {
    return tasks.find((task) => task.task_id === pipelineTask.iterationParentTaskId);
  }

  const specKey = specKeyForNode(node.id);
  const parentId = parentNodeId(node.id);
  const parentNode = parentId ? nodes.find((item) => item.id === parentId) : undefined;
  if (!parentNode) {
    return findTaskForSpec(pipelineTask.name, specKey, tasksInScope(tasks));
  }

  const parentTask = runtimeTaskForNode(parentNode, nodes, tasks);
  // An unresolved parent must not search the root list. A same-named root task would win.
  if (!parentTask) {
    return undefined;
  }

  const child = findTaskForSpec(
    pipelineTask.name,
    specKey,
    tasksInScope(tasks, parentTask.task_id),
  );
  if (child) {
    return child;
  }
  // A graph scope can repeat the task already selected, such as an iteration body
  // that has no runtime record of its own. A real child with the same name wins above.
  if (parentTask.name === specKey || parentTask.name === pipelineTask.name) {
    return parentTask;
  }
  return undefined;
};
