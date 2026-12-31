/* eslint-disable camelcase */
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import useArtifactsForPipelineRun, {
  ArtifactTaskListError,
  ArtifactTaskPageLimitError,
  listArtifactTasksForRuns,
  listArtifactsForRun,
} from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { buildMockRunKF } from '#~/__mocks__';
import {
  ArtifactTaskKF,
  IOTypeKF,
  PipelineArtifactTypeKF,
  RuntimeStateKF,
} from '#~/concepts/pipelines/kfTypes';
import { PipelineAPIs } from '#~/concepts/pipelines/types';
import { MAX_PIPELINE_RUN_LIST_PAGES } from '#~/concepts/pipelines/apiHooks/listPage';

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

  it('should wait for the page walk to finish before polling again', async () => {
    jest.useFakeTimers();
    let resolvePage: (value: { artifact_tasks: ArtifactTaskKF[] }) => void = () => undefined;
    mockListArtifactTasks.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePage = resolve;
        }),
    );

    const renderResult = testHook(useArtifactsForPipelineRun)(
      buildMockRunKF({
        run_id: 'run-1',
        state: RuntimeStateKF.RUNNING,
        finished_at: undefined,
      }),
    );

    expect(mockListArtifactTasks).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(30000);
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(1);

    resolvePage({ artifact_tasks: [artifactTask('link-1')] });
    await renderResult.waitForNextUpdate();

    jest.advanceTimersByTime(30000);
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('should fetch once more when a running run finishes', async () => {
    mockListArtifactTasks.mockResolvedValue({ artifact_tasks: [artifactTask('link-1')] });
    const renderResult = testHook(useArtifactsForPipelineRun)(
      buildMockRunKF({
        run_id: 'run-1',
        state: RuntimeStateKF.RUNNING,
        finished_at: undefined,
      }),
    );
    await renderResult.waitForNextUpdate();
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(1);

    renderResult.rerender(buildMockRunKF({ run_id: 'run-1', state: RuntimeStateKF.SUCCEEDED }));
    await renderResult.waitForNextUpdate();
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);
  });

  it('should not let a scheduled poll abort a manual refresh', async () => {
    jest.useFakeTimers();
    mockListArtifactTasks
      .mockResolvedValueOnce({ artifact_tasks: [artifactTask('link-1')] })
      .mockImplementation(
        () =>
          new Promise(() => {
            /* leave the manual refresh in flight */
          }),
      );

    const renderResult = testHook(useArtifactsForPipelineRun)(
      buildMockRunKF({
        run_id: 'run-1',
        state: RuntimeStateKF.RUNNING,
        finished_at: undefined,
      }),
    );
    await renderResult.waitForNextUpdate();
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(1);

    renderResult.result.current.refresh();
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(30000);
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });

  it('should page each run on its own budget', async () => {
    const pagesPerRun = 60;
    mockListArtifactTasks.mockImplementation(
      (_opts: unknown, params: { runIds: string[]; pageToken?: string }) => {
        const runId = params.runIds[0];
        const page = Number(params.pageToken ?? '0');
        const lastPage = page + 1 >= pagesPerRun;
        return Promise.resolve({
          artifact_tasks: [{ ...artifactTask(`${runId}-${page}`), run_id: runId }],
          next_page_token: lastPage ? undefined : String(page + 1),
        });
      },
    );

    const links = await listArtifactTasksForRuns(
      { listArtifactTasks: mockListArtifactTasks } as unknown as PipelineAPIs,
      {},
      ['run-a', 'run-b'],
    );

    expect(links).toHaveLength(pagesPerRun * 2);
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(pagesPerRun * 2);
    expect(mockListArtifactTasks).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ runIds: ['run-a', 'run-b'] }),
    );
    expect(links[0]?.id).toBe('run-a-0');
    expect(links[pagesPerRun]?.id).toBe('run-b-0');
  });

  it('should keep pages already loaded when one run reaches the page limit', async () => {
    mockListArtifactTasks.mockImplementation((_opts: unknown, params: { pageToken?: string }) => {
      const page = Number(params.pageToken ?? '0');
      return Promise.resolve({
        artifact_tasks: [artifactTask(`page-${page}`)],
        next_page_token: String(page + 1),
      });
    });

    const api = { listArtifactTasks: mockListArtifactTasks } as unknown as PipelineAPIs;
    let caught: unknown;
    try {
      await listArtifactTasksForRuns(api, {}, ['run-1']);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ArtifactTaskPageLimitError);
    if (caught instanceof ArtifactTaskPageLimitError) {
      expect(caught.runId).toBe('run-1');
      expect(caught.tasks).toHaveLength(MAX_PIPELINE_RUN_LIST_PAGES);
      expect(caught.tasks[0]?.id).toBe('page-0');
    }
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(MAX_PIPELINE_RUN_LIST_PAGES);
  });

  it('should keep pages already loaded when a later page request fails', async () => {
    const abortError = new Error('The operation was aborted.');
    abortError.name = 'AbortError';
    mockListArtifactTasks
      .mockResolvedValueOnce({
        artifact_tasks: [artifactTask('link-1')],
        next_page_token: 'page-2',
      })
      .mockRejectedValueOnce(new Error('page two failed'));

    const api = { listArtifactTasks: mockListArtifactTasks } as unknown as PipelineAPIs;
    let caught: unknown;
    try {
      await listArtifactTasksForRuns(api, {}, ['run-1']);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ArtifactTaskListError);
    if (caught instanceof ArtifactTaskListError) {
      expect(caught.runId).toBe('run-1');
      expect(caught.tasks.map((task) => task.id)).toEqual(['link-1']);
    }
    expect(mockListArtifactTasks).toHaveBeenCalledTimes(2);

    mockListArtifactTasks.mockReset();
    mockListArtifactTasks.mockRejectedValueOnce(abortError);
    await expect(listArtifactTasksForRuns(api, {}, ['run-1'])).rejects.toBe(abortError);
  });

  it('should report no loaded pages when the first page fails', async () => {
    mockListArtifactTasks.mockRejectedValue(new Error('first page failed'));
    const api = { listArtifactTasks: mockListArtifactTasks } as unknown as PipelineAPIs;
    let caught: unknown;
    try {
      await listArtifactTasksForRuns(api, {}, ['run-1']);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ArtifactTaskListError);
    if (caught instanceof ArtifactTaskListError) {
      expect(caught.tasks).toEqual([]);
      expect(caught.message).toBe('first page failed');
    }
  });
});

