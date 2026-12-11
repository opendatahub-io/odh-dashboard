/* eslint-disable camelcase */
import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { mockEvaluationJob, mockGuideLLMEvaluationJob } from '~/__mocks__/mockEvaluationJob';
import GuideLLMMetricsSummary from '~/app/components/GuideLLMMetricsSummary';

describe('GuideLLMMetricsSummary', () => {
  it('should show the measured GuideLLM metrics without unsupported fields', () => {
    const job = mockGuideLLMEvaluationJob();

    render(<GuideLLMMetricsSummary job={job} benchmarkId="quick_perf_test" benchmarkIndex={0} />);

    expect(screen.getByTestId('guidellm-metric-mean_ttft_ms')).toHaveTextContent('137.22 ms');
    expect(screen.getByTestId('guidellm-metric-mean_itl_ms')).toHaveTextContent('10.74 ms');
    expect(screen.getByTestId('guidellm-metric-requests_per_second')).toHaveTextContent('0.67');
    expect(screen.queryByText(/GPU utilization/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Performance profile details/i)).not.toBeInTheDocument();
  });

  it('should use the matching benchmark occurrence and ignore nonnumeric metrics', () => {
    const job = mockEvaluationJob({ benchmarkIds: ['quick_perf_test'], providerId: 'guidellm' });
    job.benchmarks = [
      { id: 'quick_perf_test', provider_id: 'guidellm', benchmark_index: 0 },
      { id: 'quick_perf_test', provider_id: 'guidellm', benchmark_index: 2 },
    ];
    job.results.benchmarks = [
      {
        id: 'quick_perf_test',
        provider_id: 'guidellm',
        benchmark_index: 0,
        metrics: { requests_per_second: 50 },
      },
      {
        id: 'quick_perf_test',
        provider_id: 'guidellm',
        benchmark_index: 2,
        metrics: {
          mean_ttft_ms: { successful: { mean: 45 } },
          mean_itl_ms: '12',
          requests_per_second: 0,
        },
      },
    ];

    render(<GuideLLMMetricsSummary job={job} benchmarkId="quick_perf_test" benchmarkIndex={2} />);

    expect(screen.getByTestId('guidellm-metric-requests_per_second')).toHaveTextContent('0');
    expect(screen.queryByTestId('guidellm-metric-mean_ttft_ms')).not.toBeInTheDocument();
    expect(screen.queryByTestId('guidellm-metric-mean_itl_ms')).not.toBeInTheDocument();
  });

  it('should render nothing for another provider or when no supported metrics are present', () => {
    const otherProvider = mockEvaluationJob({
      benchmarkIds: ['quick_perf_test'],
      providerId: 'lm_evaluation_harness',
      benchmarkResults: [
        {
          id: 'quick_perf_test',
          provider_id: 'lm_evaluation_harness',
          metrics: { requests_per_second: 5 },
        },
      ],
    });
    const noMetrics = mockEvaluationJob({
      benchmarkIds: ['quick_perf_test'],
      providerId: 'guidellm',
      benchmarkResults: [
        {
          id: 'quick_perf_test',
          provider_id: 'guidellm',
          metrics: { output_tokens_per_second: 15 },
        },
      ],
    });

    const { rerender } = render(
      <GuideLLMMetricsSummary
        job={otherProvider}
        benchmarkId="quick_perf_test"
        benchmarkIndex={0}
      />,
    );
    expect(screen.queryByTestId('guidellm-metrics-summary')).not.toBeInTheDocument();

    rerender(
      <GuideLLMMetricsSummary job={noMetrics} benchmarkId="quick_perf_test" benchmarkIndex={0} />,
    );
    expect(screen.queryByTestId('guidellm-metrics-summary')).not.toBeInTheDocument();
  });
});
/* eslint-enable camelcase */
