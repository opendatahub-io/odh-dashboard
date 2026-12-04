import React from 'react';
import { Link } from 'react-router-dom';
import {
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Stack,
  Title,
} from '@patternfly/react-core';
import { ArtifactKF, ArtifactType, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { artifactsDetailsRoute } from '#~/routes/pipelines/artifacts';
import PipelinesTableRowTime from '#~/concepts/pipelines/content/tables/PipelinesTableRowTime';
import { ExecutionDetailsPropertiesValueCode } from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsPropertiesValue';
import { scalarMetricRows } from './metricArtifacts';

const METRIC_ARTIFACT_TYPES = new Set<PipelineArtifactTypeKF>([
  PipelineArtifactTypeKF.METRIC,
  PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
  PipelineArtifactTypeKF.SLICED_CLASSIFICATION_METRIC,
]);

const METRIC_SCHEMA_TITLES = new Set<string>([
  ArtifactType.METRICS,
  ArtifactType.CLASSIFICATION_METRICS,
  ArtifactType.SLICED_CLASSIFICATION_METRICS,
]);

type ArtifactResourceNodeDetailsProps = {
  artifact: ArtifactKF;
  /** Schema title from the pipeline spec, such as system.ClassificationMetrics. */
  schemaTitle?: string;
  upstreamTaskName?: string;
  /**
   * Output name from the graph node. A metrics output is several REST artifacts,
   * and each one is named after its scalar, so the resource name is not the output name.
   */
  name?: string;
  /** Set when `artifact` combines more than one REST artifact from the same output. */
  sources?: ArtifactKF[];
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
  schemaTitle,
  upstreamTaskName,
  name,
  sources,
}) => {
  const { namespace } = usePipelinesAPI();
  const linkedSources = (sources ?? []).filter((source) => source.artifact_id);
  const separateLinks = linkedSources.length > 1;
  const artifactName = name || artifact.name || artifact.artifact_id;
  const isMetric =
    METRIC_ARTIFACT_TYPES.has(artifact.type) ||
    (schemaTitle != null && METRIC_SCHEMA_TITLES.has(schemaTitle));
  const isSlicedMetric =
    artifact.type === PipelineArtifactTypeKF.SLICED_CLASSIFICATION_METRIC ||
    schemaTitle === ArtifactType.SLICED_CLASSIFICATION_METRICS;
  const isClassification =
    artifact.type === PipelineArtifactTypeKF.CLASSIFICATION_METRIC ||
    schemaTitle === ArtifactType.CLASSIFICATION_METRICS;
  const isScalarMetric =
    artifact.type === PipelineArtifactTypeKF.METRIC || schemaTitle === ArtifactType.METRICS;
  // Hide a metadata entry only when the visualization tab renders that entry.
  const visualizedKeys = new Set<string>();
  if (!isSlicedMetric && isClassification) {
    if (artifact.metadata?.confusionMatrix != null) {
      visualizedKeys.add('confusionMatrix');
    }
    if (artifact.metadata?.confidenceMetrics != null) {
      visualizedKeys.add('confidenceMetrics');
    }
  }
  if (!isSlicedMetric && isScalarMetric) {
    scalarMetricRows(artifact).forEach((row) => {
      visualizedKeys.add(row.name);
    });
  }
  const createdAt = artifact.created_at ? new Date(artifact.created_at) : undefined;
  const metadataEntries = Object.entries(artifact.metadata ?? {}).filter(
    ([key]) => !key.startsWith('_kfp_') && !visualizedKeys.has(key),
  );

  return (
    <Flex spaceItems={{ default: 'spaceItems2xl' }} direction={{ default: 'column' }}>
      <FlexItem>
        <Stack hasGutter>
          <Title headingLevel="h3">Artifact details</Title>
          <DescriptionList
            isHorizontal
            horizontalTermWidthModifier={{ default: '15ch' }}
            data-testid="artifact-details-description-list"
          >
            <DescriptionListGroup>
              <DescriptionListTerm>Upstream task</DescriptionListTerm>
              <DescriptionListDescription>{upstreamTaskName || '—'}</DescriptionListDescription>

              <DescriptionListTerm>Artifact name</DescriptionListTerm>
              <DescriptionListDescription>
                {separateLinks ? (
                  <Flex direction={{ default: 'column' }} spaceItems={{ default: 'spaceItemsXs' }}>
                    <FlexItem>{artifactName}</FlexItem>
                    {linkedSources.map((source) => (
                      <FlexItem key={source.artifact_id}>
                        <Link to={artifactsDetailsRoute(namespace, source.artifact_id)}>
                          {source.name || source.artifact_id}
                        </Link>
                      </FlexItem>
                    ))}
                  </Flex>
                ) : (
                  <Link to={artifactsDetailsRoute(namespace, artifact.artifact_id)}>
                    {artifactName}
                  </Link>
                )}
              </DescriptionListDescription>

              <DescriptionListTerm>Artifact type</DescriptionListTerm>
              <DescriptionListDescription>
                {schemaTitle || artifact.type}
              </DescriptionListDescription>

              <DescriptionListTerm>Created at</DescriptionListTerm>
              <DescriptionListDescription>
                {createdAt && !Number.isNaN(createdAt.getTime()) ? (
                  <PipelinesTableRowTime date={createdAt} />
                ) : (
                  '—'
                )}
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </Stack>
      </FlexItem>

      <FlexItem>
        <Stack hasGutter>
          <Title headingLevel="h3">Artifact URI</Title>
          <DescriptionList
            isHorizontal
            horizontalTermWidthModifier={{ default: '15ch' }}
            data-testid="artifact-uri-description-list"
          >
            <DescriptionListGroup>
              <DescriptionListTerm>{artifactName}</DescriptionListTerm>
              <DescriptionListDescription data-testid="artifact-resource-uri">
                {isMetric || !artifact.uri ? '-' : artifact.uri}
              </DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </Stack>
      </FlexItem>

      {typeof artifact.number_value === 'number' && !isMetric && (
        <FlexItem>
          <DescriptionList isHorizontal horizontalTermWidthModifier={{ default: '15ch' }}>
            <DescriptionListGroup>
              <DescriptionListTerm>Value</DescriptionListTerm>
              <DescriptionListDescription>{artifact.number_value}</DescriptionListDescription>
            </DescriptionListGroup>
          </DescriptionList>
        </FlexItem>
      )}

      {metadataEntries.length > 0 && (
        <FlexItem>
          <DescriptionList isHorizontal horizontalTermWidthModifier={{ default: '15ch' }}>
            {metadataEntries.map(([key, value]) => (
              <DescriptionListGroup key={key}>
                <DescriptionListTerm>{key}</DescriptionListTerm>
                <DescriptionListDescription>{metadataValue(value)}</DescriptionListDescription>
              </DescriptionListGroup>
            ))}
          </DescriptionList>
        </FlexItem>
      )}
    </Flex>
  );
};