describe('listArtifactsForRun', () => {
  it('should load each linked artifact once through GetArtifact', async () => {
    const listArtifactTasks = jest.fn().mockResolvedValue({
      artifact_tasks: [artifactTask('link-1'), artifactTask('link-1'), artifactTask('link-2')],
    });
    const getArtifactResource = jest.fn(async (_opts: unknown, artifactId: string) => ({
      artifact_id: artifactId,
      name: artifactId,
      type: PipelineArtifactTypeKF.MODEL,
    }));
    const api = {
      listArtifactTasks,
      getArtifactResource,
    } satisfies Pick<PipelineAPIs, 'listArtifactTasks' | 'getArtifactResource'>;

    const artifacts = await listArtifactsForRun(api, {}, 'run-1');

    expect(listArtifactTasks).toHaveBeenCalledWith(
      {},
      { runIds: ['run-1'], pageSize: 100, pageToken: undefined },
    );
    expect(getArtifactResource).toHaveBeenCalledTimes(2);
    expect(getArtifactResource).toHaveBeenCalledWith({}, 'artifact-link-1');
    expect(getArtifactResource).toHaveBeenCalledWith({}, 'artifact-link-2');
    expect(artifacts.map((artifact) => artifact.artifact_id)).toEqual([
      'artifact-link-1',
      'artifact-link-2',
    ]);
  });
});
