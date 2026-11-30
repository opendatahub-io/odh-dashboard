/* eslint-disable camelcase */
import { Execution, Value } from '#~/third_party/mlmd';
import {
  executionsForIterationScope,
  executionsForSelectedNode,
  resolveIterationExecutionId,
} from '#~/concepts/pipelines/topology/iterationExecutions';

const execution = (
  id: number,
  props: Record<string, { string?: string; int?: number }>,
): Execution => {
  const item = new Execution();
  item.setId(id);
  Object.entries(props).forEach(([key, value]) => {
    const property = new Value();
    if (value.string != null) {
      property.setStringValue(value.string);
    }
    if (value.int != null) {
      property.setIntValue(value.int);
    }
    item.getCustomPropertiesMap().set(key, property);
  });
  return item;
};

describe('executionsForIterationScope', () => {
  const loop = execution(10, { task_name: { string: 'for-loop' }, iteration_count: { int: 2 } });
  const iteration0 = execution(11, { parent_dag_id: { int: 10 }, iteration_index: { int: 0 } });
  const iteration1 = execution(12, { parent_dag_id: { int: 10 }, iteration_index: { int: 1 } });
  const child0 = execution(21, { task_name: { string: 'train' }, parent_dag_id: { int: 11 } });
  const child1 = execution(22, { task_name: { string: 'train' }, parent_dag_id: { int: 12 } });
  const executions = [loop, iteration0, iteration1, child0, child1];

  it('should return every execution when the node is not in an iteration', () => {
    expect(executionsForIterationScope(executions, undefined)).toEqual(executions);
  });

  it('should return only the children of the selected iteration', () => {
    expect(
      executionsForIterationScope(
        executions,
        { iterationTaskName: 'for-loop', iterationIndex: 1 },
        executions,
      ).map((item) => item.getId()),
    ).toEqual([22]);
  });

  it('should return the children of a stored iteration id', () => {
    expect(
      executionsForIterationScope(executions, {
        iterationTaskName: 'for-loop',
        iterationIndex: 0,
        iterationExecutionId: 12,
      }).map((item) => item.getId()),
    ).toEqual([22]);
  });

  it('should return no executions when the iteration cannot be resolved', () => {
    expect(
      executionsForIterationScope(
        executions,
        { iterationTaskName: 'missing-loop', iterationIndex: 0 },
        executions,
      ),
    ).toEqual([]);
  });

  it('should resolve an inner loop from its parent iteration, not the first same-named loop', () => {
    const outerLoop = execution(1, {
      task_name: { string: 'outer' },
      iteration_count: { int: 2 },
    });
    const outerIter0 = execution(10, { parent_dag_id: { int: 1 }, iteration_index: { int: 0 } });
    const outerIter1 = execution(11, { parent_dag_id: { int: 1 }, iteration_index: { int: 1 } });
    const innerLoop0 = execution(20, {
      task_name: { string: 'inner' },
      iteration_count: { int: 1 },
      parent_dag_id: { int: 10 },
    });
    const innerLoop1 = execution(21, {
      task_name: { string: 'inner' },
      iteration_count: { int: 1 },
      parent_dag_id: { int: 11 },
    });
    const innerIter0 = execution(30, { parent_dag_id: { int: 20 }, iteration_index: { int: 0 } });
    const innerIter1 = execution(31, { parent_dag_id: { int: 21 }, iteration_index: { int: 0 } });
    const train0 = execution(40, { task_name: { string: 'train' }, parent_dag_id: { int: 30 } });
    const train1 = execution(41, { task_name: { string: 'train' }, parent_dag_id: { int: 31 } });
    const all = [
      outerLoop,
      outerIter0,
      outerIter1,
      innerLoop0,
      innerLoop1,
      innerIter0,
      innerIter1,
      train0,
      train1,
    ];
    const outerIterationChildren = all.filter(
      (item) => item.getCustomPropertiesMap().get('parent_dag_id')?.getIntValue() === 11,
    );

    expect(
      resolveIterationExecutionId(outerIterationChildren, all, {
        iterationTaskName: 'inner',
        iterationIndex: 0,
      }),
    ).toBe(31);
    expect(
      executionsForIterationScope(
        outerIterationChildren,
        { iterationTaskName: 'inner', iterationIndex: 0 },
        all,
      ).map((item) => item.getId()),
    ).toEqual([41]);
  });
});

