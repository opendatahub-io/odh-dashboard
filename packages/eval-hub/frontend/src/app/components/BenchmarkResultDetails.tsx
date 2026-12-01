import * as React from 'react';
import {
  Content,
  DescriptionList,
  DescriptionListDescription,
  DescriptionListGroup,
  DescriptionListTerm,
  Flex,
  FlexItem,
  Label,
  Title,
} from '@patternfly/react-core';
import { CheckCircleIcon, TimesCircleIcon } from '@patternfly/react-icons';
import { EvaluationJob } from '~/app/types';
import { useProvider } from '~/app/hooks/useProvider';
import {
  formatThresholdValue,
  getBenchmarkDisplayName,
  getBenchmarkErrorMessage,
  getJobBenchmarks,
  isBenchmarkFailed,
} from '~/app/utilities/evaluationUtils';
import AboutBenchmarkResultPopover from '~/app/components/AboutBenchmarkResultPopover';
import { getMetricDisplayName } from './benchmarkUtils';

type BenchmarkResultDetailsProps = {
  benchmarkId: string;
  benchmarkIndex: number;
  job: EvaluationJob;
};

const BenchmarkResultDetails: React.FC<BenchmarkResultDetailsProps> = ({
  benchmarkId,
  benchmarkIndex,
  job,
}) => {
  const result = job.results.benchmarks?.find(
    (b, idx) => b.id === benchmarkId && (b.benchmark_index ?? idx) === benchmarkIndex,
  );
  const benchmarkConfig = getJobBenchmarks(job).find(
    (b, idx) => b.id === benchmarkId && (b.benchmark_index ?? idx) === benchmarkIndex,
  );

  const providerId = benchmarkConfig?.provider_id ?? result?.provider_id;
  const { provider } = useProvider(providerId);

  if (!result) {
    return null;
  }

  const passStatus = result.test?.pass ?? null;
  // Failed benchmark runs never produce test results — derive the fail mark from the job's
  // per-benchmark status so the details still show a failure indicator and its reason.
  const benchmarkFailed = passStatus == null && isBenchmarkFailed(job, benchmarkId, benchmarkIndex);
  const failReason = benchmarkFailed
    ? getBenchmarkErrorMessage(job, benchmarkId, benchmarkIndex)
    : undefined;
  const metricKeys = result.metrics ? Object.keys(result.metrics).toSorted() : [];
  const primaryMetricName =
    result.test?.primary_score_metric ??
    benchmarkConfig?.primary_score?.metric ??
    (metricKeys.length > 0 ? metricKeys[0] : '-');
  const threshold =
    benchmarkConfig?.pass_criteria?.threshold ??
    job.pass_criteria?.threshold ??
    result.test?.threshold;

  const rawComplements = provider?.agent?.complements;
  const complements = Array.isArray(rawComplements) ? rawComplements : undefined;

  return (
    <div data-testid={`benchmark-details-${benchmarkId}-${benchmarkIndex}`}>
      <Flex
        alignItems={{ default: 'alignItemsCenter' }}
        gap={{ default: 'gapSm' }}
        className="pf-v6-u-mb-xs"
      >
        <FlexItem>
          <Title headingLevel="h3">{getBenchmarkDisplayName(benchmarkId)}</Title>
        </FlexItem>
        {passStatus != null || benchmarkFailed ? (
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
              data-testid={`details-pass-label-${benchmarkId}-${benchmarkIndex}`}
            >
              {passStatus ? 'Pass' : 'Fail'}
            </Label>
          </FlexItem>
        ) : null}
        <FlexItem>
          <AboutBenchmarkResultPopover
            benchmarkId={benchmarkId}
            benchmarkIndex={benchmarkIndex}
            job={job}
            provider={provider}
          />
        </FlexItem>
      </Flex>
      <Content
        component="p"
        className="pf-v6-u-mb-md"
        style={{ color: 'var(--pf-t--global--text--color--subtle)' }}
        data-testid="benchmark-provider-label"
      >
        {benchmarkId}
      </Content>

      {benchmarkFailed && failReason ? (
        <Content
          component="p"
          className="pf-v6-u-mb-md pf-v6-u-text-color-status-danger pf-v6-u-text-break-word"
          data-testid={`benchmark-fail-reason-${benchmarkId}-${benchmarkIndex}`}
        >
          {failReason}
        </Content>
      ) : null}

      <DescriptionList
        isHorizontal
        isCompact
        horizontalTermWidthModifier={{ default: 'max-content' }}
        style={{ rowGap: 'var(--pf-t--global--spacer--sm)' }}
        data-testid="benchmark-details-info"
      >
        <DescriptionListGroup>
          <DescriptionListTerm>Primary metric</DescriptionListTerm>
          <DescriptionListDescription>
            {primaryMetricName !== '-' ? getMetricDisplayName(primaryMetricName) : '-'}
          </DescriptionListDescription>
        </DescriptionListGroup>
        {typeof threshold === 'number' && Number.isFinite(threshold) && (
          <DescriptionListGroup>
            <DescriptionListTerm>Benchmark threshold</DescriptionListTerm>
            <DescriptionListDescription>
              {formatThresholdValue(threshold, primaryMetricName)}
            </DescriptionListDescription>
          </DescriptionListGroup>
        )}
        {complements?.length ? (
          <DescriptionListGroup>
            <DescriptionListTerm>Related evaluations</DescriptionListTerm>
            <DescriptionListDescription data-testid="complementary-frameworks">
              {complements.map((c) => getBenchmarkDisplayName(c)).join(', ')}
            </DescriptionListDescription>
          </DescriptionListGroup>
        ) : null}
      </DescriptionList>
    </div>
  );
};

export default BenchmarkResultDetails;
