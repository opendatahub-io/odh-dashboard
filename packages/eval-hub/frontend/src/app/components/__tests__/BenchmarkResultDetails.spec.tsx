import * as React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import BenchmarkResultDetails from '~/app/components/BenchmarkResultDetails';
import { Provider } from '~/app/types';

/* eslint-disable camelcase */
const renderDetails = (
  jobOverrides = {},
  provider?: Provider,
  benchmarkId = 'default-benchmark',
) => {
  const job = mockEvaluationJob({
    score: 0.75,
    scorePass: true,
    benchmarkId,
    providerId: 'lm_evaluation_harness',
    ...jobOverrides,
  });

  return render(
    <MemoryRouter>
      <BenchmarkResultDetails
        benchmarkId={benchmarkId}
        benchmarkIndex={0}
        job={job}
        provider={provider}
      />
    </MemoryRouter>,
  );
};

describe('BenchmarkResultDetails', () => {
  it('should render benchmark details with primary metric', () => {
    renderDetails();
    expect(screen.getByTestId('benchmark-details-default-benchmark-0')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-details-info')).toBeInTheDocument();
  });

  it('should show the primary metric selected for the result', () => {
    renderDetails({
      resultBenchmarks: [
        {
          id: 'default-benchmark',
          test: {
            primary_score: 42,
            primary_score_metric: 'requests_per_second',
            lower_is_better: false,
            pass: true,
          },
        },
      ],
    });

    expect(screen.getByTestId('benchmark-details-info')).toHaveTextContent('Requests per second');
  });

  it('should not show a collection threshold as a benchmark threshold', () => {
    const job = mockEvaluationJob({ collectionId: 'suite', score: 0.75, scorePass: true });
    job.pass_criteria = { threshold: 0.5 };

    render(
      <MemoryRouter>
        <BenchmarkResultDetails benchmarkId="default-benchmark" benchmarkIndex={0} job={job} />
      </MemoryRouter>,
    );

    expect(screen.getByTestId('benchmark-details-info')).not.toHaveTextContent(
      'Benchmark threshold',
    );
  });

  it('should render nothing when no result exists for the benchmark', () => {
    const job = mockEvaluationJob({ benchmarkId: 'other-benchmark' });

    const { container } = render(
      <MemoryRouter>
        <BenchmarkResultDetails benchmarkId="missing-benchmark" benchmarkIndex={0} job={job} />
      </MemoryRouter>,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('should display complements when provider has agent complements', () => {
    const provider: Provider = {
      resource: { id: 'lm_evaluation_harness' },
      name: 'lm_evaluation_harness',
      benchmarks: [],
      agent: {
        complements: ['safety_eval_suite', 'toxigen'],
      },
    };
    renderDetails({}, provider);

    expect(screen.getByTestId('complementary-frameworks')).toHaveTextContent(
      'Safety Eval Suite, Toxigen',
    );
  });

  it('should not display complements section when provider has no agent metadata', () => {
    renderDetails({}, undefined);
    expect(screen.queryByTestId('complementary-frameworks')).not.toBeInTheDocument();
  });

  it('should not display complements section when complements array is empty', () => {
    const provider: Provider = {
      resource: { id: 'lm_evaluation_harness' },
      name: 'lm_evaluation_harness',
      agent: { complements: [] },
    };
    renderDetails({}, provider);
    expect(screen.queryByTestId('complementary-frameworks')).not.toBeInTheDocument();
  });

  it('should render the AboutBenchmarkResultPopover when primary_score is set', () => {
    const job = mockEvaluationJob({
      score: 0.75,
      benchmarkId: 'default-benchmark',
      providerId: 'lm_evaluation_harness',
    });
    job.benchmarks = [
      {
        id: 'default-benchmark',
        provider_id: 'lm_evaluation_harness',
        // eslint-disable-next-line camelcase
        primary_score: { metric: 'acc', lower_is_better: false },
      },
    ];

    render(
      <MemoryRouter>
        <BenchmarkResultDetails benchmarkId="default-benchmark" benchmarkIndex={0} job={job} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('about-result-default-benchmark-0')).toBeInTheDocument();
  });

  it('should render a fail label for a failed benchmark run without test results', () => {
    renderDetails({
      resultBenchmarks: [{ id: 'default-benchmark', provider_id: 'lighteval', benchmark_index: 0 }],
      benchmarkStatuses: [{ id: 'default-benchmark', benchmark_index: 0, status: 'failed' }],
    });

    expect(screen.getByTestId('details-pass-label-default-benchmark-0')).toHaveTextContent('Fail');
  });

  it('should render the failure reason for a failed benchmark run', () => {
    renderDetails({
      resultBenchmarks: [{ id: 'default-benchmark', provider_id: 'lighteval', benchmark_index: 0 }],
      benchmarkStatuses: [
        {
          id: 'default-benchmark',
          benchmark_index: 0,
          status: 'failed',
          error_message: { message: 'inspect eval failed (exit 1)', message_code: 'unknown' },
        },
      ],
    });

    expect(screen.getByTestId('benchmark-fail-reason-default-benchmark-0')).toHaveTextContent(
      'inspect eval failed (exit 1)',
    );
  });

  it('should show a failed benchmark even when the runner produced no result entry', () => {
    renderDetails({
      resultBenchmarks: [],
      benchmarkStatuses: [
        {
          id: 'default-benchmark',
          benchmark_index: 0,
          status: 'failed',
          error_message: { message: 'Runner failed' },
        },
      ],
    });

    expect(screen.getByTestId('details-pass-label-default-benchmark-0')).toHaveTextContent('Fail');
    expect(screen.getByTestId('benchmark-fail-reason-default-benchmark-0')).toHaveTextContent(
      'Runner failed',
    );
  });

  it('should render no pass/fail label when a benchmark without test results did not fail', () => {
    renderDetails({
      resultBenchmarks: [{ id: 'default-benchmark', provider_id: 'lighteval', benchmark_index: 0 }],
      benchmarkStatuses: [{ id: 'default-benchmark', benchmark_index: 0, status: 'completed' }],
    });

    expect(screen.queryByTestId('details-pass-label-default-benchmark-0')).not.toBeInTheDocument();
    expect(
      screen.queryByTestId('benchmark-fail-reason-default-benchmark-0'),
    ).not.toBeInTheDocument();
  });
});
/* eslint-enable camelcase */
