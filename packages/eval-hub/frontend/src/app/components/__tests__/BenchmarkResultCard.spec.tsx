import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import { mockProvider } from '~/__mocks__/mockProvider';
import BenchmarkResultCard from '~/app/components/BenchmarkResultCard';

/* eslint-disable camelcase */
const renderCard = (jobOverrides = {}, benchmarkId = 'default-benchmark') =>
  render(
    <BenchmarkResultCard
      benchmarkId={benchmarkId}
      occurrenceIndex={0}
      job={mockEvaluationJob({ benchmarkId, ...jobOverrides })}
    />,
  );

describe('BenchmarkResultCard', () => {
  it('should render a pass label when the benchmark test passed', () => {
    renderCard({ score: 0.75, scorePass: true });

    expect(screen.getByTestId('benchmark-pass-label-default-benchmark-0')).toHaveTextContent(
      'Pass',
    );
  });

  it('should render a fail label when the benchmark test failed the threshold', () => {
    renderCard({ score: 0.2, scorePass: false });

    expect(screen.getByTestId('benchmark-pass-label-default-benchmark-0')).toHaveTextContent(
      'Fail',
    );
  });

  it('should render a fail label for a failed benchmark run without test results', () => {
    renderCard({
      resultBenchmarks: [{ id: 'default-benchmark', provider_id: 'lighteval', benchmark_index: 0 }],
      benchmarkStatuses: [{ id: 'default-benchmark', benchmark_index: 0, status: 'failed' }],
    });

    expect(screen.getByTestId('benchmark-pass-label-default-benchmark-0')).toHaveTextContent(
      'Fail',
    );
  });

  it('should render no pass/fail label when a benchmark without test results did not fail', () => {
    renderCard({
      resultBenchmarks: [{ id: 'default-benchmark', provider_id: 'lighteval', benchmark_index: 0 }],
      benchmarkStatuses: [{ id: 'default-benchmark', benchmark_index: 0, status: 'completed' }],
    });

    expect(
      screen.queryByTestId('benchmark-pass-label-default-benchmark-0'),
    ).not.toBeInTheDocument();
  });

  it('should keep the test result label when the status entry contradicts it', () => {
    renderCard({
      score: 0.75,
      scorePass: true,
      benchmarkStatuses: [{ id: 'default-benchmark', benchmark_index: 0, status: 'failed' }],
    });

    expect(screen.getByTestId('benchmark-pass-label-default-benchmark-0')).toHaveTextContent(
      'Pass',
    );
  });

  it('should show the benchmark name, provider, score, and threshold in the card', () => {
    const provider = mockProvider({
      title: 'LM Evaluation Harness',
      benchmarks: [{ id: 'ifeval', name: 'Instruction Following', category: 'accuracy' }],
    });
    const job = mockEvaluationJob({
      benchmarkId: 'ifeval',
      resultBenchmarks: [
        { id: 'ifeval', test: { primary_score: 0.71, threshold: 0.7, pass: true } },
      ],
    });

    render(
      <BenchmarkResultCard
        benchmarkId="ifeval"
        occurrenceIndex={0}
        job={job}
        provider={provider}
      />,
    );

    expect(screen.getByText('Instruction Following')).toBeInTheDocument();
    expect(screen.getByText('ifeval · LM Evaluation Harness')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-score-ifeval-0')).toHaveTextContent('71%');
    expect(screen.getByTestId('benchmark-threshold-ifeval-0')).toHaveTextContent('70%');
    expect(screen.queryByText('accuracy')).not.toBeInTheDocument();
  });

  it('should preserve raw metric units in the score and threshold', () => {
    const job = mockEvaluationJob({
      benchmarkId: 'load_test',
      resultBenchmarks: [
        {
          id: 'load_test',
          test: {
            primary_score: 41.377,
            primary_score_metric: 'output_tokens_per_second',
            threshold: 10,
            pass: true,
          },
        },
      ],
    });

    render(<BenchmarkResultCard benchmarkId="load_test" occurrenceIndex={0} job={job} />);

    expect(screen.getByTestId('benchmark-score-load_test-0')).toHaveTextContent(
      '41.38 output tokens/s',
    );
    expect(screen.getByTestId('benchmark-threshold-load_test-0')).toHaveTextContent(
      '10 output tokens/s',
    );
  });

  it('should not use the collection threshold as a benchmark threshold', () => {
    const job = mockEvaluationJob({
      benchmarkId: 'ifeval',
      resultBenchmarks: [{ id: 'ifeval', test: { primary_score: 0.71, pass: true } }],
    });
    job.collection = { id: 'suite' };
    job.pass_criteria = { threshold: 0.5 };

    render(<BenchmarkResultCard benchmarkId="ifeval" occurrenceIndex={0} job={job} />);

    expect(screen.getByTestId('benchmark-score-ifeval-0')).toHaveTextContent('71%');
    expect(screen.queryByTestId('benchmark-threshold-ifeval-0')).not.toBeInTheDocument();
  });
});
/* eslint-enable camelcase */
