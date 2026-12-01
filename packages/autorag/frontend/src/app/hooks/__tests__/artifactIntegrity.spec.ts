import {
  getDuplicateArtifactNames,
  hasDuplicateArtifactNames,
  isAutoragResultsIncomplete,
  isSkippedArtifactPrefix,
} from '~/app/hooks/useAutoragResults';
import { isSafeS3PathSegment } from '~/app/utilities/utils';

describe('AutoRAG artifact integrity helpers', () => {
  it('detects duplicate artifact identities', () => {
    expect(hasDuplicateArtifactNames(['Pattern1', 'Pattern2'])).toBe(false);
    expect(hasDuplicateArtifactNames(['Pattern1', 'Pattern1'])).toBe(true);
    expect(getDuplicateArtifactNames(['Pattern1', 'Pattern2', 'Pattern1'])).toEqual(
      new Set(['Pattern1']),
    );
  });

  it('rejects malformed, traversing, and dangerous pattern prefixes', () => {
    expect(isSkippedArtifactPrefix({ prefix: 'run/rag_patterns/Pattern1/' })).toBe(false);
    expect(
      isSkippedArtifactPrefix({ prefix: 'run/rag_patterns/Pattern1/' }, 'run/rag_patterns'),
    ).toBe(false);
    expect(
      isSkippedArtifactPrefix({ prefix: 'other-run/rag_patterns/Pattern1/' }, 'run/rag_patterns'),
    ).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/rag_patterns/../Pattern1/' })).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/other/Pattern1/' })).toBe(true);
    expect(isSkippedArtifactPrefix({ prefix: 'run/rag_patterns/__proto__/' })).toBe(true);
  });

  it('accepts safe run IDs without requiring UUID formatting', () => {
    expect(isSafeS3PathSegment('run-123')).toBe(true);
    expect(isSafeS3PathSegment('../other-run')).toBe(false);
    expect(isSafeS3PathSegment('run/other')).toBe(false);
  });

  it('marks every incomplete-result condition as non-authoritative', () => {
    const complete = {
      isInitialLoading: false,
      hasStructureError: false,
      hasTemplatesOptimizationError: false,
      hasRagPatternsError: false,
      hasFailedPatterns: false,
      hasSkippedPatternDirectories: false,
      hasDuplicatePatternNames: false,
    };
    expect(isAutoragResultsIncomplete(complete)).toBe(false);
    expect(isAutoragResultsIncomplete({ ...complete, hasSkippedPatternDirectories: true })).toBe(
      true,
    );
    expect(isAutoragResultsIncomplete({ ...complete, hasDuplicatePatternNames: true })).toBe(true);
  });
});
