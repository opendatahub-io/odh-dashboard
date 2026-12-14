import * as React from 'react';
import { Button, Content, Flex, FlexItem, Title } from '@patternfly/react-core';
import type { EvaluationJob } from '~/app/types';
import { getBenchmarkThresholdCounts } from '~/app/utilities/evaluationUtils';
import type { CollectionResultCategory } from '~/app/utilities/collectionResultCategories';

type CollectionResultSummaryProps = {
  job: EvaluationJob;
  categories: CollectionResultCategory[];
};

const CollectionResultSummary: React.FC<CollectionResultSummaryProps> = ({ job, categories }) => {
  const { passed, evaluated, total } = getBenchmarkThresholdCounts(job);
  const missed = evaluated - passed;
  let thresholdDescription = '';
  if (evaluated === 0) {
    thresholdDescription = 'Benchmark threshold results are not available yet.';
  } else if (missed > 0) {
    thresholdDescription = `${missed} benchmark${missed === 1 ? '' : 's'} missed ${missed === 1 ? 'its' : 'their'} threshold${missed === 1 ? '' : 's'}.`;
  } else if (evaluated === total) {
    thresholdDescription = 'All benchmarks met their thresholds.';
  }

  return (
    <section
      className="eval-hub-results__collection-summary"
      data-testid="collection-result-summary"
    >
      <Title headingLevel="h2" size="2xl" className="eval-hub-results__collection-title">
        Collection result
      </Title>
      <Flex
        gap={{ default: 'gapMd' }}
        alignItems={{ default: 'alignItemsFlexEnd' }}
        flexWrap={{ default: 'wrap' }}
        className="eval-hub-results__collection-metrics"
      >
        <FlexItem className="eval-hub-results__collection-count-item">
          <Title
            headingLevel="h3"
            size={evaluated > 0 ? '4xl' : 'xl'}
            className="eval-hub-results__collection-count"
            data-testid="collection-threshold-count"
          >
            {evaluated > 0 ? (
              <>
                {passed}
                <span className="eval-hub-results__collection-total"> / {total}</span>
                <span className="eval-hub-results__collection-count-label"> met thresholds</span>
              </>
            ) : (
              'Threshold results unavailable'
            )}
          </Title>
        </FlexItem>
        {categories.map((category) => (
          <FlexItem
            key={category.key}
            className="eval-hub-results__collection-category-item"
            data-testid={`collection-category-count-${category.key}`}
          >
            <span className="eval-hub-results__collection-category-label">{category.label}</span>
            <strong className="eval-hub-results__collection-category-count">
              {category.passed}/{category.total}
            </strong>
          </FlexItem>
        ))}
      </Flex>
      <Content component="p" className="eval-hub-results__collection-description">
        {thresholdDescription}
        {evaluated > 0 && evaluated < total && (
          <span data-testid="collection-incomplete-count">
            {thresholdDescription && ' '}
            {evaluated} of {total} benchmarks have threshold results.
          </span>
        )}{' '}
        <Button
          variant="link"
          isInline
          onClick={() =>
            document
              .getElementById('individual-benchmark-results')
              ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
          }
          data-testid="review-benchmark-results"
        >
          Review its results below
        </Button>
      </Content>
    </section>
  );
};

export default CollectionResultSummary;
