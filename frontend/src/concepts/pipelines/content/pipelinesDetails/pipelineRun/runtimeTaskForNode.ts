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

  const parentId = parentNodeId(node.id);
  const parentNode = parentId ? nodes.find((item) => item.id === parentId) : undefined;
  const parentTask = parentNode ? runtimeTaskForNode(parentNode, nodes, tasks) : undefined;
  // Scope by parent_task_id and child_tasks so same-named tasks in other branches stay apart.
  const candidates = tasksInScope(tasks, parentTask?.task_id);

  return findTaskForSpec(pipelineTask.name, specKeyForNode(node.id), candidates);
};
