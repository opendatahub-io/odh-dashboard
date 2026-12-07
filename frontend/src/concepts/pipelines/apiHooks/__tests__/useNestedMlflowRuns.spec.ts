/* eslint-disable camelcase */
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { useNestedMlflowRuns } from '#~/concepts/pipelines/apiHooks/useNestedMlflowRuns';
import { buildMockRunKF } from '#~/__mocks__';
import { PipelineTaskKF, PluginStateKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

const mlflowRun = buildMockRunKF({
  run_id: 'run-1',
  plugins_output: {
    mlflow: {
      entries: { root_run_id: { value: 'root-id' } },
      state: PluginStateKF.PLUGIN_SUCCEEDED,
    },
  },
});

const task = (name: string, mlflowRunId?: string): PipelineTaskKF => ({
  task_id: name,
  run_id: 'run-1',
  name,
  status_metadata: mlflowRunId
    ? { custom_properties: { 'plugins.mlflow.run_id': mlflowRunId } }
    : undefined,
});

describe('useNestedMlflowRuns', () => {
  const mockListTasks = jest.fn();
  const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.resetAllMocks();
    const api = { listTasks: mockListTasks } satisfies Pick<PipelineAPIs, 'listTasks'>;
    mockUsePipelinesAPI.mockReturnValue({
      api,
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should not list tasks when nested runs are not requested', () => {
    const renderResult = testHook(useNestedMlflowRuns)([mlflowRun], false);
    expect(renderResult).hookToStrictEqual(standardUseFetchStateObject({ data: {} }));
    expect(mockListTasks).not.toHaveBeenCalled();
  });

  it('should read child MLflow ids from ListTasks and drop the root id', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [task('root-step', 'root-id'), task('train-step', 'nested-1')],
    });

    const renderResult = testHook(useNestedMlflowRuns)([mlflowRun], true);
    await renderResult.waitForNextUpdate();

    expect(mockListTasks).toHaveBeenCalledWith(expect.anything(), 'run-1', {
      pageSize: 100,
      pageToken: undefined,
    });
    expect(renderResult.result.current.data).toEqual({
      'run-1': [{ taskName: 'train-step', mlflowRunId: 'nested-1' }],
    });
  });

  it('should drop the root id when it arrives on the same run', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [task('root-step', 'root-id'), task('train-step', 'nested-1')],
    });
    const pending = buildMockRunKF({ run_id: 'run-1' });

    const renderResult = testHook(useNestedMlflowRuns)([pending], true);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current.data['run-1']?.map((nested) => nested.mlflowRunId)).toEqual([
      'root-id',
      'nested-1',
    ]);

    renderResult.rerender([mlflowRun], true);

    expect(mockListTasks).toHaveBeenCalledTimes(1);
    expect(renderResult.result.current.data).toEqual({
      'run-1': [{ taskName: 'train-step', mlflowRunId: 'nested-1' }],
    });
  });
});
