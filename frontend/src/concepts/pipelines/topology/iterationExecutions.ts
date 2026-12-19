import { Execution } from '#~/third_party/mlmd';

/** Spec name, 0-based index, and the MLMD execution that is this iteration. */
export type IterationScope = {
  iterationTaskName: string;
  iterationIndex: number;
  /** MLMD id of this iteration execution. Set while the graph is built. */
  iterationExecutionId?: number;
};

type IterationTaskFields = {
  name?: string;
  iterationIndex?: number;
  iterationTaskName?: string;
  iterationExecutionId?: number;
};

type IterationNode = {
  id: string;
  group?: boolean;
  children?: string[];
  data?: {
    pipelineTask?: IterationTaskFields;
  };
};

const scopeFromTask = (task?: IterationTaskFields): IterationScope | undefined => {
  if (!task || task.iterationIndex == null || !task.iterationTaskName) {
    return undefined;
  }
  return {
    iterationTaskName: task.iterationTaskName,
    iterationIndex: task.iterationIndex,
    iterationExecutionId: task.iterationExecutionId,
  };
};

const childrenOf = (executions: Execution[], parentId: number): Execution[] =>
  executions.filter(
    (execution) =>
      execution.getCustomPropertiesMap().get('parent_dag_id')?.getIntValue() === parentId,
  );

const parentIdOf = (execution: Execution): number | undefined =>
  execution.getCustomPropertiesMap().get('parent_dag_id')?.getIntValue();

const taskNameOf = (execution: Execution): string | undefined =>
  execution.getCustomPropertiesMap().get('task_name')?.getStringValue();

/**
 * Direct children of the pipeline root.
 * A nested loop stays out of this list, so a root task cannot bind to it by name.
 */
export const executionsInContainingDag = (executions: Execution[]): Execution[] => {
  const ids = new Set(executions.map((execution) => execution.getId()));
  const parentless = executions.filter((execution) => parentIdOf(execution) == null);
  if (parentless.length > 0) {
    const parentlessIds = new Set(parentless.map((execution) => execution.getId()));
    const children = executions.filter((execution) => {
      const parentId = parentIdOf(execution);
      return parentId != null && parentlessIds.has(parentId);
    });
    return children.length > 0 ? children : parentless;
  }

  const topLevel = executions.filter((execution) => {
    const parentId = parentIdOf(execution);
    return parentId == null || !ids.has(parentId);
  });
  return topLevel.length > 0 ? topLevel : executions;
};

/** Direct children of the named DAG execution found in the current scope. */
export const executionsUnderNamedDag = (
  scopeExecutions: Execution[],
  allExecutions: Execution[],
  dagName: string,
): Execution[] => {
  const dagExecution = scopeExecutions.find((execution) => taskNameOf(execution) === dagName);
  if (!dagExecution) {
    return [];
  }
  return childrenOf(allExecutions, dagExecution.getId());
};

/**
 * MLMD id of one loop iteration.
 *
 * The loop execution is taken from the current graph scope, so an inner loop
 * inside one outer iteration is not the same-named loop in another iteration.
 * The iteration execution itself is read from the full list: it is a grandchild
 * and is not in the current scope.
 */
export const resolveIterationExecutionId = (
  scopeExecutions: Execution[],
  allExecutions: Execution[],
  scope: Pick<IterationScope, 'iterationTaskName' | 'iterationIndex'>,
): number | undefined => {
  const loopExecution = scopeExecutions.find((execution) => {
    const props = execution.getCustomPropertiesMap();
    return (
      props.get('task_name')?.getStringValue() === scope.iterationTaskName &&
      props.has('iteration_count')
    );
  });
  if (!loopExecution) {
    return undefined;
  }

  return allExecutions
    .find((execution) => {
      const props = execution.getCustomPropertiesMap();
      return (
        props.get('parent_dag_id')?.getIntValue() === loopExecution.getId() &&
        props.get('iteration_index')?.getIntValue() === scope.iterationIndex
      );
    })
    ?.getId();
};

/** Executions whose parent is this iteration. An unknown iteration returns none. */
export const executionsUnderIteration = (
  executions: Execution[],
  iterationExecutionId: number | undefined,
): Execution[] =>
  iterationExecutionId == null ? [] : childrenOf(executions, iterationExecutionId);

/**
 * Executions that belong to one ParallelFor iteration.
 * A stored iteration id is authoritative. Otherwise the loop is resolved in
 * `executions` and its descendants are taken from `allExecutions`.
 */
