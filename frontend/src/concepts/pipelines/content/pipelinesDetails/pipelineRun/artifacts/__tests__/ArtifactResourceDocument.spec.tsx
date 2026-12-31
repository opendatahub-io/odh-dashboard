import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { ArtifactResourceDocument } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/ArtifactResourceDocument';

const mockGetArtifact = jest.fn();

jest.mock('#~/components/markdown/MarkdownComponent', () => ({
  __esModule: true,
  default: ({ data }: { data: string }) => <div data-testid="mock-markdown">{data}</div>,
}));

jest.mock('#~/concepts/pipelines/context', () => ({
  usePipelinesAPI: () => ({ api: { getArtifact: mockGetArtifact } }),
}));

describe('ArtifactResourceDocument', () => {
  beforeEach(() => {
    mockGetArtifact.mockReset();
    mockGetArtifact.mockRejectedValue(new Error('storage url unavailable'));
  });

  it('should not load an artifact URI when the storage API has no URL', async () => {
    render(
      <ArtifactResourceDocument
        artifact={{
          // eslint-disable-next-line camelcase -- ArtifactKF field
          artifact_id: 'html-id',
          name: 'html_artifact',
          type: PipelineArtifactTypeKF.HTML,
          uri: 'https://evil.example/preview',
        }}
      />,
    );

    expect(await screen.findByText('Preview is not available for this artifact.')).toBeVisible();
    expect(screen.queryByTestId('artifact-visualization')).not.toBeInTheDocument();
    expect(mockGetArtifact).toHaveBeenCalled();
  });
});
