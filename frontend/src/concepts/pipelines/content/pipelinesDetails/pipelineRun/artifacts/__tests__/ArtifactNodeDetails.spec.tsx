import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { Artifact } from '#~/third_party/mlmd';
import { ArtifactNodeDetails } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/ArtifactNodeDetails';

jest.mock('#~/concepts/pipelines/content/artifacts/ArtifactUriLink', () => ({
  ArtifactUriLink: () => <span>Artifact URI</span>,
}));

describe('ArtifactNodeDetails', () => {
  it('should not link a legacy MLMD numeric ID to the REST artifact details route', () => {
    const artifact = {
      getId: () => 123,
      getType: () => 'system.Artifact',
      getCreateTimeSinceEpoch: () => 1711113121829,
      toObject: () => ({ name: 'executor-logs' }),
    } as unknown as Artifact;

    render(<ArtifactNodeDetails artifact={artifact} upstreamTaskName="train" />);

    expect(screen.getAllByText('executor-logs')).toHaveLength(2);
    expect(screen.queryByRole('link', { name: 'executor-logs' })).not.toBeInTheDocument();
  });
});
