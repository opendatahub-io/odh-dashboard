/* eslint-disable camelcase */
import { act } from '@testing-library/react';
import { standardUseFetchStateObject, testHook } from '@odh-dashboard/jest-config/hooks';
import { NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { useGetArtifactsList } from '#~/concepts/pipelines/apiHooks/useGetArtifactsList';

jest.mock('#~/concepts/pipelines/context', () => ({ usePipelinesAPI: jest.fn() }));

describe('useGetArtifactsList', () => {
  const listArtifactResources = jest.fn();
  const usePipelinesAPIMock = jest.mocked(usePipelinesAPI);

  beforeEach(() => {
    jest.clearAllMocks();
    usePipelinesAPIMock.mockReturnValue({
      namespace: 'project-a',
      api: { listArtifactResources },
    } as unknown as ReturnType<typeof usePipelinesAPI>);
  });

  it('should list namespace artifacts with KFP pagination, sort, and filter parameters', async () => {
    const response = {
      artifacts: [{ artifact_id: 'uuid-1', name: 'dataset', type: PipelineArtifactTypeKF.DATASET }],
      next_page_token: 'next-page',
    };
    listArtifactResources.mockResolvedValue(response);

    const result = testHook(useGetArtifactsList)('current-page', 20, '{"predicates":[]}');
    expect(result).hookToHaveUpdateCount(1);
    await result.waitForNextUpdate();

    expect(listArtifactResources).toHaveBeenCalledWith(expect.anything(), {
      namespace: 'project-a',
      pageSize: 20,
      pageToken: 'current-page',
      sortBy: 'created_at desc',
      filter: '{"predicates":[]}',
    });
    expect(result.result.current).toStrictEqual(
      standardUseFetchStateObject({ data: response, loaded: true }),
    );
    expect(result).hookToHaveUpdateCount(2);
  });

  it('should surface API errors', async () => {
    const error = new Error('Access denied');
    listArtifactResources.mockRejectedValue(error);
    const result = testHook(useGetArtifactsList)();
    await result.waitForNextUpdate();
    expect(result.result.current).toStrictEqual(
      standardUseFetchStateObject({ data: undefined, error }),
    );
    expect(result).hookToHaveUpdateCount(2);
  });

  it('should expose a recoverable error when the pipeline route is not ready', async () => {
    const response = { artifacts: [] };
    listArtifactResources
      .mockRejectedValueOnce(new NotReadyError('Pipeline server route unavailable'))
      .mockResolvedValueOnce(response);
    const result = testHook(useGetArtifactsList)();
    await result.waitForNextUpdate();
    expect(result.result.current).toStrictEqual(
      standardUseFetchStateObject({
        data: undefined,
        error: new Error('Pipeline server is not ready. Retry loading artifacts in a moment.'),
      }),
    );
    await act(async () => {
      await result.result.current.refresh();
    });
    expect(result.result.current).toStrictEqual(
      standardUseFetchStateObject({ data: response, loaded: true }),
    );
    expect(listArtifactResources).toHaveBeenCalledTimes(2);
  });
});
