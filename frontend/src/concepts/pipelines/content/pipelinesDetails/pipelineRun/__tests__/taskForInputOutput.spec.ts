/* eslint-disable camelcase -- PipelineTaskKF fields */
import { PipelineTaskKF, TaskStateKF } from '#~/concepts/pipelines/kfTypes';
import { taskForInputOutput } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/PipelineRunDrawerRightTabs';

const task = (taskId: string, state: TaskStateKF): PipelineTaskKF => ({
  task_id: taskId,
  run_id: 'run-1',
  name: 'train',
  state,
});

describe('taskForInputOutput', () => {
  it('uses a finished list record when the detail request failed', () => {
    const runningDetail = task('detail', TaskStateKF.RUNNING);
    const finishedList = task('list', TaskStateKF.SUCCEEDED);

    expect(taskForInputOutput(runningDetail, finishedList, new Error('detail failed'))).toBe(
      finishedList,
    );
  });

  it('keeps the last detail when the list record is still running', () => {
    const finishedDetail = task('detail', TaskStateKF.SUCCEEDED);
    const runningList = task('list', TaskStateKF.RUNNING);

    expect(taskForInputOutput(finishedDetail, runningList, new Error('detail failed'))).toBe(
      finishedDetail,
    );
  });
});
