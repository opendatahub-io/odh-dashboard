/* eslint-disable camelcase -- KFP v2beta1 field names */
import { standardUseFetchState, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { IOTypeKF, PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import useCompareRunArtifacts, {
  loadCompareRunArtifacts,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/useCompareRunArtifacts';

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: jest.fn(),
}));

const run = (runId: string): PipelineRunKF =>
  ({ run_id: runId, display_name: runId } as PipelineRunKF);

describe('useCompareRunArtifacts', () => {
  const mockListTasks = jest.fn();
  const mockListArtifactTasks = jest.fn();
  const mockGetArtifactResource = jest.fn();
  const mockUsePipelinesAPI = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.resetAllMocks();
    const api = {
      listTasks: mockListTasks,
      listArtifactTasks: mockListArtifactTasks,
      getArtifactResource: mockGetArtifactResource,
    } satisfies Pick<PipelineAPIs, 'listTasks' | 'listArtifactTasks' | 'getArtifactResource'>;
    mockUsePipelinesAPI.mockReturnValue({
      api,
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should not call the APIs when no runs are selected', () => {
    const renderResult = testHook(useCompareRunArtifacts)([]);
    expect(renderResult).hookToStrictEqual(standardUseFetchState([]));
    expect(mockListTasks).not.toHaveBeenCalled();
    expect(mockListArtifactTasks).not.toHaveBeenCalled();
    expect(mockGetArtifactResource).not.toHaveBeenCalled();
  });

  it('should load tasks per run without listing artifact tasks', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) =>
      Promise.resolve({
        tasks: [
          {
            name: 'record-metrics',
            task_id: `${runId}-task`,
            run_id: runId,
            outputs: {
              artifacts: [
                {
                  type: IOTypeKF.OUTPUT,
                  artifact_key: 'metrics',
                  artifacts: [
                    {
                      artifact_id: `${runId}-accuracy`,
                      name: 'accuracy',
                      type: PipelineArtifactTypeKF.METRIC,
                      number_value: runId === 'run-a' ? 0.91 : 0.72,
                      metadata: { accuracy: runId === 'run-a' ? 0.91 : 0.72 },
                    },
                  ],
                },
              ],
            },
          },
        ],
      }),
    );
    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(mockListTasks).toHaveBeenCalledTimes(2);
    expect(mockListArtifactTasks).not.toHaveBeenCalled();
    expect(mockGetArtifactResource).not.toHaveBeenCalled();
    expect(renderResult.result.current[0].map((item) => item.run.run_id)).toEqual([
      'run-a',
      'run-b',
    ]);
    expect(renderResult.result.current[0][0]?.artifacts[0]?.artifact.metadata?.accuracy).toBe(0.91);
    expect(renderResult.result.current[0][1]?.artifacts[0]?.artifact.metadata?.accuracy).toBe(0.72);
  });

  it('should load a linked artifact when ListTasks returns an empty output group', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [
        {
          name: 'write-html',
          task_id: 'task-1',
          run_id: 'run-a',
          outputs: {
            artifacts: [
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'html',
                artifacts: [],
              },
            ],
          },
        },
      ],
    });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [
        {
          artifact_id: 'html-uuid',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'html',
        },
      ],
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'html-uuid',
      name: 'html',
      type: PipelineArtifactTypeKF.HTML,
      uri: 's3://bucket/page',
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a')]);
    await renderResult.waitForNextUpdate();

    expect(mockListArtifactTasks).toHaveBeenCalledWith(expect.anything(), {
      runIds: ['run-a'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'html-uuid');
    expect(renderResult.result.current[0][0]?.artifacts[0]?.artifact).toEqual(
      expect.objectContaining({
        artifact_id: 'html-uuid',
        type: PipelineArtifactTypeKF.HTML,
      }),
    );
  });

  it('should keep embedded metrics and successful links when one linked artifact fails', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [
        {
          name: 'write',
          task_id: 'task-1',
          run_id: 'run-a',
          outputs: {
            artifacts: [
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'metrics',
                artifacts: [
                  {
                    artifact_id: 'accuracy-id',
                    name: 'accuracy',
                    type: PipelineArtifactTypeKF.METRIC,
                    number_value: 0.91,
                    metadata: { accuracy: 0.91 },
                  },
                ],
              },
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'html',
                artifacts: [],
              },
              {
                type: IOTypeKF.OUTPUT,
                artifact_key: 'markdown',
                artifacts: [],
              },
            ],
          },
        },
      ],
    });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [
        {
          artifact_id: 'html-uuid',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'html',
        },
        {
          artifact_id: 'md-uuid',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'markdown',
        },
      ],
    });
    mockGetArtifactResource.mockImplementation((_opts: unknown, artifactId: string) => {
      if (artifactId === 'html-uuid') {
        return Promise.reject(new Error('storage unavailable'));
      }
      return Promise.resolve({
        artifact_id: artifactId,
        name: 'notes',
        type: PipelineArtifactTypeKF.MARKDOWN,
        uri: 's3://bucket/notes',
      });
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a')]);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current[2]).toBeUndefined();
    expect(
      renderResult.result.current[0][0]?.artifacts.map((artifact) => artifact.artifact.artifact_id),
    ).toEqual(['accuracy-id', 'md-uuid']);
  });

  it('should rethrow an aborted linked artifact request', async () => {
    const abortError = new Error('The operation was aborted.');
    abortError.name = 'AbortError';
    const api = {
      listTasks: jest.fn().mockResolvedValue({
        tasks: [
          {
            name: 'write-html',
            task_id: 'task-1',
            run_id: 'run-a',
            outputs: {
              artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'html', artifacts: [] }],
            },
          },
        ],
      }),
      listArtifactTasks: jest.fn().mockResolvedValue({
        artifact_tasks: [
          {
            artifact_id: 'html-uuid',
            run_id: 'run-a',
            task_id: 'task-1',
            type: IOTypeKF.OUTPUT,
            key: 'html',
          },
        ],
      }),
      getArtifactResource: jest.fn().mockRejectedValue(abortError),
    } satisfies Pick<PipelineAPIs, 'listTasks' | 'listArtifactTasks' | 'getArtifactResource'>;

    await expect(
      loadCompareRunArtifacts(api as unknown as PipelineAPIs, { signal: AbortSignal.abort() }, [
        run('run-a'),
      ]),
    ).rejects.toBe(abortError);
  });
});
