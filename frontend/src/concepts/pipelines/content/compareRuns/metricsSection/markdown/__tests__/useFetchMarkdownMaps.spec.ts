/* eslint-disable camelcase -- KFP v2beta1 field names */
import { waitFor } from '@testing-library/react';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import { PipelineArtifactTypeKF, PipelineRunKF } from '#~/concepts/pipelines/kfTypes';
import useFetchMarkdownMaps from '#~/concepts/pipelines/content/compareRuns/metricsSection/markdown/useFetchMarkdownMaps';
import { CompareRunArtifacts } from '#~/concepts/pipelines/content/compareRuns/metricsSection/types';

const mockGetArtifact = jest.fn();
const mockReadBoundedText = jest.fn();

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: () => ({ api: { getArtifact: mockGetArtifact } }),
}));

jest.mock('#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils', () => ({
  readBoundedText: (response: Response) => mockReadBoundedText(response),
}));

const run = { run_id: 'run-a', display_name: 'Run A' } as PipelineRunKF;

const documents = (
  type: PipelineArtifactTypeKF,
  uri: string,
  metadata?: Record<string, unknown>,
): CompareRunArtifacts[] => [
  {
    run,
    artifacts: [
      {
        id: 'run-a:task:key:art-1',
        run,
        taskName: 'write',
        artifactKey: 'document',
        artifact: {
          artifact_id: 'art-1',
          name: 'document',
          type,
          uri,
          metadata,
        },
      },
    ],
  },
];

const waitForConfigs = async (renderResult: {
  result: { current: { configsLoaded: boolean } };
}): Promise<void> => {
  await waitFor(() => {
    expect(renderResult.result.current.configsLoaded).toBe(true);
  });
};

describe('useFetchMarkdownMaps', () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    fetchMock.mockResolvedValue({ ok: true });
    global.fetch = fetchMock as typeof fetch;
    mockReadBoundedText.mockResolvedValue('# From storage');
  });

  it('should download markdown from the storage URL for an s3 artifact', async () => {
    mockGetArtifact.mockResolvedValue({ download_url: 'https://storage.example/doc.md' });

    const renderResult = testHook(useFetchMarkdownMaps)(
      documents(PipelineArtifactTypeKF.MARKDOWN, 's3://bucket/doc', { content: '# Not this' }),
    );
    await waitForConfigs(renderResult);

    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'DOWNLOAD');
    expect(fetchMock).toHaveBeenCalledWith('https://storage.example/doc.md');
    expect(fetchMock).not.toHaveBeenCalledWith('s3://bucket/doc');
    expect(renderResult.result.current.configMap['run-a'][0]?.markdownContent).toBe(
      '# From storage',
    );
  });

  it('should use the render URL when markdown has no download URL', async () => {
    mockGetArtifact.mockImplementation((_opts: unknown, _artifactId: string, view?: string) =>
      Promise.resolve(view === 'RENDER' ? { render_url: 'https://storage.example/render' } : {}),
    );

    const renderResult = testHook(useFetchMarkdownMaps)(
      documents(PipelineArtifactTypeKF.MARKDOWN, 's3://bucket/doc'),
    );
    await waitForConfigs(renderResult);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderResult.result.current.configMap['run-a'][0]?.config).toBe(
      'https://storage.example/render',
    );
    expect(renderResult.result.current.configMap['run-a'][0]?.markdownContent).toBeUndefined();
  });

  it('should iframe HTML from the storage render URL', async () => {
    mockGetArtifact.mockResolvedValue({ render_url: 'https://storage.example/page' });

    const renderResult = testHook(useFetchMarkdownMaps)(
      documents(PipelineArtifactTypeKF.HTML, 's3://bucket/page', { content: '<p>Not this</p>' }),
    );
    await waitForConfigs(renderResult);

    expect(mockGetArtifact).toHaveBeenCalledTimes(1);
    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'RENDER');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderResult.result.current.configMap['run-a'][0]?.config).toBe(
      'https://storage.example/page',
    );
  });

  it('should iframe HTML from the download URL when render has none', async () => {
    mockGetArtifact.mockImplementation((_opts: unknown, _artifactId: string, view?: string) =>
      Promise.resolve(
        view === 'DOWNLOAD' ? { download_url: 'https://storage.example/page.html' } : {},
      ),
    );

    const renderResult = testHook(useFetchMarkdownMaps)(
      documents(PipelineArtifactTypeKF.HTML, 's3://bucket/page'),
    );
    await waitForConfigs(renderResult);

    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'RENDER');
    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'DOWNLOAD');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderResult.result.current.configMap['run-a'][0]?.config).toBe(
      'https://storage.example/page.html',
    );
  });

  it('should request storage URLs when a document has no uri', async () => {
    mockGetArtifact.mockResolvedValue({ download_url: 'https://storage.example/doc.md' });
    const withoutUri = documents(PipelineArtifactTypeKF.MARKDOWN, 's3://bucket/doc', {
      content: '# Not this',
    });
    delete withoutUri[0]?.artifacts[0]?.artifact.uri;

    const renderResult = testHook(useFetchMarkdownMaps)(withoutUri);
    await waitForConfigs(renderResult);

    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'DOWNLOAD');
    expect(renderResult.result.current.configMap['run-a'][0]?.markdownContent).toBe(
      '# From storage',
    );
  });

  it('should omit a document that has no uri when storage returns no URL', async () => {
    mockGetArtifact.mockResolvedValue({});
    const withoutUri = documents(PipelineArtifactTypeKF.HTML, 's3://bucket/page', {
      content: '<p>Not this</p>',
    });
    delete withoutUri[0]?.artifacts[0]?.artifact.uri;

    const renderResult = testHook(useFetchMarkdownMaps)(withoutUri);
    await waitForConfigs(renderResult);

    expect(mockGetArtifact).toHaveBeenCalledWith(expect.anything(), 'art-1', 'RENDER');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderResult.result.current.configMap).toEqual({});
  });

  it('should stay unloaded when the document list changes until the new request finishes', async () => {
    let resolveStorage: (value: { download_url: string }) => void = () => undefined;
    mockGetArtifact.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveStorage = resolve;
        }),
    );

    const renderResult = testHook(useFetchMarkdownMaps)([]);
    await waitForConfigs(renderResult);

    renderResult.rerender(documents(PipelineArtifactTypeKF.MARKDOWN, 's3://bucket/doc'));
    expect(renderResult.result.current.configsLoaded).toBe(false);
    expect(renderResult.result.current.configMap).toEqual({});

    resolveStorage({ download_url: 'https://storage.example/doc.md' });
    await waitForConfigs(renderResult);
    expect(renderResult.result.current.configMap['run-a'][0]?.markdownContent).toBe(
      '# From storage',
    );
  });

  it('should omit the artifact when storage returns no URL', async () => {
    mockGetArtifact.mockResolvedValue({});

    const renderResult = testHook(useFetchMarkdownMaps)(
      documents(PipelineArtifactTypeKF.HTML, 'https://evil.example/preview', {
        content: '<p>Hello</p>',
      }),
    );
    await waitForConfigs(renderResult);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(renderResult.result.current.configMap).toEqual({});
    expect(renderResult.result.current.configsLoaded).toBe(true);
  });
});
