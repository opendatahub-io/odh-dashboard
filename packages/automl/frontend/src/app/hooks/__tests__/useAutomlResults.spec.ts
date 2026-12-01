import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook } from '@testing-library/react';
import React from 'react';
import { AutoXApiProvider } from '@odh-dashboard/autox-core/ui/context';
import { useS3CacheActions, useS3FileFetchers } from '@odh-dashboard/autox-core/ui/hooks';
import {
  getDuplicateArtifactNames,
  hasDuplicateArtifactNames,
  isAutomlResultsIncomplete,
  isArtifactPathForModel,
  isExpectedArtifactIdentity,
  isSafeArtifactRelativePath,
  isSkippedArtifactPrefix,
} from '~/app/hooks/useAutomlResults';
import { isSafeS3PathSegment } from '~/app/utilities/utils';

global.fetch = jest.fn();

const createWrapper = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const Wrapper: React.FC<{ children: React.ReactNode }> = ({ children }) =>
    React.createElement(
      QueryClientProvider,
      { client: queryClient },
      React.createElement(AutoXApiProvider, { apiPrefix: '/test', bffApiVersion: 'v1' }, children),
    );
  return Wrapper;
};

describe('AutoML S3 result refresh', () => {
  it('replaces stale model metadata after the shared S3 JSON cache is invalidated', async () => {
    let responseIndex = 0;
    const fetchS3File = jest.mocked(global.fetch).mockImplementation(async () => {
      const blob = {
        text: async () =>
          JSON.stringify({ name: responseIndex++ === 0 ? 'stale-model' : 'fresh-model' }),
      } as Blob;
      return { ok: true, headers: new Headers(), blob: async () => blob } as Response;
    });
    const wrapper = createWrapper();
    const { result: fetchers } = renderHook(() => useS3FileFetchers(), { wrapper });
    const { result: actions } = renderHook(() => useS3CacheActions(), { wrapper });

    await expect(fetchers.current.fetchS3Json('namespace', 'models/model.json')).resolves.toEqual({
      name: 'stale-model',
    });
    await actions.current.invalidateS3Results('namespace');
    await expect(fetchers.current.fetchS3Json('namespace', 'models/model.json')).resolves.toEqual({
      name: 'fresh-model',
    });

    expect(fetchS3File).toHaveBeenCalledTimes(2);
  });
});

describe('AutoML artifact integrity helpers', () => {
  it('accepts safe relative artifact paths and rejects traversal paths', () => {
    expect(isSafeArtifactRelativePath('predictor.pkl')).toBe(true);
    expect(isSafeArtifactRelativePath('notebooks/model.ipynb')).toBe(true);
    expect(isSafeArtifactRelativePath('../other-run/model.json')).toBe(false);
    expect(isSafeArtifactRelativePath('nested/../../model.json')).toBe(false);
    expect(isSafeArtifactRelativePath('/absolute/model.json')).toBe(false);
    expect(isArtifactPathForModel('ModelA/predictor.pkl', 'ModelA')).toBe(true);
    expect(isArtifactPathForModel('ModelB/predictor.pkl', 'ModelA')).toBe(false);
    expect(isArtifactPathForModel('../ModelA/predictor.pkl', 'ModelA')).toBe(false);
  });

  it('requires the model identity to match its discovered directory', () => {
    expect(isExpectedArtifactIdentity('ModelA', 'ModelA')).toBe(true);
    expect(isExpectedArtifactIdentity('ModelA', 'ModelB')).toBe(false);
  });

  it('detects duplicate artifact identities', () => {
    expect(hasDuplicateArtifactNames(['ModelA', 'ModelB'])).toBe(false);
    expect(hasDuplicateArtifactNames(['ModelA', 'ModelA'])).toBe(true);
    expect(getDuplicateArtifactNames(['ModelA', 'ModelB', 'ModelA'])).toEqual(new Set(['ModelA']));
  });

  it('rejects malformed, traversing, and dangerous model prefixes', () => {
    expect(isSkippedArtifactPrefix({ prefix: 'run/models_artifact/ModelA/' })).toBe(false);
    expect(
      isSkippedArtifactPrefix({ prefix: 'run/models_artifact/ModelA/' }, 'run/models_artifact'),
    ).toBe(false);
    expect(
      isSkippedArtifactPrefix(
        { prefix: 'other-run/models_artifact/ModelA/' },
        'run/models_artifact',
      ),
    ).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/models_artifact/../ModelA/' })).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/other/ModelA/' })).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/models_artifact/__proto__/' })).toBe(true);
  });

  it('accepts safe run IDs without requiring UUID formatting', () => {
    expect(isSafeS3PathSegment('run-123')).toBe(true);
    expect(isSafeS3PathSegment('a1b2c3d4-5678-9abc-def0-1234567890ab')).toBe(true);
    expect(isSafeS3PathSegment('../other-run')).toBe(false);
    expect(isSafeS3PathSegment('run/other')).toBe(false);
  });

  it('marks every incomplete-result condition as non-authoritative', () => {
    const complete = {
      isInitialLoading: false,
      hasError: false,
      hasSkippedModelDirectories: false,
      hasEmptyModelArtifactListing: false,
      hasDuplicateModelNames: false,
      hasSkippedExecutionDirectories: false,
      hasMissingTrainingTaskDirectory: false,
      hasEmptyExecutionDirectoryListing: false,
      hasFailedArtifactQuery: false,
      hasFailedModels: false,
    };
    expect(isAutomlResultsIncomplete(complete)).toBe(false);
    expect(
      isAutomlResultsIncomplete({ ...complete, hasEmptyExecutionDirectoryListing: true }),
    ).toBe(true);
    expect(isAutomlResultsIncomplete({ ...complete, hasDuplicateModelNames: true })).toBe(true);
  });
});
