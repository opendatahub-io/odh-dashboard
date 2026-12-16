import * as React from 'react';
import { Card, CardBody, CardHeader, CardTitle, Flex, FlexItem } from '@patternfly/react-core';
import type { EvaluationJob, Provider } from '~/app/types';
import {
  formatBenchmarkScore,
  formatThresholdValue,
  getBenchmarkResultData,
} from '~/app/utilities/evaluationUtils';
import BenchmarkResultStatusLabel from '~/app/components/BenchmarkResultStatusLabel';
import './BenchmarkResultCard.scss';

type BenchmarkResultCardProps = {
  benchmarkId: string;
  benchmarkIndex?: number;
  occurrenceIndex: number;
  job: EvaluationJob;
  provider?: Provider;
  isSelected?: boolean;
  onClick?: () => void;
};

const BenchmarkResultCard: React.FC<BenchmarkResultCardProps> = ({
  benchmarkId,
  benchmarkIndex,
  occurrenceIndex,
  job,
  provider,
  isSelected,
  onClick,
}) => {
  const resolvedIndex = benchmarkIndex ?? occurrenceIndex;
  const {
    result,
    benchmarkConfig,
    primaryMetric,
    threshold,
    passStatus,
    benchmarkFailed,
    benchmarkName,
  } = getBenchmarkResultData(job, benchmarkId, resolvedIndex, provider);
  const score = result ? (formatBenchmarkScore(result, primaryMetric) ?? '-') : '-';
  const cardKey = `${benchmarkId}-${resolvedIndex}`;
  const providerName =
    provider?.title?.trim() ||
    provider?.name.trim() ||
    result?.provider_id ||
    benchmarkConfig?.provider_id;

  return (
    <Card
      className="evalhub-benchmark-result-card"
      isSelectable={!!onClick}
      isSelected={isSelected}
      isCompact
      data-testid={`benchmark-result-card-${cardKey}`}
    >
      <CardHeader
        selectableActions={
          onClick
            ? {
                selectableActionId: `benchmark-select-${cardKey}`,
                selectableActionAriaLabelledby: `benchmark-label-${cardKey}`,
                name: 'benchmark-selection',
                variant: 'single',
                isChecked: isSelected,
                onChange: onClick,
              }
            : undefined
        }
      >
        <CardTitle id={`benchmark-label-${cardKey}`}>
          <span className="evalhub-benchmark-result-card__name">{benchmarkName}</span>
          <span className="evalhub-benchmark-result-card__subtitle">
            {benchmarkId}
            {providerName && ` · ${providerName}`}
          </span>
        </CardTitle>
      </CardHeader>
      <CardBody>
        <Flex alignItems={{ default: 'alignItemsCenter' }} gap={{ default: 'gapSm' }}>
          {score !== '-' && (
            <FlexItem>
              <span
                className="evalhub-benchmark-result-card__score"
                data-testid={`benchmark-score-${cardKey}`}
              >
                {score}
              </span>
              {threshold !== undefined && (
                <span
                  className="evalhub-benchmark-result-card__threshold"
                  data-testid={`benchmark-threshold-${cardKey}`}
                >
                  {' '}
                  / {formatThresholdValue(threshold, primaryMetric)}
                </span>
              )}
            </FlexItem>
          )}
          {(passStatus != null || benchmarkFailed) && (
            <FlexItem>
              <BenchmarkResultStatusLabel
                passed={passStatus === true}
                testId={`benchmark-pass-label-${cardKey}`}
              />
            </FlexItem>
          )}
        </Flex>
      </CardBody>
    </Card>
  );
};

export default BenchmarkResultCard;