export const executionsForIterationScope = (
  executions: Execution[],
  scope: IterationScope | undefined,
  allExecutions?: Execution[],
): Execution[] => {
  if (!scope) {
    return executions;
  }

  const index = allExecutions ?? executions;
  if (scope.iterationExecutionId != null) {
    return childrenOf(index, scope.iterationExecutionId);
  }
  if (!allExecutions) {
    return [];
  }

  return executionsUnderIteration(
    allExecutions,
    resolveIterationExecutionId(executions, allExecutions, scope),
  );
};

const parentGroupOf = (
  nodeId: string,
  nodes: IterationNode[],
  seen: Set<string>,
): IterationNode | undefined =>
  nodes.find((node) => node.group && !seen.has(node.id) && node.children?.includes(nodeId));

/**
 * `ancestorNames` is nearest-first. Walk from the iteration down and resolve each
 * name only among that parent's direct children, then return that DAG's children.
 * Two same-named DAGs on different branches no longer share a depth tie.
 */
const executionsUnderAncestorPath = (
  executions: Execution[],
  iterationExecutionId: number,
  ancestorNamesNearestFirst: string[],
): Execution[] => {
  if (ancestorNamesNearestFirst.length === 0) {
    return childrenOf(executions, iterationExecutionId);
  }

  let parentId = iterationExecutionId;
  for (const name of [...ancestorNamesNearestFirst].reverse()) {
    const matches = childrenOf(executions, parentId).filter(
      (execution) => taskNameOf(execution) === name,
    );
    if (matches.length !== 1) {
      return [];
    }
    parentId = matches[0].getId();
  }
  return childrenOf(executions, parentId);
};

/**
 * Direct children of the DAG named by `ancestorNamesNearestFirst`.
 * Names are resolved from the pipeline root inward. Zero or several matches
 * at a step return none, so a sibling DAG with the same task name cannot leak in.
 */
const executionsUnderDagPath = (
  executions: Execution[],
  ancestorNamesNearestFirst: string[],
): Execution[] => {
  let scope = executionsInContainingDag(executions);
  for (const name of [...ancestorNamesNearestFirst].reverse()) {
    const matches = scope.filter((execution) => taskNameOf(execution) === name);
    if (matches.length !== 1) {
      return [];
    }
    scope = childrenOf(executions, matches[0].getId());
  }
  return scope;
};

/** Root tasks keep the full list. A task inside a regular DAG searches that DAG only. */
const executionsForRegularDag = (
  executions: Execution[],
  ancestorNamesNearestFirst: string[],
): Execution[] =>
  ancestorNamesNearestFirst.length === 0
    ? executions
    : executionsUnderDagPath(executions, ancestorNamesNearestFirst);

/**
 * Executions the task drawer should search.
 * A task on the iteration uses that iteration's direct children.
 * A task inside a regular DAG follows the selected node's ancestor names
 * from the pipeline root, so sibling DAGs do not share an execution.
 * An iteration with no MLMD id returns none, so another iteration cannot leak in.
 * A task with no DAG ancestor keeps the full list.
 */
export const executionsForSelectedNode = (
  executions: Execution[],
  selectedNode: IterationNode | null | undefined,
  nodes: IterationNode[],
): Execution[] => {
  if (!selectedNode) {
    return executions;
  }

  const direct = scopeFromTask(selectedNode.data?.pipelineTask);
  if (direct) {
    return direct.iterationExecutionId != null
      ? childrenOf(executions, direct.iterationExecutionId)
      : [];
  }

  const ancestorNames: string[] = [];
  let currentId = selectedNode.id;
  const seen = new Set<string>([currentId]);

  for (let hop = 0; hop < nodes.length; hop++) {
    const parent = parentGroupOf(currentId, nodes, seen);
    if (!parent) {
      return executionsForRegularDag(executions, ancestorNames);
    }
    seen.add(parent.id);

    const parentScope = scopeFromTask(parent.data?.pipelineTask);
    if (parentScope) {
      return parentScope.iterationExecutionId != null
        ? executionsUnderAncestorPath(executions, parentScope.iterationExecutionId, ancestorNames)
        : [];
    }
    const parentName = parent.data?.pipelineTask?.name;
    if (parentName) {
      ancestorNames.push(parentName);
    }
    currentId = parent.id;
  }

  return executionsForRegularDag(executions, ancestorNames);
};
