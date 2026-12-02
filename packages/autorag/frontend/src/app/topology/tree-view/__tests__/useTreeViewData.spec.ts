/* eslint-disable camelcase -- test data matches AutoragPattern API field names */
import { renderHook } from '@testing-library/react';
import { useTreeViewData } from '~/app/topology/tree-view/useTreeViewData';
import type { AutoragPattern } from '~/app/types/autoragPattern';
import type { PipelineNodeModelExpanded } from '~/app/types/topology';

const createPattern = (name: string): AutoragPattern => ({
  name,
  iteration: 0,
  max_combinations: 1,
  duration_seconds: 0,
  settings: {
    chunking: { method: 'recursive', chunk_size: 256, chunk_overlap: 128 },
    embedding: {
      model_id: 'mock-embed',
      embedding_params: {
        embedding_dimension: 768,
      },
    },
    retrieval: { method: 'window', number_of_chunks: 5 },
    generation: {
      model_id: 'mock-gen',
    },
  },
  evaluation: { metrics: [] },
});

const createStageMapNodes = (patternKey: string): PipelineNodeModelExpanded[] =>
  [
    {
      id: 'rag_optimization__pattern__branch-0',
      data: { patternKey },
      // Legacy winner fields are intentionally present to prove they cannot
      // override the explicit rank-one key.
      best_pattern: patternKey,
      metadata: { best_pattern: patternKey },
    },
  ] as unknown as PipelineNodeModelExpanded[];

describe('useTreeViewData', () => {
  it('should select the rank-one pattern key when provided', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() => useTreeViewData(patterns, [], 'pattern_b'));

    expect(result.current.selectedPattern).toBe('pattern_b');
    expect(result.current.winnerPatternLabel).toBe('Pattern B');
    expect(result.current.stageMapNodes).toEqual([]);
  });

  it('should leave selectedPattern undefined when rank-one metadata is unavailable', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() => useTreeViewData(patterns, undefined, undefined));

    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should handle unavailable patterns without throwing', () => {
    const { result } = renderHook(() => useTreeViewData(undefined));

    expect(result.current.selectedPattern).toBeUndefined();
    expect(result.current.stageMapNodes).toBeUndefined();
  });

  it('should leave selectedPattern undefined when patterns are unavailable', () => {
    const { result } = renderHook(() => useTreeViewData(undefined, [], 'fallback-pattern'));

    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should not use topology node pattern metadata to resolve the winner', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() =>
      useTreeViewData(patterns, createStageMapNodes('pattern_b'), undefined),
    );

    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should ignore normalized topology node winner identifiers', () => {
    const patterns = {
      pattern_one: createPattern('Pattern One'),
    };

    const { result } = renderHook(() =>
      useTreeViewData(patterns, createStageMapNodes('PatternOne'), undefined),
    );

    expect(result.current.selectedPattern).toBeUndefined();
    expect(result.current.winnerPatternLabel).toBeUndefined();
  });

  it('should not select an invalid topology node pattern key', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() =>
      useTreeViewData(patterns, createStageMapNodes('missing_best_pattern'), undefined),
    );

    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should not fall back to stage-map metadata when rank-one metadata is stale', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() => useTreeViewData(patterns, [], 'stale_best_pattern'));

    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should preserve provided backend ranks independently of topology nodes', () => {
    const patterns = {
      pattern_a: createPattern('Pattern A'),
      pattern_b: createPattern('Pattern B'),
    };

    const { result } = renderHook(() =>
      useTreeViewData(patterns, createStageMapNodes('pattern_a'), undefined, undefined, {
        pattern_a: 2,
        pattern_b: 1,
      }),
    );

    expect(result.current.patternRanks).toEqual({ pattern_a: 2, pattern_b: 1 });
    expect(result.current.selectedPattern).toBeUndefined();
  });

  it('should preserve the patterns-record key when display names collide', () => {
    const patterns = {
      pattern_a: createPattern('Shared Name'),
      pattern_b: createPattern('Shared Name'),
    };

    const { result } = renderHook(() => useTreeViewData(patterns, [], 'pattern_b'));

    expect(result.current.selectedPattern).toBe('pattern_b');
  });

  it('should not select an invalid pattern record', () => {
    const patterns = {
      pattern_b: null as unknown as AutoragPattern,
    };

    const { result } = renderHook(() => useTreeViewData(patterns, [], 'pattern_b'));

    expect(result.current.selectedPattern).toBeUndefined();
    expect(result.current.winnerPatternLabel).toBeUndefined();
  });

  it('should leave winnerPatternLabel undefined when the selected pattern name is not a string', () => {
    const patterns = {
      pattern_b: {
        ...createPattern('Pattern B'),
        name: 42 as unknown as string,
      },
    };

    const { result } = renderHook(() => useTreeViewData(patterns, [], 'pattern_b'));

    expect(result.current.selectedPattern).toBe('pattern_b');
    expect(result.current.winnerPatternLabel).toBeUndefined();
  });
});
