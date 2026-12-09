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
import { EvaluationJob, Provider } from '~/app/types';
import {
  formatCategory,
  getCategoryColor,
  getMetricDisplayName,
} from '~/app/components/benchmarkUtils';
import {
  formatBenchmarkScore,
  formatThresholdValue,
  getBenchmarkDisplayName,
  getBenchmarkResultData,
} from '~/app/utilities/evaluationUtils';
import AboutBenchmarkResultPopover from '~/app/components/AboutBenchmarkResultPopover';
import BenchmarkResultStatusLabel from '~/app/components/BenchmarkResultStatusLabel';
import GuideLLMMetricsSummary from '~/app/components/GuideLLMMetricsSummary';

type BenchmarkResultDetailsProps = {
  benchmarkId: string;
  benchmarkIndex: number;
  job: EvaluationJob;
  provider?: Provider;
};

const BenchmarkResultDetails: React.FC<BenchmarkResultDetailsProps> = ({
  benchmarkId,
  benchmarkIndex,
  job,
  provider,
}) => {
  const {
    result,
    providerBenchmark,
    primaryMetric,
    threshold,
    passStatus,
    benchmarkFailed,
    failReason,
    benchmarkName,
  } = getBenchmarkResultData(job, benchmarkId, benchmarkIndex, provider);

  if (!result && !benchmarkFailed) {
    return null;
  }

  const primaryMetricName = primaryMetric ?? '-';
  const score = result ? (formatBenchmarkScore(result, primaryMetric) ?? '-') : '-';

  const rawComplements = provider?.agent?.complements;
  const complements = Array.isArray(rawComplements) ? rawComplements : undefined;
  const category = providerBenchmark?.category?.trim();

  return (
    <div data-testid={`benchmark-details-${benchmarkId}-${benchmarkIndex}`}>
      <Flex
        alignItems={{ default: 'alignItemsCenter' }}
        gap={{ default: 'gapSm' }}
        className="pf-v6-u-mb-xs"
      >
        <FlexItem>
          <Title headingLevel="h3">{benchmarkName}</Title>
        </FlexItem>
        {passStatus != null || benchmarkFailed ? (
          <FlexItem>
            <BenchmarkResultStatusLabel
              passed={passStatus === true}
              isOutlined
              testId={`details-pass-label-${benchmarkId}-${benchmarkIndex}`}
            />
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
      {category && (
        <Label color={getCategoryColor(category)} className="pf-v6-u-mb-sm">
          {formatCategory(category)}
        </Label>
      )}
      {providerBenchmark?.description && (
        <Content component="p" className="pf-v6-u-mb-sm">
          {providerBenchmark.description}
        </Content>
      )}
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

      {score !== '-' && (
        <Title
          headingLevel="h4"
          size="3xl"
          className="pf-v6-u-mb-md"
          data-testid="selected-benchmark-score"
        >
          {score}
        </Title>
      )}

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
        {threshold !== undefined && (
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
      <GuideLLMMetricsSummary
        job={job}
        benchmarkId={benchmarkId}
        benchmarkIndex={benchmarkIndex}
        provider={provider}
      />
    </div>
  );
};

export default BenchmarkResultDetails;
