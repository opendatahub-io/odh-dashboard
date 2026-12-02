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
  useS3FileFetchers: jest.fn(() => ({ fetchS3Json: jest.fn() })),
  useS3CacheActions: jest.fn(),
}));

jest.mock('~/app/hooks/useAutoragOutputDir', () => ({
  useAutoragOutputDir: jest.fn(() => ({
    rootDir: 'root',
    patternGenerationDir: 'rag-templates-optimization',
  })),
}));

import { useS3CacheActions } from '@odh-dashboard/autox-core/ui/hooks';
import { selectSettledAutoragResults, useAutoragResults } from '~/app/hooks/useAutoragResults';

describe('useAutoragResults lifecycle', () => {
  it('delegates refetch to the namespace-scoped S3 cache invalidation', async () => {
    const invalidateS3Results = jest.fn().mockResolvedValue(undefined);
    jest.mocked(useS3CacheActions).mockReturnValue({
      invalidateS3JsonCache: jest.fn(),
      invalidateS3Results,
    });

    const { result } = renderHook(() =>
      useAutoragResults('run-123', 'namespace', {
        run_id: 'run-123',
        state: 'SUCCEEDED',
      } as never),
    );

    await act(async () => {
      await result.current.refetch();
    });

    expect(invalidateS3Results).toHaveBeenCalledWith('namespace');
  });

  it('keeps the committed result and authority during a pending refresh', () => {
    const cached = {
      key: 'namespace:run-123',
      patterns: { patternA: {} as never },
      resultsIncomplete: false,
    };

    expect(selectSettledAutoragResults({}, false, true, cached.key, cached)).toEqual({
      patterns: cached.patterns,
      resultsIncomplete: false,
      hasSettledCache: true,
    });
  });

  it('publishes a settled partial result instead of retaining stale records', () => {
    const cached = {
      key: 'namespace:run-123',
      patterns: { oldPattern: {} as never },
      resultsIncomplete: false,
    };
    const currentPatterns = { newPattern: {} as never };

    expect(selectSettledAutoragResults(currentPatterns, true, true, cached.key, cached)).toEqual({
      patterns: currentPatterns,
      resultsIncomplete: true,
      hasSettledCache: true,
    });
  });

  it('clears the cache when discovery settles with no patterns', () => {
    const cached = {
      key: 'namespace:run-123',
      patterns: { oldPattern: {} as never },
      resultsIncomplete: false,
    };

    expect(selectSettledAutoragResults({}, true, true, cached.key, cached)).toEqual({
      patterns: {},
      resultsIncomplete: true,
      hasSettledCache: true,
    });
  });

  it('does not reuse a settled result from another run', () => {
    const cached = {
      key: 'namespace:old-run',
      patterns: { oldPattern: {} as never },
      resultsIncomplete: false,
    };

    expect(selectSettledAutoragResults({}, false, true, 'namespace:new-run', cached)).toEqual({
      patterns: {},
      resultsIncomplete: true,
      hasSettledCache: false,
    });
  });
});
