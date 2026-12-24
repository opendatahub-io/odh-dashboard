/* eslint-disable camelcase */
import { PipelineTaskKF, TaskStateKF, TaskTypeKF } from '#~/concepts/pipelines/kfTypes';
import { runtimeTaskForNode } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/runtimeTaskForNode';
import { PipelineNodeModelExpanded } from '#~/concepts/topology/types';

const task = (taskId: string, name: string, parentTaskId?: string): PipelineTaskKF => ({
  task_id: taskId,
  run_id: 'run-1',
  name,
  state: TaskStateKF.SUCCEEDED,
  type: TaskTypeKF.RUNTIME,
  parent_task_id: parentTaskId,
});

const node = (
  id: string,
  pipelineTask: PipelineNodeModelExpanded['data'],
): PipelineNodeModelExpanded =>
  ({
    id,
    data: pipelineTask,
  } as PipelineNodeModelExpanded);

describe('runtimeTaskForNode', () => {
  const tasks = [
    task('loop-a', 'for-loop-1'),
    task('iter-a', 'for-loop-1', 'loop-a'),
    task('train-a', 'train', 'iter-a'),
    task('loop-b', 'for-loop-1'),
    task('iter-b', 'for-loop-1', 'loop-b'),
    task('train-b', 'train', 'iter-b'),
    task('prep', 'prepare'),
  ];

  it('should match a top-level node by its spec name', () => {
    const selected = node('prepare', { pipelineTask: { type: 'task', name: 'prepare' } });

    expect(runtimeTaskForNode(selected, [selected], tasks)?.task_id).toBe('prep');
  });

  it('should use the iteration task id stored on an iteration group', () => {
    const selected = node('for-loop-1-iteration-0', {
      pipelineTask: {
        type: 'groupTask',
        name: 'for-loop-1 #1',
        iterationParentTaskId: 'iter-b',
        iterationIndex: 0,
        iterationTaskName: 'for-loop-1',
      },
    });

    expect(runtimeTaskForNode(selected, [selected], tasks)?.task_id).toBe('iter-b');
  });

  it('should match a child inside the iteration that contains it', () => {
    const iteration = node('dag-b~for-loop-1-iteration-0', {
      pipelineTask: {
        type: 'groupTask',
        name: 'for-loop-1 #1',
        iterationParentTaskId: 'iter-b',
        iterationIndex: 0,
        iterationTaskName: 'for-loop-1',
      },
    });
    const selected = node('dag-b~for-loop-1-iteration-0~train', {
      pipelineTask: { type: 'task', name: 'train' },
    });

    expect(runtimeTaskForNode(selected, [iteration, selected], tasks)?.task_id).toBe('train-b');
  });

  it('should match a child listed only on child_tasks', () => {
    const parent = {
      ...task('dag', 'dag-a'),
      child_tasks: [{ task_id: 'train-child', name: 'train' }],
    };
    const child: PipelineTaskKF = {
      task_id: 'train-child',
      run_id: 'run-1',
      name: 'train',
      state: TaskStateKF.SUCCEEDED,
      type: TaskTypeKF.RUNTIME,
    };
    const parentNode = node('exit~dag-a', {
      pipelineTask: { type: 'groupTask', name: 'dag-a' },
    });
    const selected = node('exit~dag-a~train', {
      pipelineTask: { type: 'task', name: 'train' },
    });

    expect(runtimeTaskForNode(selected, [parentNode, selected], [parent, child])?.task_id).toBe(
      'train-child',
    );
  });

  it('should not use a root task when the parent node has no runtime task', () => {
    const parentNode = node('branch', {
      pipelineTask: { type: 'groupTask', name: 'missing-branch' },
    });
    const selected = node('branch~train', {
      pipelineTask: { type: 'task', name: 'train' },
    });

    expect(
      runtimeTaskForNode(selected, [parentNode, selected], [task('root-train', 'train')]),
    ).toBeUndefined();
  });

  it('should prefer a same-named child over the parent task', () => {
    const parent = task('dag', 'train');
    const child = task('child-train', 'train', 'dag');
    const parentNode = node('train', {
      pipelineTask: { type: 'groupTask', name: 'train' },
    });
    const selected = node('train~train', {
      pipelineTask: { type: 'task', name: 'train' },
    });

    expect(runtimeTaskForNode(selected, [parentNode, selected], [parent, child])?.task_id).toBe(
      'child-train',
    );
  });

  it('should treat an iteration-body scope as the iteration task it repeats', () => {
    const iterationTask = task('body-0', 'iteration-body', 'loop');
    const child = task('write-0', 'write-dataset', 'body-0');
    const iteration = node('exit~for-loop-1-iteration-0', {
      pipelineTask: {
        type: 'groupTask',
        name: 'for-loop-1 #1',
        iterationParentTaskId: 'body-0',
      },
    });
    const body = node('exit~for-loop-1-iteration-0~iteration-body', {
      pipelineTask: { type: 'groupTask', name: 'iteration-body' },
    });
    const selected = node('exit~for-loop-1-iteration-0~iteration-body~write-dataset', {
      pipelineTask: { type: 'task', name: 'write-dataset' },
    });
    const nodes = [iteration, body, selected];
    const tasksForIteration = [iterationTask, child];

    expect(runtimeTaskForNode(body, nodes, tasksForIteration)?.task_id).toBe('body-0');
    expect(runtimeTaskForNode(selected, nodes, tasksForIteration)?.task_id).toBe('write-0');
  });

  it('should not match a nested task from the root scope', () => {
    const selected = node('train', { pipelineTask: { type: 'task', name: 'train' } });

    expect(runtimeTaskForNode(selected, [selected], tasks)).toBeUndefined();
  });

  it('should ignore artifact nodes', () => {
    const selected = node('ARTIFACT.train.dataset', {
      pipelineTask: { type: 'artifact', name: 'dataset' },
    });

    expect(runtimeTaskForNode(selected, [selected], tasks)).toBeUndefined();
  });
});
