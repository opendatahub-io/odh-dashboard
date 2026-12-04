/* eslint-disable camelcase */
import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { mockProvider } from '~/__mocks__/mockProvider';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import BenchmarkResultSummary from '~/app/components/BenchmarkResultSummary';

describe('BenchmarkResultSummary', () => {
  it('should show catalog context and the result score against its applied threshold', () => {
    const provider = mockProvider({
      benchmarks: [
        {
          id: 'ifeval',
          name: 'Instruction Following',
          category: 'instruction_and_output_reliability',
        },
      ],
    });
    const job = mockEvaluationJob({ benchmarkId: 'ifeval', score: 0.8 });
    job.benchmarks = [
      {
        id: 'ifeval',
        provider_id: 'lm_evaluation_harness',
        primary_score: { metric: 'prompt_level_strict_acc', lower_is_better: false },
        pass_criteria: { threshold: 0.6 },
      },
    ];
    job.results.benchmarks = [
      {
        id: 'ifeval',
        test: {
          primary_score: 0.8,
          primary_score_metric: 'prompt_level_strict_acc',
          threshold: 0.7,
          pass: true,
        },
      },
    ];

    render(
      <BenchmarkResultSummary
        job={job}
        benchmarkId="ifeval"
        benchmarkIndex={0}
        provider={provider}
      />,
    );

    expect(screen.getByTestId('single-benchmark-category')).toHaveTextContent(
      'Instruction and output reliability',
    );
    expect(screen.getByTestId('benchmark-title')).toHaveTextContent('Instruction Following');
    expect(screen.getByTestId('single-benchmark-primary-metric')).toHaveTextContent(
      'Prompt accuracy (strict)',
    );
    expect(screen.getByTestId('evaluation-score-value')).toHaveTextContent('80%');
    expect(screen.getByTestId('single-benchmark-threshold')).toHaveTextContent('/ 70%');
    expect(screen.getByTestId('single-benchmark-pass-label-ifeval-0')).toHaveTextContent('Pass');
    fireEvent.click(screen.getByTestId('about-result-ifeval-0'));
    expect(
      screen.getByText('This benchmark scored 80% against a threshold of 70%.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('About this result')).not.toBeInTheDocument();
  });

  it('should retain raw units and use the benchmark ID when catalog data is unavailable', () => {
    const job = mockEvaluationJob({ benchmarkId: 'load_test', score: 119.5 });
    job.benchmarks = [
      {
        id: 'load_test',
        provider_id: 'guidellm',
        primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
      },
    ];
    job.results.benchmarks = [
      {
        id: 'load_test',
        test: { primary_score: 119.5, threshold: 100.25, pass: true },
      },
    ];

    render(<BenchmarkResultSummary job={job} benchmarkId="load_test" benchmarkIndex={0} />);

    expect(screen.queryByTestId('single-benchmark-category')).not.toBeInTheDocument();
    expect(screen.getByTestId('benchmark-title')).toHaveTextContent('Load Test');
    expect(screen.getByTestId('evaluation-score-value')).toHaveTextContent('119.5 output tokens/s');
    expect(screen.getByTestId('single-benchmark-threshold')).toHaveTextContent(
      '/ 100.25 output tokens/s',
    );
  });

  it('should use catalog metric metadata when the job omits it', () => {
    const provider = mockProvider({
      benchmarks: [
        {
          id: 'load_test',
          name: 'Load test',
          primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
        },
      ],
    });
    const job = mockEvaluationJob({ benchmarkId: 'load_test', score: 0.85 });
    job.results.benchmarks = [{ id: 'load_test', test: { primary_score: 119.5, threshold: 100 } }];

    render(
      <BenchmarkResultSummary
        job={job}
        benchmarkId="load_test"
        benchmarkIndex={0}
        provider={provider}
      />,
    );

    expect(screen.getByTestId('evaluation-score-value')).toHaveTextContent('119.5 output tokens/s');
    expect(screen.getByTestId('single-benchmark-threshold')).toHaveTextContent(
      '/ 100 output tokens/s',
    );
    expect(screen.queryByTestId('single-benchmark-pass-label-load_test-0')).not.toBeInTheDocument();
  });

  it.each([
    ['output_tokens_per_second', '0.85 output tokens/s'],
    ['accuracy', '85%'],
  ])('should format a job-level score using the provider %s metric', (metric, expectedScore) => {
    const provider = mockProvider({
      benchmarks: [
        {
          id: 'load_test',
          name: 'Load test',
          primary_score: { metric, lower_is_better: false },
        },
      ],
    });
    const job = mockEvaluationJob({ benchmarkId: 'load_test', score: 0.85, resultBenchmarks: [] });

    render(
      <BenchmarkResultSummary
        job={job}
        benchmarkId="load_test"
        benchmarkIndex={0}
        provider={provider}
      />,
    );

    expect(screen.getByTestId('evaluation-score-value')).toHaveTextContent(expectedScore);
  });

  it('should not label an inverted job-level score with a lower-is-better metric unit', () => {
    const provider = mockProvider({
      benchmarks: [
        {
          id: 'load_test',
          name: 'Load test',
          primary_score: { metric: 'mean_ttft_ms', lower_is_better: true },
        },
      ],
    });
    const job = mockEvaluationJob({ benchmarkId: 'load_test', score: -179, resultBenchmarks: [] });

    render(
      <BenchmarkResultSummary
        job={job}
        benchmarkId="load_test"
        benchmarkIndex={0}
        provider={provider}
      />,
    );

    expect(screen.getByTestId('evaluation-score-value')).toHaveTextContent('-');
  });

  it('should show a failed result when the benchmark did not meet its threshold', () => {
    const job = mockEvaluationJob({ benchmarkId: 'ifeval', score: 0.3, scorePass: false });
    job.results.benchmarks = [
      { id: 'ifeval', test: { primary_score: 0.3, threshold: 0.5, pass: false } },
    ];

    render(<BenchmarkResultSummary job={job} benchmarkId="ifeval" benchmarkIndex={0} />);

    expect(screen.getByTestId('single-benchmark-pass-label-ifeval-0')).toHaveTextContent('Fail');
  });

  it('should keep the runner failure reason visible when no score was produced', () => {
    const job = mockEvaluationJob({
      benchmarkId: 'load_test',
      state: 'failed',
      resultBenchmarks: [],
      benchmarkStatuses: [
        { id: 'load_test', status: 'failed', error_message: { message: 'Runner failed' } },
      ],
    });

    render(<BenchmarkResultSummary job={job} benchmarkId="load_test" benchmarkIndex={0} />);

    expect(screen.getByTestId('single-benchmark-pass-label-load_test-0')).toHaveTextContent('Fail');
    expect(screen.getByText('Runner failed')).toBeInTheDocument();
  });

  it('should show the selected collection benchmark with its own result', () => {
    const provider = mockProvider({
      benchmarks: [
        {
          id: 'ifeval',
          name: 'Instruction Following',
          category: 'instruction_and_output_reliability',
          description: 'Measures instruction-following quality and task accuracy.',
        },
      ],
    });
    const job = mockEvaluationJob({
      benchmarkId: 'ifeval',
      score: 0.2,
      resultBenchmarks: [
        {
          id: 'ifeval',
          test: {
            primary_score: 0.71,
            primary_score_metric: 'prompt_level_strict_acc',
            threshold: 0.7,
            pass: true,
          },
        },
      ],
    });
    job.collection = { id: 'suite' };
    job.pass_criteria = { threshold: 0.3 };

    render(
      <BenchmarkResultSummary
        job={job}
        benchmarkId="ifeval"
        benchmarkIndex={0}
        provider={provider}
      />,
    );

    expect(screen.getByTestId('collection-benchmark-category')).toHaveTextContent(
      'Instruction and output reliability',
    );
    expect(screen.getByTestId('benchmark-title')).toHaveTextContent('Instruction Following');
    expect(
      screen.getByText('Measures instruction-following quality and task accuracy.'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('collection-benchmark-primary-metric')).toHaveTextContent(
      'Prompt accuracy (strict)',
    );
    expect(screen.getByTestId('selected-benchmark-score')).toHaveTextContent('71%');
    expect(screen.getByTestId('collection-benchmark-threshold')).toHaveTextContent('/ 70%');
    expect(screen.queryByText('Benchmark evaluation results')).not.toBeInTheDocument();
    expect(screen.queryByTestId('single-benchmark-pass-label-ifeval-0')).not.toBeInTheDocument();
  });

  it('should not use the collection aggregate or threshold for a benchmark without either', () => {
    const job = mockEvaluationJob({
      benchmarkId: 'ifeval',
      score: 0.9,
      resultBenchmarks: [{ id: 'ifeval', test: { pass: true } }],
    });
    job.collection = { id: 'suite' };
    job.pass_criteria = { threshold: 0.5 };

    render(<BenchmarkResultSummary job={job} benchmarkId="ifeval" benchmarkIndex={0} />);

    expect(screen.getByTestId('selected-benchmark-score')).toHaveTextContent('-');
    expect(screen.queryByTestId('collection-benchmark-threshold')).not.toBeInTheDocument();
  });

  it('should retain the unit for a collection benchmark with a raw metric', () => {
    const job = mockEvaluationJob({
      benchmarkId: 'load_test',
      resultBenchmarks: [
        {
          id: 'load_test',
          test: {
            primary_score: 85.96,
            primary_score_metric: 'output_tokens_per_second',
            threshold: 100000,
            pass: false,
          },
        },
      ],
    });
    job.collection = { id: 'suite' };

    render(<BenchmarkResultSummary job={job} benchmarkId="load_test" benchmarkIndex={0} />);

    expect(screen.getByTestId('selected-benchmark-score')).toHaveTextContent(
      '85.96 output tokens/s',
    );
    expect(screen.getByTestId('collection-benchmark-threshold')).toHaveTextContent(
      '/ 100000 output tokens/s',
    );
  });
});
