/* eslint-disable camelcase -- KFP v2beta1 field names */
import { standardUseFetchState, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { IOTypeKF, PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { ArtifactTaskPageLimitError } from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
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
    expect(renderResult).hookToStrictEqual(
      standardUseFetchState({ runs: [], failedRunIds: [], partialRunIds: [] }),
    );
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
    expect(renderResult.result.current[0].runs.map((item) => item.run.run_id)).toEqual([
      'run-a',
      'run-b',
    ]);
    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual([]);
    expect(renderResult.result.current[0].runs[0]?.artifacts[0]?.artifact.metadata?.accuracy).toBe(
      0.91,
    );
    expect(renderResult.result.current[0].runs[1]?.artifacts[0]?.artifact.metadata?.accuracy).toBe(
      0.72,
    );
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
    expect(renderResult.result.current[0].runs[0]?.artifacts[0]?.artifact).toEqual(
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
      renderResult.result.current[0].runs[0]?.artifacts.map(
        (artifact) => artifact.artifact.artifact_id,
      ),
    ).toEqual(['accuracy-id', 'md-uuid']);
    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-a']);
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

  it('should load a linked artifact when another run reuses the producer task name', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) => {
      if (runId === 'run-b') {
        return Promise.resolve({
          tasks: [
            {
              name: 'train',
              task_id: 'train-b',
              run_id: 'run-b',
              outputs: {
                artifacts: [
                  {
                    type: IOTypeKF.OUTPUT,
                    artifact_key: 'metrics',
                    artifacts: [
                      {
                        artifact_id: 'b-metric',
                        name: 'accuracy',
                        type: PipelineArtifactTypeKF.METRIC,
                        number_value: 0.2,
                        metadata: { accuracy: 0.2 },
                      },
                    ],
                  },
                ],
              },
            },
          ],
        });
      }
      return Promise.resolve({
        tasks: [
          {
            name: 'condition',
            task_id: 'cond-a',
            run_id: 'run-a',
            outputs: {
              artifacts: [
                {
                  type: IOTypeKF.ONE_OF_OUTPUT,
                  artifact_key: 'metrics',
                  producer: { task_name: 'train' },
                  artifacts: [],
                },
              ],
            },
          },
        ],
      });
    });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [
        {
          artifact_id: 'a-metric',
          run_id: 'run-a',
          task_id: 'cond-a',
          type: IOTypeKF.ONE_OF_OUTPUT,
          key: 'metrics',
        },
      ],
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'a-metric',
      name: 'accuracy',
      type: PipelineArtifactTypeKF.METRIC,
      number_value: 0.4,
      metadata: { accuracy: 0.4 },
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'a-metric');
    expect(
      renderResult.result.current[0].runs.map((item) => [
        item.run.run_id,
        item.artifacts.map((artifact) => artifact.artifact.artifact_id),
      ]),
    ).toEqual([
      ['run-a', ['a-metric']],
      ['run-b', ['b-metric']],
    ]);
  });

  it('should load a linked artifact when an output group omits its artifacts field', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [
        {
          name: 'record-metrics',
          task_id: 'task-1',
          run_id: 'run-a',
          outputs: {
            artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'metrics' }],
          },
        },
      ],
    });
    mockListArtifactTasks.mockResolvedValue({
      artifact_tasks: [
        {
          artifact_id: 'accuracy-id',
          run_id: 'run-a',
          task_id: 'task-1',
          type: IOTypeKF.OUTPUT,
          key: 'metrics',
        },
      ],
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'accuracy-id',
      name: 'accuracy',
      type: PipelineArtifactTypeKF.METRIC,
      number_value: 0.91,
      metadata: { accuracy: 0.91 },
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a')]);
    await renderResult.waitForNextUpdate();

    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'accuracy-id');
    expect(renderResult.result.current[0].runs[0]?.artifacts[0]?.artifact.artifact_id).toBe(
      'accuracy-id',
    );
  });

  it('should keep metrics for runs whose tasks loaded when another run fails', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) => {
      if (runId === 'run-b') {
        return Promise.reject(new Error('ListTasks failed'));
      }
      return Promise.resolve({
        tasks: [
          {
            name: 'record-metrics',
            task_id: 'task-a',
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
              ],
            },
          },
        ],
      });
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current[2]).toBeUndefined();
    expect(renderResult.result.current[0].failedRunIds).toEqual(['run-b']);
    expect(renderResult.result.current[0].partialRunIds).toEqual([]);
    expect(renderResult.result.current[0].runs.map((item) => item.run.run_id)).toEqual(['run-a']);
    expect(renderResult.result.current[0].runs[0]?.artifacts[0]?.artifact.metadata?.accuracy).toBe(
      0.91,
    );
  });

  it('should keep embedded metrics when the artifact-task list fails', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [
        {
          name: 'record-metrics',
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
            ],
          },
        },
      ],
    });
    mockListArtifactTasks.mockRejectedValue(new Error('ListArtifactTasks failed'));

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a')]);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current[2]).toBeUndefined();
    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-a']);
    expect(mockGetArtifactResource).not.toHaveBeenCalled();
    expect(renderResult.result.current[0].runs[0]?.artifacts[0]?.artifact.artifact_id).toBe(
      'accuracy-id',
    );
  });

  it('should name only the run whose linked artifact failed', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) =>
      Promise.resolve({
        tasks: [
          {
            name: 'write',
            task_id: `${runId}-task`,
            run_id: runId,
            outputs: {
              artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'html', artifacts: [] }],
            },
          },
        ],
      }),
    );
    mockListArtifactTasks.mockImplementation((_opts: unknown, params: { runIds: string[] }) =>
      Promise.resolve({
        artifact_tasks: [
          {
            artifact_id: 'html-a',
            run_id: 'run-a',
            task_id: 'run-a-task',
            type: IOTypeKF.OUTPUT,
            key: 'html',
          },
          {
            artifact_id: 'html-b',
            run_id: 'run-b',
            task_id: 'run-b-task',
            type: IOTypeKF.OUTPUT,
            key: 'html',
          },
        ].filter((link) => params.runIds.includes(link.run_id)),
      }),
    );
    mockGetArtifactResource.mockImplementation((_opts: unknown, artifactId: string) => {
      if (artifactId === 'html-b') {
        return Promise.reject(new Error('storage unavailable'));
      }
      return Promise.resolve({
        artifact_id: artifactId,
        name: 'page',
        type: PipelineArtifactTypeKF.HTML,
        uri: 's3://bucket/page',
      });
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(mockListArtifactTasks).toHaveBeenCalledWith(expect.anything(), {
      runIds: ['run-a'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(mockListArtifactTasks).toHaveBeenCalledWith(expect.anything(), {
      runIds: ['run-b'],
      pageSize: 100,
      pageToken: undefined,
    });
    expect(renderResult.result.current[2]).toBeUndefined();
    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-b']);
    expect(
      renderResult.result.current[0].runs.map((item) => [
        item.run.run_id,
        item.artifacts.map((artifact) => artifact.artifact.artifact_id),
      ]),
    ).toEqual([
      ['run-a', ['html-a']],
      ['run-b', []],
    ]);
  });

  it('should keep another run when one artifact-task list fails', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) =>
      Promise.resolve({
        tasks: [
          {
            name: 'write',
            task_id: `${runId}-task`,
            run_id: runId,
            outputs: {
              artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'html', artifacts: [] }],
            },
          },
        ],
      }),
    );
    mockListArtifactTasks.mockImplementation((_opts: unknown, params: { runIds: string[] }) => {
      if (params.runIds[0] === 'run-b') {
        return Promise.reject(new Error('ListArtifactTasks failed'));
      }
      return Promise.resolve({
        artifact_tasks: [
          {
            artifact_id: 'html-a',
            run_id: 'run-a',
            task_id: 'run-a-task',
            type: IOTypeKF.OUTPUT,
            key: 'html',
          },
        ],
      });
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'html-a',
      name: 'page',
      type: PipelineArtifactTypeKF.HTML,
      uri: 's3://bucket/page',
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-b']);
    expect(
      renderResult.result.current[0].runs.map((item) => [
        item.run.run_id,
        item.artifacts.map((artifact) => artifact.artifact.artifact_id),
      ]),
    ).toEqual([
      ['run-a', ['html-a']],
      ['run-b', []],
    ]);
  });

  it('should keep pages already loaded when one run exceeds the page limit', async () => {
    mockListTasks.mockImplementation((_opts: unknown, runId: string) =>
      Promise.resolve({
        tasks: [
          {
            name: 'write',
            task_id: `${runId}-task`,
            run_id: runId,
            outputs: {
              artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'html', artifacts: [] }],
            },
          },
        ],
      }),
    );
    mockListArtifactTasks.mockImplementation((_opts: unknown, params: { runIds: string[] }) => {
      if (params.runIds[0] === 'run-b') {
        return Promise.reject(
          new ArtifactTaskPageLimitError('run-b', [
            {
              artifact_id: 'html-b',
              run_id: 'run-b',
              task_id: 'run-b-task',
              type: IOTypeKF.OUTPUT,
              key: 'html',
            },
          ]),
        );
      }
      return Promise.resolve({
        artifact_tasks: [
          {
            artifact_id: 'html-a',
            run_id: 'run-a',
            task_id: 'run-a-task',
            type: IOTypeKF.OUTPUT,
            key: 'html',
          },
        ],
      });
    });
    mockGetArtifactResource.mockImplementation((_opts: unknown, artifactId: string) =>
      Promise.resolve({
        artifact_id: artifactId,
        name: 'page',
        type: PipelineArtifactTypeKF.HTML,
        uri: 's3://bucket/page',
      }),
    );

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a'), run('run-b')]);
    await renderResult.waitForNextUpdate();

    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-b']);
    expect(
      renderResult.result.current[0].runs.map((item) => [
        item.run.run_id,
        item.artifacts.map((artifact) => artifact.artifact.artifact_id),
      ]),
    ).toEqual([
      ['run-a', ['html-a']],
      ['run-b', ['html-b']],
    ]);
  });

  it('should hydrate links loaded before a later artifact-task page fails', async () => {
    mockListTasks.mockResolvedValue({
      tasks: [
        {
          name: 'write',
          task_id: 'task-1',
          run_id: 'run-a',
          outputs: {
            artifacts: [{ type: IOTypeKF.OUTPUT, artifact_key: 'html', artifacts: [] }],
          },
        },
      ],
    });
    mockListArtifactTasks.mockImplementation((_opts: unknown, params: { pageToken?: string }) => {
      if (!params.pageToken) {
        return Promise.resolve({
          artifact_tasks: [
            {
              artifact_id: 'html-a',
              run_id: 'run-a',
              task_id: 'task-1',
              type: IOTypeKF.OUTPUT,
              key: 'html',
            },
          ],
          next_page_token: 'page-2',
        });
      }
      return Promise.reject(new Error('page two failed'));
    });
    mockGetArtifactResource.mockResolvedValue({
      artifact_id: 'html-a',
      name: 'page',
      type: PipelineArtifactTypeKF.HTML,
      uri: 's3://bucket/page',
    });

    const renderResult = testHook(useCompareRunArtifacts)([run('run-a')]);
    await renderResult.waitForNextUpdate();

    expect(mockGetArtifactResource).toHaveBeenCalledWith(expect.anything(), 'html-a');
    expect(renderResult.result.current[0].failedRunIds).toEqual([]);
    expect(renderResult.result.current[0].partialRunIds).toEqual(['run-a']);
    expect(
      renderResult.result.current[0].runs[0]?.artifacts.map(
        (artifact) => artifact.artifact.artifact_id,
      ),
    ).toEqual(['html-a']);
  });
});
