import * as React from 'react';
import { Content, Flex, FlexItem, Label, Title } from '@patternfly/react-core';
import type { EvaluationJob, Provider } from '~/app/types';
import {
  formatCategory,
  getCategoryColor,
  getMetricDisplayName,
} from '~/app/components/benchmarkUtils';
import AboutBenchmarkResultPopover from '~/app/components/AboutBenchmarkResultPopover';
import BenchmarkResultStatusLabel from '~/app/components/BenchmarkResultStatusLabel';
import GuideLLMMetricsSummary from '~/app/components/GuideLLMMetricsSummary';
import {
  formatBenchmarkScore,
  formatMetricValue,
  formatThresholdValue,
  getBenchmarkResultData,
  getMetricUnit,
} from '~/app/utilities/evaluationUtils';
import './BenchmarkResultSummary.scss';

type BenchmarkResultSummaryProps = {
  job: EvaluationJob;
  benchmarkId: string;
  benchmarkIndex: number;
  provider?: Provider;
};

const BenchmarkResultSummary: React.FC<BenchmarkResultSummaryProps> = ({
  job,
  benchmarkId,
  benchmarkIndex,
  provider,
}) => {
  const isCollectionResult = Boolean(job.collection);
  const resultType = isCollectionResult ? 'collection' : 'single';
  const {
    result,
    benchmarkConfig,
    providerBenchmark,
    primaryMetric,
    threshold,
    passStatus,
    benchmarkFailed,
    failReason,
    benchmarkName,
  } = getBenchmarkResultData(job, benchmarkId, benchmarkIndex, provider);
  const category = providerBenchmark?.category?.trim();
  const isGuideLLM =
    (result?.provider_id ?? benchmarkConfig?.provider_id ?? provider?.resource.id) === 'guidellm';
  const showPrimaryResult = !isCollectionResult || !isGuideLLM;
  const benchmarkScore = result ? formatBenchmarkScore(result, primaryMetric) : undefined;
  const lowerIsBetter =
    result?.test?.lower_is_better ??
    benchmarkConfig?.primary_score?.lower_is_better ??
    providerBenchmark?.primary_score?.lower_is_better;
  const jobScore = job.results.test?.score;
  // A lower-is-better job score is inverted by EvalHub, so it is not the raw metric value.
  const score =
    benchmarkScore ??
    (!isCollectionResult && lowerIsBetter !== true && jobScore != null
      ? formatMetricValue(jobScore, primaryMetric)
      : '-');
  const metricUnit = getMetricUnit(primaryMetric);
  const scoreUnit =
    isCollectionResult && metricUnit && score.endsWith(` ${metricUnit}`) ? metricUnit : undefined;
  const scoreValue = scoreUnit ? score.slice(0, -scoreUnit.length - 1) : score;

  return (
    <div
      className={isCollectionResult ? 'evalhub-benchmark-result-summary' : 'pf-v6-u-mb-lg'}
      data-testid={`${resultType}-benchmark-result-summary`}
    >
      {category && (
        <Label
          color={isCollectionResult && !isGuideLLM ? 'blue' : getCategoryColor(category)}
          data-testid={`${resultType}-benchmark-category`}
        >
          {formatCategory(category)}
        </Label>
      )}
      <Title
        headingLevel={isCollectionResult ? 'h3' : 'h2'}
        size="xl"
        className={
          category
            ? isCollectionResult
              ? 'evalhub-benchmark-result-summary__title'
              : 'pf-v6-u-mt-md'
            : undefined
        }
        data-testid="benchmark-title"
      >
        {benchmarkName}
      </Title>
      {isCollectionResult ? (
        providerBenchmark?.description && (
          <Content component="p" className="evalhub-benchmark-result-summary__description">
            {providerBenchmark.description}
          </Content>
        )
      ) : (
        <Content component="p" className="eval-hub-results__benchmark-subtitle pf-v6-u-mt-sm">
          Benchmark evaluation results
        </Content>
      )}
      {showPrimaryResult && (
        <Flex
          gap={{ default: 'gapSm' }}
          className={
            isCollectionResult ? 'evalhub-benchmark-result-summary__metric' : 'pf-v6-u-mt-md'
          }
        >
          <FlexItem>
            <strong>Primary metric</strong>
          </FlexItem>
          <FlexItem data-testid={`${resultType}-benchmark-primary-metric`}>
            {primaryMetric ? getMetricDisplayName(primaryMetric) : '-'}
          </FlexItem>
        </Flex>
      )}
      {showPrimaryResult && (
        <Flex
          alignItems={{ default: 'alignItemsCenter' }}
          gap={{ default: 'gapSm' }}
          className={isCollectionResult ? 'evalhub-benchmark-result-summary__score-row' : undefined}
        >
          <FlexItem>
            <Title
              headingLevel={isCollectionResult ? 'h4' : 'h3'}
              size={scoreUnit ? '3xl' : '4xl'}
              data-testid={
                isCollectionResult ? 'selected-benchmark-score' : 'evaluation-score-value'
              }
            >
              {scoreValue}
              {scoreUnit && (
                <span className="evalhub-benchmark-result-summary__score-unit"> {scoreUnit}</span>
              )}
            </Title>
          </FlexItem>
          {threshold !== undefined && (
            <FlexItem>
              <Content
                component="p"
                className="eval-hub-results__threshold pf-v6-u-font-size-xl"
                aria-label={`Benchmark threshold: ${formatThresholdValue(threshold, primaryMetric)}`}
                data-testid={`${resultType}-benchmark-threshold`}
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
          {!isCollectionResult && (passStatus != null || benchmarkFailed) && (
            <FlexItem>
              <BenchmarkResultStatusLabel
                passed={passStatus === true}
                isOutlined
                testId={`single-benchmark-pass-label-${benchmarkId}-${benchmarkIndex}`}
              />
            </FlexItem>
          )}
        </Flex>
      )}
      {benchmarkFailed && failReason && (
        <Content component="p" className="pf-v6-u-mt-sm pf-v6-u-text-color-status-danger">
          {failReason}
        </Content>
      )}
      <GuideLLMMetricsSummary
        job={job}
        benchmarkId={benchmarkId}
        benchmarkIndex={benchmarkIndex}
        provider={provider}
      />
    </div>
  );
};

export default BenchmarkResultSummary;