describe('executionsForSelectedNode', () => {
  const iteration0 = execution(10, { parent_dag_id: { int: 1 }, iteration_index: { int: 0 } });
  const iteration1 = execution(11, { parent_dag_id: { int: 1 }, iteration_index: { int: 1 } });
  const dag0 = execution(20, { task_name: { string: 'process' }, parent_dag_id: { int: 10 } });
  const dag1 = execution(21, { task_name: { string: 'process' }, parent_dag_id: { int: 11 } });
  const train0 = execution(30, { task_name: { string: 'train' }, parent_dag_id: { int: 20 } });
  const train1 = execution(31, { task_name: { string: 'train' }, parent_dag_id: { int: 21 } });
  const direct0 = execution(40, { task_name: { string: 'simple' }, parent_dag_id: { int: 10 } });
  const direct1 = execution(41, { task_name: { string: 'simple' }, parent_dag_id: { int: 11 } });
  const executions = [iteration0, iteration1, dag0, dag1, train0, train1, direct0, direct1];

  const iterationGroup = {
    id: 'loop-iteration-0',
    group: true,
    children: ['loop-iteration-0~process', 'loop-iteration-0~simple'],
    data: {
      pipelineTask: {
        name: 'loop #1',
        iterationTaskName: 'loop',
        iterationIndex: 0,
        iterationExecutionId: 10,
      },
    },
  };
  const dagGroup = {
    id: 'loop-iteration-0~process',
    group: true,
    children: ['loop-iteration-0~process~train'],
    data: { pipelineTask: { name: 'process' } },
  };
  const train = { id: 'loop-iteration-0~process~train' };
  const simple = { id: 'loop-iteration-0~simple' };
  const nodes = [iterationGroup, dagGroup, train, simple];

  it('should return the nested DAG children for the selected iteration only', () => {
    expect(executionsForSelectedNode(executions, train, nodes).map((item) => item.getId())).toEqual(
      [30],
    );
  });

  it('should return the iteration children for a task directly on the iteration', () => {
    expect(
      executionsForSelectedNode(executions, simple, nodes).map((item) => item.getId()),
    ).toEqual([20, 40]);
  });

  it('should return every execution for a node outside an iteration', () => {
    expect(executionsForSelectedNode(executions, { id: 'step-a' }, nodes)).toEqual(executions);
  });

  it('should return no executions when the iteration has no MLMD id', () => {
    const unresolvedIteration = {
      ...iterationGroup,
      data: {
        pipelineTask: {
          name: 'loop #1',
          iterationTaskName: 'loop',
          iterationIndex: 0,
        },
      },
    };
    expect(
      executionsForSelectedNode(executions, train, [unresolvedIteration, dagGroup, train]),
    ).toEqual([]);
  });

  it('should follow the ancestor chain when two branches contain a DAG of the same name', () => {
    const branchA = execution(50, {
      task_name: { string: 'branch-a' },
      parent_dag_id: { int: 10 },
    });
    const branchB = execution(51, {
      task_name: { string: 'branch-b' },
      parent_dag_id: { int: 10 },
    });
    const dagA = execution(60, { task_name: { string: 'process' }, parent_dag_id: { int: 50 } });
    const dagB = execution(61, { task_name: { string: 'process' }, parent_dag_id: { int: 51 } });
    const trainA = execution(70, { task_name: { string: 'train' }, parent_dag_id: { int: 60 } });
    const trainB = execution(71, { task_name: { string: 'train' }, parent_dag_id: { int: 61 } });
    const branched = [iteration0, branchA, branchB, dagA, dagB, trainA, trainB];

    const iteration = {
      ...iterationGroup,
      children: ['loop-iteration-0~branch-a', 'loop-iteration-0~branch-b'],
    };
    const groupA = {
      id: 'loop-iteration-0~branch-a',
      group: true,
      children: ['loop-iteration-0~branch-a~process'],
      data: { pipelineTask: { name: 'branch-a' } },
    };
    const processA = {
      id: 'loop-iteration-0~branch-a~process',
      group: true,
      children: ['loop-iteration-0~branch-a~process~train'],
      data: { pipelineTask: { name: 'process' } },
    };
    const selectedA = { id: 'loop-iteration-0~branch-a~process~train' };
    const groupB = {
      id: 'loop-iteration-0~branch-b',
      group: true,
      children: ['loop-iteration-0~branch-b~process'],
      data: { pipelineTask: { name: 'branch-b' } },
    };
    const processB = {
      id: 'loop-iteration-0~branch-b~process',
      group: true,
      children: ['loop-iteration-0~branch-b~process~train'],
      data: { pipelineTask: { name: 'process' } },
    };
    const selectedB = { id: 'loop-iteration-0~branch-b~process~train' };
    const graph = [iteration, groupA, processA, selectedA, groupB, processB, selectedB];

    expect(
      executionsForSelectedNode(branched, selectedA, graph).map((item) => item.getId()),
    ).toEqual([70]);
    expect(
      executionsForSelectedNode(branched, selectedB, graph).map((item) => item.getId()),
    ).toEqual([71]);
  });

  it('should return only the selected sibling DAG when the task is not in an iteration', () => {
    const root = execution(1, { task_name: { string: 'root' } });
    const dagA = execution(2, { task_name: { string: 'dag-a' }, parent_dag_id: { int: 1 } });
    const dagB = execution(3, { task_name: { string: 'dag-b' }, parent_dag_id: { int: 1 } });
    const makeA = execution(4, { task_name: { string: 'make-items' }, parent_dag_id: { int: 2 } });
    const makeB = execution(5, { task_name: { string: 'make-items' }, parent_dag_id: { int: 3 } });
    const loopA = execution(6, { task_name: { string: 'for-loop-1' }, parent_dag_id: { int: 2 } });
    const loopB = execution(7, { task_name: { string: 'for-loop-1' }, parent_dag_id: { int: 3 } });
    const all = [root, dagA, dagB, makeA, makeB, loopA, loopB];

    const groupA = {
      id: 'dag-a',
      group: true,
      children: ['dag-a~make-items', 'dag-a~for-loop-1'],
      data: { pipelineTask: { name: 'dag-a' } },
    };
    const groupB = {
      id: 'dag-b',
      group: true,
      children: ['dag-b~make-items', 'dag-b~for-loop-1'],
      data: { pipelineTask: { name: 'dag-b' } },
    };
    const makeItemsA = { id: 'dag-a~make-items' };
    const makeItemsB = { id: 'dag-b~make-items' };
    const loopANode = { id: 'dag-a~for-loop-1' };
    const graph = [groupA, groupB, makeItemsA, makeItemsB, loopANode];

    expect(executionsForSelectedNode(all, makeItemsA, graph).map((item) => item.getId())).toEqual([
      4, 6,
    ]);
    expect(executionsForSelectedNode(all, makeItemsB, graph).map((item) => item.getId())).toEqual([
      5, 7,
    ]);
    expect(executionsForSelectedNode(all, loopANode, graph).map((item) => item.getId())).toEqual([
      4, 6,
    ]);
  });

  it('should follow nested regular DAGs from the pipeline root', () => {
    const root = execution(1, { task_name: { string: 'root' } });
    const outerA = execution(10, { task_name: { string: 'outer-a' }, parent_dag_id: { int: 1 } });
    const outerB = execution(11, { task_name: { string: 'outer-b' }, parent_dag_id: { int: 1 } });
    const innerA = execution(20, { task_name: { string: 'inner' }, parent_dag_id: { int: 10 } });
    const innerB = execution(21, { task_name: { string: 'inner' }, parent_dag_id: { int: 11 } });
    const trainA = execution(30, { task_name: { string: 'train' }, parent_dag_id: { int: 20 } });
    const trainB = execution(31, { task_name: { string: 'train' }, parent_dag_id: { int: 21 } });
    const all = [root, outerA, outerB, innerA, innerB, trainA, trainB];

    const groupA = {
      id: 'outer-a',
      group: true,
      children: ['outer-a~inner'],
      data: { pipelineTask: { name: 'outer-a' } },
    };
    const innerGroupA = {
      id: 'outer-a~inner',
      group: true,
      children: ['outer-a~inner~train'],
      data: { pipelineTask: { name: 'inner' } },
    };
    const selectedA = { id: 'outer-a~inner~train' };
    const groupB = {
      id: 'outer-b',
      group: true,
      children: ['outer-b~inner'],
      data: { pipelineTask: { name: 'outer-b' } },
    };
    const innerGroupB = {
      id: 'outer-b~inner',
      group: true,
      children: ['outer-b~inner~train'],
      data: { pipelineTask: { name: 'inner' } },
    };
    const selectedB = { id: 'outer-b~inner~train' };
    const graph = [groupA, innerGroupA, selectedA, groupB, innerGroupB, selectedB];

    expect(executionsForSelectedNode(all, selectedA, graph).map((item) => item.getId())).toEqual([
      30,
    ]);
    expect(executionsForSelectedNode(all, selectedB, graph).map((item) => item.getId())).toEqual([
      31,
    ]);
  });

  it('should return no executions when a sibling DAG name is ambiguous', () => {
    const root = execution(1, { task_name: { string: 'root' } });
    const dagA = execution(2, { task_name: { string: 'dag-a' }, parent_dag_id: { int: 1 } });
    const dagAAgain = execution(3, { task_name: { string: 'dag-a' }, parent_dag_id: { int: 1 } });
    const makeA = execution(4, { task_name: { string: 'make-items' }, parent_dag_id: { int: 2 } });
    const all = [root, dagA, dagAAgain, makeA];
    const groupA = {
      id: 'dag-a',
      group: true,
      children: ['dag-a~make-items'],
      data: { pipelineTask: { name: 'dag-a' } },
    };

    expect(
      executionsForSelectedNode(all, { id: 'dag-a~make-items' }, [
        groupA,
        { id: 'dag-a~make-items' },
      ]),
    ).toEqual([]);
  });
});
