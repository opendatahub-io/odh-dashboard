/* eslint-disable camelcase */
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { useFetchRunArtifact } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/useFetchRunArtifact';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { IOTypeKF, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

describe('useFetchRunArtifact', () => {
  const mockListArtifactTasks = jest.fn();
  const mockGetArtifactResource = jest.fn();
  const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.resetAllMocks();
    const api = {
      listArtifactTasks: mockListArtifactTasks,
      getArtifactResource: mockGetArtifactResource,
    } satisfies Pick<PipelineAPIs, 'listArtifactTasks' | 'getArtifactResource'>;
    mockUsePipelinesAPI.mockReturnValue({
      api,
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should not list artifacts when the run id is missing', () => {
    const renderResult = testHook(useFetchRunArtifact)(undefined);
    expect(renderResult).hookToStrictEqual(standardUseFetchStateObject({ data: [] }));
    expect(mockListArtifactTasks).not.toHaveBeenCalled();
    expect(mockGetArtifactResource).not.toHaveBeenCalled();
  });

  it('should load the run artifacts from artifact tasks and GetArtifact', async () => {
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [
        {
          artifact_id: 'model-1',
          run_id: 'run-1',
          task_id: 'record-model',
          type: IOTypeKF.OUTPUT,
        },
      ],
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'model-1',
      name: 'model',
      type: PipelineArtifactTypeKF.MODEL,
      metadata: { registeredModelName: 'model-1' },
    });

    const renderResult = testHook(useFetchRunArtifact)('run-1');
    await renderResult.waitForNextUpdate();

    expect(mockListArtifactTasks).toHaveBeenCalledWith(expect.anything(), {
      runIds: ['run-1'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'model-1');
    expect(renderResult.result.current.data).toEqual([
      {
        artifact_id: 'model-1',
        name: 'model',
        type: PipelineArtifactTypeKF.MODEL,
        metadata: { registeredModelName: 'model-1' },
      },
    ]);
  });
});
