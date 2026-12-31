/* eslint-disable camelcase */
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import useGetTaskById from '#~/concepts/pipelines/apiHooks/useGetTaskById';
import { PipelineTaskKF, TaskStateKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

const task = (taskId: string): PipelineTaskKF => ({
  task_id: taskId,
  run_id: 'run-1',
  name: 'train',
  state: TaskStateKF.SUCCEEDED,
});

describe('useGetTaskById', () => {
  const mockGetTask = jest.fn();
  const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.resetAllMocks();
    const api = { getTask: mockGetTask } satisfies Pick<PipelineAPIs, 'getTask'>;
    mockUsePipelinesAPI.mockReturnValue({
      api,
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should not fetch a task when the run or task id is missing', () => {
    const renderResult = testHook(useGetTaskById)(undefined, 'task-1');
    expect(renderResult).hookToStrictEqual(standardUseFetchStateObject({ data: null }));
    expect(mockGetTask).not.toHaveBeenCalled();
  });

  it('should load one task by run id and task id', async () => {
    mockGetTask.mockResolvedValue(task('task-1'));

    const renderResult = testHook(useGetTaskById)('run-1', 'task-1');
    await renderResult.waitForNextUpdate();

    expect(mockGetTask).toHaveBeenCalledWith(expect.anything(), 'run-1', 'task-1');
    expect(renderResult.result.current.data?.task_id).toBe('task-1');
    expect(renderResult.result.current.error).toBeUndefined();
  });

  it('should surface an error when the task request fails', async () => {
    mockGetTask.mockRejectedValue(new Error('task missing'));

    const renderResult = testHook(useGetTaskById)('run-1', 'task-1');
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current.error?.message).toBe('task missing');
    expect(renderResult.result.current.data).toBeNull();
  });
});
