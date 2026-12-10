import * as React from 'react';
import { Button, Content, Popover } from '@patternfly/react-core';
import { OutlinedQuestionCircleIcon } from '@patternfly/react-icons';
import { EvaluationJob, Provider } from '~/app/types';
import {
  formatBenchmarkScore,
  formatThresholdValue,
  getBenchmarkDisplayName,
  getBenchmarkResultData,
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
  const {
    result,
    benchmarkConfig,
    providerBenchmark,
    primaryMetric: primaryMetricName,
    threshold,
  } = getBenchmarkResultData(job, benchmarkId, benchmarkIndex, provider);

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
  const bodyText =
    benchmarkInterpretation ||
    (providerInterpretation?.length
      ? providerInterpretation.join(' ')
      : `${primaryMetricDisplayName}; ${lowerIsBetter ? 'lower' : 'higher'} is better.`);

  const score = result ? formatBenchmarkScore(result, primaryMetricName) : undefined;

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
