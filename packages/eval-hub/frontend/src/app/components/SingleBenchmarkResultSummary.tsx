import * as React from 'react';
import { Content, Flex, FlexItem, Label, Title } from '@patternfly/react-core';
import { CheckCircleIcon, TimesCircleIcon } from '@patternfly/react-icons';
import type { EvaluationJob } from '~/app/types';
import { useProvider } from '~/app/hooks/useProvider';
import {
  formatCategory,
  getCategoryColor,
  getMetricDisplayName,
} from '~/app/components/benchmarkUtils';
import AboutBenchmarkResultPopover from '~/app/components/AboutBenchmarkResultPopover';
import {
  formatBenchmarkScore,
  formatThresholdValue,
  getBenchmarkDisplayName,
  getBenchmarkErrorMessage,
  getJobBenchmarks,
  getResultScore,
  isBenchmarkFailed,
} from '~/app/utilities/evaluationUtils';

type SingleBenchmarkResultSummaryProps = {
  job: EvaluationJob;
  benchmarkId: string;
  benchmarkIndex: number;
};

const SingleBenchmarkResultSummary: React.FC<SingleBenchmarkResultSummaryProps> = ({
  job,
  benchmarkId,
  benchmarkIndex,
}) => {
  const benchmark = getJobBenchmarks(job).find(
    (item, index) => item.id === benchmarkId && (item.benchmark_index ?? index) === benchmarkIndex,
  );
  const result = job.results.benchmarks?.find(
    (item, index) => item.id === benchmarkId && (item.benchmark_index ?? index) === benchmarkIndex,
  );
  const { provider } = useProvider(benchmark?.provider_id ?? result?.provider_id);
  const providerBenchmark = provider?.benchmarks?.find((item) => item.id === benchmarkId);
  const category = providerBenchmark?.category?.trim();
  const benchmarkName = providerBenchmark?.name.trim() || getBenchmarkDisplayName(benchmarkId);
  const metricKeys = result?.metrics ? Object.keys(result.metrics).toSorted() : [];
  const primaryMetric =
    result?.test?.primary_score_metric ??
    benchmark?.primary_score?.metric ??
    providerBenchmark?.primary_score?.metric ??
    metricKeys.at(0);
  const threshold =
    result?.test?.threshold ??
    benchmark?.pass_criteria?.threshold ??
    job.pass_criteria?.threshold ??
    providerBenchmark?.pass_criteria?.threshold;
  const passStatus = result?.test?.pass;
  const benchmarkFailed = passStatus == null && isBenchmarkFailed(job, benchmarkId, benchmarkIndex);
  const failReason = benchmarkFailed
    ? getBenchmarkErrorMessage(job, benchmarkId, benchmarkIndex)
    : undefined;
  const score =
    result && primaryMetric
      ? (formatBenchmarkScore(result, primaryMetric) ?? getResultScore(job))
      : getResultScore(job);

  return (
    <div className="pf-v6-u-mb-lg" data-testid="single-benchmark-result-summary">
      {category && (
        <Label color={getCategoryColor(category)} data-testid="single-benchmark-category">
          {formatCategory(category)}
        </Label>
      )}
      <Title
        headingLevel="h2"
        size="xl"
        className={category ? 'pf-v6-u-mt-md' : undefined}
        data-testid="benchmark-title"
      >
        {benchmarkName}
      </Title>
      <Content component="p" className="eval-hub-results__benchmark-subtitle pf-v6-u-mt-sm">
        Benchmark evaluation results
      </Content>
      <Flex gap={{ default: 'gapSm' }} className="pf-v6-u-mt-md">
        <FlexItem>
          <strong>Primary metric</strong>
        </FlexItem>
        <FlexItem data-testid="single-benchmark-primary-metric">
          {primaryMetric ? getMetricDisplayName(primaryMetric) : '-'}
        </FlexItem>
      </Flex>
      <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
        <FlexItem>
          <Title headingLevel="h3" size="4xl" data-testid="evaluation-score-value">
            {score}
          </Title>
        </FlexItem>
        {typeof threshold === 'number' && Number.isFinite(threshold) && (
          <FlexItem>
            <Content
              component="p"
              className="eval-hub-results__threshold pf-v6-u-font-size-xl"
              aria-label={`Benchmark threshold: ${formatThresholdValue(threshold, primaryMetric)}`}
              data-testid="single-benchmark-threshold"
            >
              / {formatThresholdValue(threshold, primaryMetric)}
            </Content>
          </FlexItem>
        )}
        {primaryMetric && (
          <FlexItem>
            <AboutBenchmarkResultPopover
              benchmarkId={benchmarkId}
              benchmarkIndex={benchmarkIndex}
              job={job}
              provider={provider}
              iconOnly
            />
          </FlexItem>
        )}
        {(passStatus != null || benchmarkFailed) && (
          <FlexItem>
            <Label
              variant="outline"
              color={passStatus ? 'green' : 'red'}
              icon={
                passStatus ? (
                  <CheckCircleIcon color="var(--pf-t--global--color--status--success--default)" />
                ) : (
                  <TimesCircleIcon color="var(--pf-t--global--color--status--danger--default)" />
                )
              }
              data-testid={`single-benchmark-pass-label-${benchmarkId}-${benchmarkIndex}`}
            >
              {passStatus ? 'Pass' : 'Fail'}
            </Label>
          </FlexItem>
        )}
      </Flex>
      {benchmarkFailed && failReason && (
        <Content component="p" className="pf-v6-u-mt-sm pf-v6-u-text-color-status-danger">
          {failReason}
        </Content>
      )}
    </div>
  );
};

export default SingleBenchmarkResultSummary;
