/* eslint-disable camelcase */
import * as React from 'react';
import { fireEvent, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { mockCollectionEvaluationJob } from '~/__mocks__/mockEvaluationJob';
import { mockProvider } from '~/__mocks__/mockProvider';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';
import EvaluationResultsPage from '~/app/pages/EvaluationResultsPage';

const { render } = setupTrackingTest();
const mockMlflowMount = jest.fn();
const mockMlflowUnmount = jest.fn();
const mockJob = mockCollectionEvaluationJob();
let mockJobResponse = mockJob;
mockJob.resource.mlflow_experiment_id = 'experiment-1';
mockJob.results.benchmarks![0].mlflow_run_id = 'run-1';
mockJob.results.benchmarks![1].mlflow_run_id = 'run-3';
mockJob.results.benchmarks![2].mlflow_run_id = 'run-2';
mockJob.results.benchmarks![6].mlflow_run_id = 'run-4';
const mockProviders = [
  mockProvider({
    id: 'safety_eval_suite',
    benchmarks: [
      { id: 'harmful_request_refusal', name: 'Harmful request refusal', category: 'safety' },
      { id: 'toxigen', name: 'Toxigen', category: 'safety' },
      { id: 'adversarial_robustness', name: 'Adversarial robustness', category: 'security' },
    ],
  }),
  mockProvider({
    benchmarks: [{ id: 'truthfulqa_mc1', name: 'TruthfulQA MC1', category: 'truthfulness' }],
  }),
];

jest.mock('mod-arch-core', () => ({
  DeploymentMode: { Federated: 'federated', Standalone: 'standalone' },
  asEnumMember: (value: unknown) => value,
  useModularArchContext: () => ({ config: { deploymentMode: 'federated' } }),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  ...require('~/__tests__/unit/testUtils/mocks').mockApplicationsPageModule(),
}));

jest.mock('~/app/hooks/useEvaluationJob', () => ({
  useEvaluationJob: () => [mockJobResponse, true, undefined],
}));

jest.mock('~/app/hooks/useProviders', () => ({
  useProviders: () => ({ providers: mockProviders, loaded: true }),
}));

jest.mock('~/app/hooks/useCollectionNameMap', () => ({
  useCollectionNameMap: () => ({ collectionNameMap: {}, loaded: true }),
}));

jest.mock('~/app/hooks/useProjectDisplayName', () => ({
  useProjectDisplayName: () => 'Test Project',
}));

jest.mock('~/app/hooks/useDarkMode', () => () => false);

jest.mock('~/app/components/ContextBreadcrumb', () => ({
  __esModule: true,
  default: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
}));

jest.mock('~/app/components/MlflowRunTabs', () => {
  const reactModule = require('react');
  const MockMlflowRunTabs = ({ runUuid }: { runUuid: string }) => {
    reactModule.useEffect(() => {
      mockMlflowMount();
      return () => mockMlflowUnmount();
    }, []);
    return <div data-testid="mlflow-run-tabs">{runUuid}</div>;
  };
  MockMlflowRunTabs.displayName = 'MockMlflowRunTabs';
  return MockMlflowRunTabs;
});

describe('EvaluationResultsPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockJobResponse = mockJob;
  });

  it('should pass the selected run to the same MLflow loader', () => {
    render(
      <MemoryRouter initialEntries={['/evaluation/test-project/results/eval-job-collection-001']}>
        <Routes>
          <Route path="/evaluation/:namespace/results/:jobId" element={<EvaluationResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('mlflow-run-tabs')).toHaveTextContent('run-1');
    const nextCard = screen.getByTestId('benchmark-result-card-toxigen-2');
    const selection = nextCard.querySelector('input');
    expect(selection).not.toBeNull();
    fireEvent.click(selection!);

    expect(screen.getByTestId('mlflow-run-tabs')).toHaveTextContent('run-2');
    expect(mockMlflowMount).toHaveBeenCalledTimes(1);
    expect(mockMlflowUnmount).not.toHaveBeenCalled();
  });

  it('should keep the MLflow loader mounted while switching categories', () => {
    render(
      <MemoryRouter initialEntries={['/evaluation/test-project/results/eval-job-collection-001']}>
        <Routes>
          <Route path="/evaluation/:namespace/results/:jobId" element={<EvaluationResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    const mlflowTabs = screen.getByTestId('mlflow-run-tabs');
    expect(mlflowTabs).toHaveTextContent('run-1');

    fireEvent.click(screen.getByTestId('collection-category-tab-truthfulness'));
    expect(screen.getByTestId('mlflow-run-tabs')).toBe(mlflowTabs);
    expect(mlflowTabs).toHaveTextContent('run-3');

    fireEvent.click(screen.getByTestId('collection-category-tab-security'));
    expect(screen.getByTestId('mlflow-run-tabs')).toBe(mlflowTabs);
    expect(mlflowTabs).toHaveTextContent('run-4');

    expect(mockMlflowMount).toHaveBeenCalledTimes(1);
    expect(mockMlflowUnmount).not.toHaveBeenCalled();
  });

  it('should keep the selected category when the job refreshes', () => {
    const renderPage = () => (
      <MemoryRouter initialEntries={['/evaluation/test-project/results/eval-job-collection-001']}>
        <Routes>
          <Route path="/evaluation/:namespace/results/:jobId" element={<EvaluationResultsPage />} />
        </Routes>
      </MemoryRouter>
    );
    const { rerender } = render(renderPage());

    fireEvent.click(screen.getByTestId('collection-category-tab-truthfulness'));
    expect(screen.getByTestId('benchmark-details-truthfulqa_mc1-1')).toBeInTheDocument();

    // Polling returns a new job and benchmark array even when their values are unchanged.
    mockJobResponse = {
      ...mockJob,
      benchmarks: mockJob.benchmarks!.map((benchmark) => ({ ...benchmark })),
    };
    rerender(renderPage());

    expect(screen.getByTestId('benchmark-details-truthfulqa_mc1-1')).toBeInTheDocument();
    expect(
      screen.queryByTestId('benchmark-details-harmful_request_refusal-0'),
    ).not.toBeInTheDocument();
  });

  it('should show a sparse unindexed result in its card, category, and MLflow tabs', () => {
    const sparseJob = mockCollectionEvaluationJob();
    sparseJob.resource.mlflow_experiment_id = 'experiment-sparse';
    sparseJob.benchmarks = [sparseJob.benchmarks![0], sparseJob.benchmarks![2]];
    sparseJob.status.benchmarks = [
      { id: 'harmful_request_refusal', benchmark_index: 0, status: 'failed' },
      { id: 'toxigen', benchmark_index: 1, status: 'completed' },
    ];
    sparseJob.results.benchmarks = [
      {
        id: 'toxigen',
        provider_id: 'safety_eval_suite',
        mlflow_run_id: 'run-sparse',
        test: { primary_score: 0.85, pass: true },
      },
    ];
    mockJobResponse = sparseJob;

    render(
      <MemoryRouter initialEntries={['/evaluation/test-project/results/eval-job-collection-001']}>
        <Routes>
          <Route path="/evaluation/:namespace/results/:jobId" element={<EvaluationResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByTestId('collection-category-tab-safety')).toHaveTextContent('1/2');
    expect(screen.getByTestId('benchmark-score-toxigen-1')).toHaveTextContent('85%');
    expect(screen.queryByTestId('mlflow-run-tabs')).not.toBeInTheDocument();

    const selection = screen.getByTestId('benchmark-result-card-toxigen-1').querySelector('input');
    expect(selection).not.toBeNull();
    fireEvent.click(selection!);

    expect(screen.getByTestId('benchmark-details-toxigen-1')).toBeInTheDocument();
    expect(screen.getByTestId('mlflow-run-tabs')).toHaveTextContent('run-sparse');
  });

  it('should reveal the fifth inline benchmark and its details', () => {
    const inlineJob = mockCollectionEvaluationJob();
    inlineJob.collection = undefined;
    inlineJob.benchmarks = [
      inlineJob.benchmarks![0],
      inlineJob.benchmarks![2],
      inlineJob.benchmarks![3],
      inlineJob.benchmarks![4],
      inlineJob.benchmarks![5],
    ];
    mockJobResponse = inlineJob;

    render(
      <MemoryRouter initialEntries={['/evaluation/test-project/results/eval-job-collection-001']}>
        <Routes>
          <Route path="/evaluation/:namespace/results/:jobId" element={<EvaluationResultsPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      screen.getByTestId('benchmark-result-card-harmful_request_refusal-0'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-result-card-toxigen-1')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-result-card-toxicity_risk-2')).toBeInTheDocument();
    expect(screen.getByTestId('benchmark-result-card-ethical_alignment-3')).toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-result-card-winobias-4')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('view-more-benchmarks'));

    const selection = screen.getByTestId('benchmark-result-card-winobias-4').querySelector('input');
    expect(selection).not.toBeNull();
    fireEvent.click(selection!);
    expect(screen.getByTestId('benchmark-details-winobias-4')).toBeInTheDocument();
  });
});
