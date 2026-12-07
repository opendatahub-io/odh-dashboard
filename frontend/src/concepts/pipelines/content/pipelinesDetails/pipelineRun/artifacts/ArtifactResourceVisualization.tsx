import React from 'react';
import {
  EmptyState,
  EmptyStateVariant,
  Flex,
  Stack,
  StackItem,
  Title,
} from '@patternfly/react-core';
import { TableVariant, Td, Tr } from '@patternfly/react-table';
import { DashboardEmptyTableView, Table } from '@odh-dashboard/ui-core';
import { ArtifactKF, ArtifactType, PipelineArtifactTypeKF } from '#~/concepts/pipelines/kfTypes';
import { buildRocCurveConfig } from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/utils';
import ROCCurve from '#~/concepts/pipelines/content/artifacts/charts/ROCCurve';
import ConfusionMatrix from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/ConfusionMatrix';
import { buildConfusionMatrixConfig } from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/utils';
import { isConfusionMatrix } from '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/utils';
import { ExecutionDetailsPropertiesValueCode } from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsPropertiesValue';
import { ArtifactResourceDocument } from './ArtifactResourceDocument';
import { confidenceMetricsValue, confusionMatrixValue } from './classificationMetadata';
import { compareScalarMetricValues, isDocumentArtifact, scalarMetricRows } from './metricArtifacts';

const METRIC_ARTIFACT_TYPES = new Set<PipelineArtifactTypeKF>([
  PipelineArtifactTypeKF.METRIC,
  PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
]);

const METRIC_SCHEMA_TITLES = new Set<string>([
  ArtifactType.METRICS,
  ArtifactType.CLASSIFICATION_METRICS,
]);

const CLASSIFICATION_TYPES = new Set<PipelineArtifactTypeKF>([
  PipelineArtifactTypeKF.CLASSIFICATION_METRIC,
]);

const CLASSIFICATION_SCHEMAS = new Set<string>([ArtifactType.CLASSIFICATION_METRICS]);

type ArtifactResourceVisualizationProps = {
  artifact: ArtifactKF;
  schemaTitle?: string;
};

export const hasArtifactResourceVisualization = (
  artifact: ArtifactKF,
  schemaTitle?: string,
): boolean =>
  METRIC_ARTIFACT_TYPES.has(artifact.type) ||
  (schemaTitle != null && METRIC_SCHEMA_TITLES.has(schemaTitle)) ||
  isDocumentArtifact(artifact.type, schemaTitle);

const isClassification = (artifact: ArtifactKF, schemaTitle?: string): boolean =>
  CLASSIFICATION_TYPES.has(artifact.type) ||
  (schemaTitle != null && CLASSIFICATION_SCHEMAS.has(schemaTitle));

const metricSection = (key: string, title: string, body: React.ReactNode): React.ReactElement => (
  <Stack key={key} hasGutter>
    <Title headingLevel="h3">{title}</Title>
    {body}
  </Stack>
);

export const ArtifactResourceVisualization: React.FC<ArtifactResourceVisualizationProps> = ({
  artifact,
  schemaTitle,
}) => {
  if (isClassification(artifact, schemaTitle)) {
    const matrixMetadata = artifact.metadata?.confusionMatrix;
    const rocMetadata = artifact.metadata?.confidenceMetrics;
    const sections: React.ReactElement[] = [];

    if (matrixMetadata != null) {
      const confusionMatrix = confusionMatrixValue(matrixMetadata);
      sections.push(
        isConfusionMatrix(confusionMatrix)
          ? metricSection(
              'confusion-matrix',
              'Confusion matrix metrics',
              <Flex justifyContent={{ default: 'justifyContentCenter' }}>
                <ConfusionMatrix config={buildConfusionMatrixConfig(confusionMatrix)} />
              </Flex>,
            )
          : metricSection(
              'confusion-matrix',
              'Confusion matrix metrics',
              <ExecutionDetailsPropertiesValueCode
                code={JSON.stringify(matrixMetadata, null, 2)}
              />,
            ),
      );
    }

    if (rocMetadata != null) {
      const confidenceMetrics = confidenceMetricsValue(rocMetadata);
      sections.push(
        confidenceMetrics
          ? metricSection(
              'roc',
              'ROC curve',
              <Flex justifyContent={{ default: 'justifyContentCenter' }}>
                <ROCCurve
                  maxContainerWidth={650}
                  configs={[buildRocCurveConfig(confidenceMetrics, 0)]}
                />
              </Flex>,
            )
          : metricSection(
              'roc',
              'ROC curve',
              <ExecutionDetailsPropertiesValueCode code={JSON.stringify(rocMetadata, null, 2)} />,
            ),
      );
    }

    if (sections.length > 0) {
      return (
        <Stack className="pf-v6-u-pt-lg pf-v6-u-pb-lg" hasGutter>
          {sections}
        </Stack>
      );
    }
  }

  if (isDocumentArtifact(artifact.type, schemaTitle)) {
    return <ArtifactResourceDocument artifact={artifact} schemaTitle={schemaTitle} />;
  }

  if (artifact.type === PipelineArtifactTypeKF.METRIC || schemaTitle === ArtifactType.METRICS) {
    const rows = scalarMetricRows(artifact);
    return (
      <Stack className="pf-v6-u-pt-lg pf-v6-u-pb-lg">
        <Title headingLevel="h3">Scalar metrics</Title>
        <StackItem>
          <Table
            data={rows}
            columns={[
              {
                label: 'Name',
                field: 'name',
                sortable: (a, b) => a.name.localeCompare(b.name),
              },
              {
                label: 'Value',
                field: 'value',
                sortable: compareScalarMetricValues,
              },
            ]}
            enablePagination="compact"
            emptyTableView={
              <DashboardEmptyTableView
                titleText="No scalar metrics"
                bodyText="No scalar metrics found."
                hasIcon={false}
                showClearFilters={false}
                variant={EmptyStateVariant.sm}
                onClearFilters={() => undefined}
              />
            }
            rowRenderer={(scalarMetric) => (
              <Tr>
                <Td dataLabel="name">{scalarMetric.name}</Td>
                <Td dataLabel="value" modifier="breakWord">
                  {scalarMetric.value}
                </Td>
              </Tr>
            )}
            variant={TableVariant.compact}
            data-testid="artifact-scalar-metrics-table"
            id="artifact-scalar-metrics-table"
          />
        </StackItem>
      </Stack>
    );
  }

  return (
    <EmptyState
      headingLevel="h4"
      titleText="There are no metric artifacts available in this step."
      variant={EmptyStateVariant.xs}
    />
  );
};
