import React from 'react';
import { Link } from 'react-router-dom';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
} from '@patternfly/react-core';
import { ArtifactKF, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { artifactsDetailsRoute } from '#~/routes/pipelines/artifacts';
import { ExecutionDetailsPropertiesValueCode } from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsPropertiesValue';

const METRIC_ARTIFACT_TYPES = new Set<PipelineArtifactTypeKF>([
  PipelineArtifactTypeKF.METRIC,
  PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
  PipelineArtifactTypeKF.SLICED_CLASSIFICATION_METRIC,
]);

type ArtifactResourceNodeDetailsProps = {
  artifact: ArtifactKF;
  upstreamTaskName?: string;
};

const metadataValue = (value: unknown): React.ReactNode => {
  if (value == null || value === '') {
    return '—';
  }
  if (typeof value === 'object') {
    return <ExecutionDetailsPropertiesValueCode code={JSON.stringify(value, null, 2)} />;
  }
  return String(value);
};

export const ArtifactResourceNodeDetails: React.FC<ArtifactResourceNodeDetailsProps> = ({
  artifact,
  upstreamTaskName,
}) => {
  const { namespace } = usePipelinesAPI();
  const showUri = Boolean(artifact.uri) && !METRIC_ARTIFACT_TYPES.has(artifact.type);
  const metadataEntries = Object.entries(artifact.metadata ?? {}).filter(
    ([key]) => !key.startsWith('_kfp_'),
  );

  return (
    <DescriptionList isHorizontal horizontalTermWidthModifier={{ default: '15ch' }}>
      {upstreamTaskName && (
        <DescriptionListGroup>
          <DescriptionListTerm>Upstream task</DescriptionListTerm>
          <DescriptionListDescription>{upstreamTaskName}</DescriptionListDescription>
        </DescriptionListGroup>
      )}
      <DescriptionListGroup>
        <DescriptionListTerm>Artifact name</DescriptionListTerm>
        <DescriptionListDescription>
          <Link to={artifactsDetailsRoute(namespace, artifact.artifact_id)}>
            {artifact.name || artifact.artifact_id}
          </Link>
        </DescriptionListDescription>
      </DescriptionListGroup>
      <DescriptionListGroup>
        <DescriptionListTerm>Type</DescriptionListTerm>
        <DescriptionListDescription>{artifact.type}</DescriptionListDescription>
      </DescriptionListGroup>
      {showUri && (
        <DescriptionListGroup>
          <DescriptionListTerm>URI</DescriptionListTerm>
          <DescriptionListDescription data-testid="artifact-resource-uri">
            {artifact.uri}
          </DescriptionListDescription>
        </DescriptionListGroup>
      )}
      {typeof artifact.number_value === 'number' && (
        <DescriptionListGroup>
          <DescriptionListTerm>Value</DescriptionListTerm>
          <DescriptionListDescription>{artifact.number_value}</DescriptionListDescription>
        </DescriptionListGroup>
      )}
      {metadataEntries.map(([key, value]) => (
        <DescriptionListGroup key={key}>
          <DescriptionListTerm>{key}</DescriptionListTerm>
          <DescriptionListDescription>{metadataValue(value)}</DescriptionListDescription>
        </DescriptionListGroup>
      ))}
    </DescriptionList>
  );
};
