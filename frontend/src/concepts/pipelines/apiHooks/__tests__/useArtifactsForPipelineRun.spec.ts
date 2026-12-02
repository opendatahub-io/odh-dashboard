/* eslint-disable camelcase */
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import useArtifactsForPipelineRun from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { buildMockRunKF } from '#~/__mocks__';
import { ArtifactTaskKF, IOTypeKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

const artifactTask = (id: string): ArtifactTaskKF => ({
  id,
  artifact_id: `artifact-${id}`,
  run_id: 'run-1',
  task_id: 'task-1',
  type: IOTypeKF.OUTPUT,
  key: 'dataset',
});

describe('useArtifactsForPipelineRun', () => {
  const mockListArtifactTasks = jest.fn();
  const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.resetAllMocks();
    const api = {
      listArtifactTasks: mockListArtifactTasks,
    } satisfies Pick<PipelineAPIs, 'listArtifactTasks'>;
    mockUsePipelinesAPI.mockReturnValue({
      api,
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should not list artifact tasks when the run is missing', () => {
    const renderResult = testHook(useArtifactsForPipelineRun)(null);
    expect(renderResult).hookToStrictEqual(standardUseFetchStateObject({ data: [] }));
    expect(mockListArtifactTasks).not.toHaveBeenCalled();
  });

  it('should request the run with a repeated run_ids value and follow the page token', async () => {
    mockListArtifactTasks
      .mockResolvedValueOnce({
        artifact_tasks: [artifactTask('link-1')],
        next_page_token: 'page-2',
      })
      .mockResolvedValueOnce({
        artifact_tasks: [artifactTask('link-2')],
      });

    const renderResult = testHook(useArtifactsForPipelineRun)(buildMockRunKF({ run_id: 'run-1' }));
    await renderResult.waitForNextUpdate();

    expect(mockListArtifactTasks).toHaveBeenNthCalledWith(1, expect.anything(), {
      runIds: ['run-1'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(mockListArtifactTasks).toHaveBeenNthCalledWith(2, expect.anything(), {
      runIds: ['run-1'],
      pageSize: 100,
      pageToken: 'page-2',
    });
    expect(renderResult.result.current.data.map((item) => item.id)).toEqual(['link-1', 'link-2']);
  });

  it('should surface an error when the next page token repeats', async () => {
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [artifactTask('link-1')],
      next_page_token: 'again',
    });

    const renderResult = testHook(useArtifactsForPipelineRun)(buildMockRunKF({ run_id: 'run-1' }));
    await renderResult.waitForNextUpdate();

    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);
    expect(renderResult.result.current.error?.message).toContain('page token repeated');
    expect(renderResult.result.current.data).toEqual([]);
  });
});
