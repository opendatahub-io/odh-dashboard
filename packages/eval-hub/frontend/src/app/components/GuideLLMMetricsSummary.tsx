import * as React from 'react';
import { Content, Grid, GridItem, Title } from '@patternfly/react-core';
import type { EvaluationJob, Provider } from '~/app/types';
import { getBenchmarkResultData } from '~/app/utilities/evaluationUtils';
import './GuideLLMMetricsSummary.scss';

type GuideLLMMetricsSummaryProps = {
  benchmarkId: string;
  benchmarkIndex: number;
  job: EvaluationJob;
  provider?: Provider;
};

const METRICS = [
  { key: 'mean_ttft_ms', label: 'Time to first token (TTFT)', unit: 'ms' },
  { key: 'mean_itl_ms', label: 'Average inter-token latency', unit: 'ms' },
  { key: 'requests_per_second', label: 'Throughput (requests per second)', unit: undefined },
] as const;

const numberFormatter = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

const GuideLLMMetricsSummary: React.FC<GuideLLMMetricsSummaryProps> = ({
  benchmarkId,
  benchmarkIndex,
  job,
  provider,
}) => {
  const { result, benchmarkConfig } = getBenchmarkResultData(
    job,
    benchmarkId,
    benchmarkIndex,
    provider,
  );
  const providerId = result?.provider_id ?? benchmarkConfig?.provider_id ?? provider?.resource.id;
  if (providerId !== 'guidellm' || !result) {
    return null;
  }

  const metrics = METRICS.flatMap(({ key, label, unit }) => {
    const value = result.metrics?.[key];
    return typeof value === 'number' && Number.isFinite(value) ? [{ key, label, unit, value }] : [];
  });
  if (metrics.length === 0) {
    return null;
  }

  return (
    <section
      className="evalhub-guidellm-metrics"
      aria-label="Metrics summary"
      data-testid="guidellm-metrics-summary"
    >
      <Title headingLevel="h3" size="lg" className="pf-v6-u-mb-lg">
        Metrics summary
      </Title>
      <Grid hasGutter>
        {metrics.map(({ key, label, unit, value }) => (
          <GridItem key={key} sm={6} lg={4} data-testid={`guidellm-metric-${key}`}>
            <Content component="p" className="evalhub-guidellm-metrics__label">
              {label}
            </Content>
            <Title headingLevel="h4" size="2xl">
              {numberFormatter.format(value)}
              {unit && <span className="evalhub-guidellm-metrics__unit"> {unit}</span>}
            </Title>
          </GridItem>
        ))}
      </Grid>
    </section>
  );
};

export default GuideLLMMetricsSummary;
