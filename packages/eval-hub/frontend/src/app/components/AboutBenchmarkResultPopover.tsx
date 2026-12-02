import * as React from 'react';
import { Button, Content, Popover } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { EvaluationJob, Provider } from '~/app/types';
import {
  formatBenchmarkScore,
  formatThresholdValue,
  getBenchmarkDisplayName,
  getJobBenchmarks,
} from '~/app/utilities/evaluationUtils';
import { getMetricDisplayName } from '~/app/components/benchmarkUtils';

type AboutBenchmarkResultPopoverProps = {
  benchmarkId: string;
  benchmarkIndex: number;
  job: EvaluationJob;
  provider?: Provider;
  iconOnly?: boolean;
};

const AboutBenchmarkResultPopover: React.FC<AboutBenchmarkResultPopoverProps> = ({
  benchmarkId,
  benchmarkIndex,
  job,
  provider,
  iconOnly = false,
}) => {
  const result = job.results.benchmarks?.find(
    (b, index) => b.id === benchmarkId && (b.benchmark_index ?? index) === benchmarkIndex,
  );
  const benchmarkConfig = getJobBenchmarks(job).find(
    (b, index) => b.id === benchmarkId && (b.benchmark_index ?? index) === benchmarkIndex,
  );

  const metricKeys = result?.metrics ? Object.keys(result.metrics).toSorted() : [];
  const providerBenchmark = provider?.benchmarks?.find((b) => b.id === benchmarkId);
  const primaryMetricName =
    result?.test?.primary_score_metric ??
    benchmarkConfig?.primary_score?.metric ??
    providerBenchmark?.primary_score?.metric ??
    metricKeys.at(0);

  if (!primaryMetricName) {
    return null;
  }

  // The test records the metric and direction actually used by EvalHub. Legacy results
  // may omit these fields, so fall back to provider and job metadata.
  const providerDirection =
    providerBenchmark?.primary_score?.metric === primaryMetricName
      ? providerBenchmark.primary_score.lower_is_better
      : undefined;
  const lowerIsBetter =
    result?.test?.lower_is_better ??
    providerDirection ??
    benchmarkConfig?.primary_score?.lower_is_better ??
    false;
  const directionLabel = lowerIsBetter ? 'Lower is better' : 'Higher is better';
  const benchmarkInterpretation = providerBenchmark?.agent?.result_interpretation;
  const providerInterpretation = provider?.agent?.result_interpretation;
  const primaryMetricDisplayName = getMetricDisplayName(primaryMetricName);

  let bodyText: string;
  if (benchmarkInterpretation) {
    bodyText = benchmarkInterpretation;
  } else if (providerInterpretation?.length) {
    bodyText = providerInterpretation.join(' ');
  } else {
    bodyText = `${primaryMetricDisplayName}; ${lowerIsBetter ? 'lower' : 'higher'} is better.`;
  }

  const score = result ? formatBenchmarkScore(result, primaryMetricName) : undefined;
  const threshold =
    result?.test?.threshold ??
    benchmarkConfig?.pass_criteria?.threshold ??
    job.pass_criteria?.threshold ??
    providerBenchmark?.pass_criteria?.threshold;

  const displayName = getBenchmarkDisplayName(benchmarkId);

  return (
    <Popover
      headerContent={`Understanding ${displayName} result`}
      bodyContent={
        <>
          <Content component="p">
            <strong>
              {primaryMetricDisplayName} · {directionLabel}
            </strong>
          </Content>
          <Content component="p" className="pf-v6-u-mt-sm">
            {bodyText}
          </Content>
          {score != null && threshold != null && (
            <Content component="p" className="pf-v6-u-mt-sm">
              This benchmark scored {score} against a threshold of{' '}
              {formatThresholdValue(threshold, primaryMetricName)}.
            </Content>
          )}
        </>
      }
    >
      <Button
        variant={iconOnly ? 'plain' : 'link'}
        isInline={!iconOnly}
        icon={<OutlinedQuestionCircleIcon />}
        aria-label={`About ${displayName} result`}
        data-testid={`about-result-${benchmarkId}-${benchmarkIndex}`}
      >
        {!iconOnly && 'About this result'}
      </Button>
    </Popover>
  );
};

export default AboutBenchmarkResultPopover;
