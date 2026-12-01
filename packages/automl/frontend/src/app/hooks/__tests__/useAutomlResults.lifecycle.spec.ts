import { act, renderHook } from '@testing-library/react';

/* eslint-disable camelcase -- test data matches pipeline API field names */

jest.mock('@tanstack/react-query', () => ({
  ...jest.requireActual('@tanstack/react-query'),
  useQueries: jest.fn(({ combine }: { combine: (results: never[]) => unknown }) => combine([])),
}));

jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  useS3ListFilesQuery: jest.fn(() => ({
    data: undefined,
    isLoading: false,
    isFetching: false,
    isError: false,
  })),
  useS3ListFilesQueries: jest.fn(() => []),
  useS3FileFetchers: jest.fn(() => ({ fetchS3Json: jest.fn() })),
  useS3CacheActions: jest.fn(),
}));

jest.mock('~/app/hooks/useAutomlOutputDir', () => ({
  useAutomlOutputDir: jest.fn(() => ({
    rootDir: 'root',
    modelGenerationDir: 'autogluon-models-training',
  })),
}));

import { useS3CacheActions } from '@odh-dashboard/autox-core/ui/hooks';
import { useAutomlResults } from '~/app/hooks/useAutomlResults';

describe('useAutomlResults lifecycle', () => {
  it('delegates refetch to the namespace-scoped S3 cache invalidation', async () => {
    const invalidateS3Results = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useS3CacheActions).mockReturnValue({
      invalidateS3JsonCache: jest.fn(),
      invalidateS3Results,
    });

    const { result } = renderHook(() =>
      useAutomlResults('run-123', 'namespace', {
        run_id: 'run-123',
        state: 'SUCCEEDED',
      } as never),
    );

    await act(async () => {
      await result.current.refetch();
    });

    expect(invalidateS3Results).toHaveBeenCalledWith('namespace');
  });
});
