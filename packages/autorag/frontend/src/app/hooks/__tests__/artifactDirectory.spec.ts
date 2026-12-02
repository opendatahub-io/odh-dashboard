import { resolveArtifactDirectory } from '~/app/hooks/useAutoragResults';

const basePath = 'documents-rag-optimization-pipeline/run-1/rag-templates-optimization';

describe('resolveArtifactDirectory', () => {
  it('should reject multiple UUID directories because the listing has no recency metadata', () => {
    const result = resolveArtifactDirectory(
      [
        { prefix: `${basePath}/11111111-1111-1111-1111-111111111111/` },
        { prefix: `${basePath}/22222222-2222-2222-2222-222222222222/` },
      ],
      basePath,
    );

    expect(result.id).toBeUndefined();
    expect(result.error).toContain('Multiple UUID directories');
  });

  it('should reject unexpected prefixes alongside a valid UUID directory', () => {
    const result = resolveArtifactDirectory(
      [
        { prefix: 'other/path/33333333-3333-3333-3333-333333333333/' },
        { prefix: `${basePath}/44444444-4444-4444-4444-444444444444/` },
      ],
      basePath,
    );

    expect(result.id).toBeUndefined();
    expect(result.error).toContain('Malformed artifact directory prefix');
  });

  it('should reject nested UUID prefixes', () => {
    const result = resolveArtifactDirectory(
      [{ prefix: `${basePath}/44444444-4444-4444-4444-444444444444/nested/` }],
      basePath,
    );

    expect(result.id).toBeUndefined();
    expect(result.error).toContain('Unexpected artifact directory prefix');
  });

  it('should reject a missing UUID directory', () => {
    expect(resolveArtifactDirectory([], basePath).id).toBeUndefined();
    expect(resolveArtifactDirectory([], basePath).error).toContain('No UUID directory found');
  });
});
