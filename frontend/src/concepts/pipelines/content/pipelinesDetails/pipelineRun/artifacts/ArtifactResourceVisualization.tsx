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
import {
  buildRocCurveConfig,
  isConfidenceMetric,
} from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/utils';
import { ConfidenceMetric } from '#~/concepts/pipelines/content/compareRuns/metricsSection/roc/types';
import ROCCurve from '#~/concepts/pipelines/content/artifacts/charts/ROCCurve';
import ConfusionMatrix from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/ConfusionMatrix';
import { buildConfusionMatrixConfig } from '#~/concepts/pipelines/content/artifacts/charts/confusionMatrix/utils';
import { isConfusionMatrix } from '#~/concepts/pipelines/content/compareRuns/metricsSection/confusionMatrix/utils';
import { ExecutionDetailsPropertiesValueCode } from '#~/pages/pipelines/global/experiments/executions/details/ExecutionDetailsPropertiesValue';
import { ArtifactResourceDocument } from './ArtifactResourceDocument';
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

const asRecord = (value: unknown): unknown => {
  if (typeof value !== 'string') {
    return value;
  }
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
};

const finiteNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return undefined;
};

const isMatrixRow = (value: unknown): value is { row?: unknown[] } =>
  typeof value === 'object' &&
  value !== null &&
  (!('row' in value) || value.row === undefined || Array.isArray(value.row));

const isConfusionMatrixRecord = (
  value: unknown,
): value is { rows?: { row?: unknown[] }[]; annotationSpecs?: unknown } =>
  typeof value === 'object' &&
  value !== null &&
  (!('rows' in value) ||
    value.rows === undefined ||
    (Array.isArray(value.rows) && value.rows.every(isMatrixRow)));

const confusionMatrixValue = (value: unknown): unknown => {
  const parsed = asRecord(value);
  if (!isConfusionMatrixRecord(parsed) || !parsed.rows) {
    return parsed;
  }
  return {
    ...parsed,
    rows: parsed.rows.map((row) => ({
      ...row,
      row: Array.isArray(row.row) ? row.row.map((cell) => finiteNumber(cell) ?? cell) : row.row,
    })),
  };
};

const isConfidenceMetricRecord = (
  value: unknown,
): value is {
  confidenceThreshold: unknown;
  falsePositiveRate: unknown;
  recall: unknown;
} =>
  typeof value === 'object' &&
  value !== null &&
  'confidenceThreshold' in value &&
  'falsePositiveRate' in value &&
  'recall' in value;

const confidenceMetricsValue = (value: unknown): ConfidenceMetric[] | undefined => {
  const parsed = asRecord(value);
  let list: unknown[] | undefined;
  if (Array.isArray(parsed)) {
    list = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    'list' in parsed &&
    Array.isArray(parsed.list)
  ) {
    list = parsed.list;
  }
  if (!list) {
    return undefined;
  }
  const metrics = list.flatMap((item) => {
    if (!isConfidenceMetricRecord(item)) {
      return [];
    }
    const metric = {
      confidenceThreshold: finiteNumber(item.confidenceThreshold),
      falsePositiveRate: finiteNumber(item.falsePositiveRate),
      recall: finiteNumber(item.recall),
    };
    if (
      metric.confidenceThreshold === undefined ||
      metric.falsePositiveRate === undefined ||
      metric.recall === undefined
    ) {
      return [];
    }
    const confidenceMetric: ConfidenceMetric = {
      confidenceThreshold: metric.confidenceThreshold,
      falsePositiveRate: metric.falsePositiveRate,
      recall: metric.recall,
    };
    return isConfidenceMetric(confidenceMetric) ? [confidenceMetric] : [];
  });
  return metrics.length === list.length ? metrics : undefined;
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
