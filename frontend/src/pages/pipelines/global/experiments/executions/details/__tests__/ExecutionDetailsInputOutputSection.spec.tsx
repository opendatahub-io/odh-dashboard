import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { Artifact, Event } from '#~/third_party/mlmd';
import { useGetLinkedArtifactsByEvents } from '#~/concepts/pipelines/apiHooks/mlmd/useGetLinkedArtifactsByEvents';
import ExecutionDetailsInputOutputSection from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsInputOutputSection';

jest.mock('#~/concepts/pipelines/apiHooks/mlmd/useGetLinkedArtifactsByEvents', () => ({
  useGetLinkedArtifactsByEvents: jest.fn(),
}));

describe('ExecutionDetailsInputOutputSection', () => {
  it('should not link an MLMD event ID to the REST artifact details route', () => {
    const event = {
      getArtifactId: () => 123,
      getPath: () => ({ getStepsList: () => [{ getKey: () => 'output' }] }),
    } as unknown as Event;
    const artifact = {
      getTypeId: () => 1,
      getUri: () => 's3://bucket/output',
    } as Artifact;
    jest
      .mocked(useGetLinkedArtifactsByEvents)
      .mockReturnValue([[{ event, artifact }], true, undefined, jest.fn()]);

    render(
      <ExecutionDetailsInputOutputSection
        isLoaded
        title="Outputs"
        events={[event]}
        artifactTypeMap={{ 1: 'system.Artifact' }}
      />,
    );

    expect(screen.getByRole('row', { name: /output/ })).toHaveTextContent('123');
    expect(screen.queryByRole('link', { name: 'output' })).not.toBeInTheDocument();
  });
});
