/* eslint-disable camelcase */
import '@testing-library/jest-dom';
import { render, screen, within, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useTaskExecutorError } from '@odh-dashboard/autox-core/ui/hooks';

import AutoragLeaderboard from '~/app/components/run-results/AutoragLeaderboard';
import { AutoragResultsContext } from '~/app/context/AutoragResultsContext';
import type { ComponentStageMap } from '~/app/hooks/useComponentStageMap';
import type { AutoragPattern } from '~/app/types/autoragPattern';
import type { PipelineRun } from '~/app/types';
import { RuntimeStateKF } from '~/app/types/pipeline';
import { AUTORAG_EVENTS } from '~/app/utilities/tracking';
import { resolveObjectiveReference } from '~/app/utilities/metricUtils';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

const trackEventMock = jest.fn();
const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={trackEventMock}>{children}</TrackingProvider>
);
const renderWithTracking = (ui: React.ReactElement) => render(ui, { wrapper: TrackingWrapper });

jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/hooks'),
  useTaskExecutorError: jest.fn(),
}));

const mockUseTaskExecutorError = jest.mocked(useTaskExecutorError);

beforeEach(() => {
  mockUseTaskExecutorError.mockReturnValue({ isLoading: false, isError: false });
});

// Mock empty state component
jest.mock('@odh-dashboard/autox-core/ui/components/feature', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/components/feature'),
  RunInProgress: ({ viewRunsRoute }: { viewRunsRoute: string }) => (
    <div data-testid="run-in-progress">Pipeline running, view runs at: {viewRunsRoute}</div>
  ),
}));

// Mock DragDropSort to avoid createPortal issues in jsdom
jest.mock('@patternfly/react-drag-drop', () => ({
  DragDropSort: ({ items }: { items: { id: string; content: React.ReactNode }[] }) => (
    <>
      {items.map((item) => (
        <div key={item.id}>{item.content}</div>
      ))}
    </>
  ),
  Droppable: ({ children }: { children: React.ReactNode }) => <>{children}</>,
  DraggableObject: {},
}));

// ============================================================================
// Mock Data Fixtures
// ============================================================================

const createMockPattern = (
  name: string,
  metrics: Record<string, number>,
  optimizedMetric = 'faithfulness',
): AutoragPattern => ({
  name,
  iteration: 1,
  max_combinations: 10,
  duration_seconds: 120,
  settings: {
    store_binding: {
      provider_type: 'milvus',
      collection_name: 'vs_collection0',
    },
    chunking: {
      method: 'sequential',
      chunk_size: 512,
      chunk_overlap: 50,
    },
    embedding: {
      model_id: 'text-embedding-3',
      distance_metric: 'cosine',
      embedding_params: {
        embedding_dimension: 1536,
        context_length: 8192,
        timeout: null,
        model_type: null,
        provider_id: null,
        provider_resource_id: null,
      },
    },
    retrieval: {
      method: 'simple',
      number_of_chunks: 5,
      search_mode: 'vector',
    },
    generation: {
      model_id: 'llama-3',
      context_template_text: 'Context: {context}',
      user_message_text: 'Question: {question}',
      system_message_text: 'You are a helpful assistant.',
    },
  },
  evaluation: {
    metrics: Object.entries(metrics).map(([metricName, value]) => ({
      evaluator: 'unitxt' as const,
      name: metricName,
      scores: { mean: value, ci_high: value + 0.05, ci_low: value - 0.05 },
      ...(metricName === optimizedMetric ? { optimization_metric: true as const } : {}),
    })),
  },
});

const createMockPatternWithDuplicateFaithfulness = (): AutoragPattern => {
  const pattern = createMockPattern('RAGAS pattern', { faithfulness: 0.618 });
  pattern.evaluation.metrics = pattern.evaluation.metrics.map((metric) =>
    metric.name === 'faithfulness' ? { ...metric, optimization_metric: false } : metric,
  );
  pattern.evaluation.metrics.push({
    evaluator: 'ragas',
    name: 'faithfulness',
    scores: { mean: 0.771, ci_high: 0.82, ci_low: 0.72 },
    optimization_metric: true,
  });
  return pattern;
};

// Standard RAG patterns with different metrics
const mockStandardPatterns: Record<string, AutoragPattern> = {
  'pattern-1': createMockPattern('Basic RAG', {
    faithfulness: 0.85,
    answer_correctness: 0.82,
    context_correctness: 0.88,
  }),
  'pattern-2': createMockPattern('Advanced RAG', {
    faithfulness: 0.92,
    answer_correctness: 0.89,
    context_correctness: 0.94,
  }),
  'pattern-3': createMockPattern('Hybrid RAG', {
    faithfulness: 0.88,
    answer_correctness: 0.85,
    context_correctness: 0.9,
  }),
};

const patternsOptimizedFor = (
  objectiveName: 'faithfulness' | 'answer_correctness' | 'context_correctness',
): Record<string, AutoragPattern> =>
  Object.fromEntries(
    Object.entries(mockStandardPatterns).map(([key, pattern]) => [
      key,
      {
        ...pattern,
        evaluation: {
          metrics: pattern.evaluation.metrics.map((metric) => ({
            ...metric,
            optimization_metric: metric.name === objectiveName,
          })),
        },
      },
    ]),
  );

// Patterns with additional metrics
const mockPatternsWithExtraMetrics: Record<string, AutoragPattern> = {
  'pattern-1': createMockPattern('Pattern A', {
    faithfulness: 0.9,
    answer_correctness: 0.87,
    context_correctness: 0.92,
    answer_relevancy: 0.88,
    context_precision: 0.85,
    context_recall: 0.9,
  }),
  'pattern-2': createMockPattern('Pattern B', {
    faithfulness: 0.93,
    answer_correctness: 0.91,
    context_correctness: 0.95,
    answer_relevancy: 0.92,
    context_precision: 0.89,
    context_recall: 0.93,
  }),
};

// Patterns with very small metric values (for scientific notation testing)
const mockPatternsWithSmallValues: Record<string, AutoragPattern> = {
  'pattern-1': createMockPattern('Pattern X', {
    faithfulness: 0.0000123,
    answer_correctness: 0.0000045,
  }),
};

// Patterns with missing/malformed settings (for defensive handling testing)
const mockPatternsWithMalformedSettings: Record<string, AutoragPattern> = {
  'pattern-1': {
    ...createMockPattern('Pattern with null settings', {
      faithfulness: 0.85,
    }),
    settings: null as unknown as AutoragPattern['settings'],
  },
  'pattern-2': {
    ...createMockPattern('Pattern with undefined settings', {
      faithfulness: 0.9,
    }),
    settings: undefined as unknown as AutoragPattern['settings'],
  },
  'pattern-3': {
    ...createMockPattern('Pattern with partial settings', {
      faithfulness: 0.88,
    }),
    settings: {
      store_binding: {
        provider_type: 'milvus',
        collection_name: 'vs_collection0',
      },
      chunking: null as unknown as AutoragPattern['settings']['chunking'],
      embedding: undefined as unknown as AutoragPattern['settings']['embedding'],
      retrieval: {
        method: 'simple',
        number_of_chunks: null as unknown as number,
      } as unknown as AutoragPattern['settings']['retrieval'],
      generation: {} as AutoragPattern['settings']['generation'],
    },
  },
};

type TestOptimizationMetric =
  | 'faithfulness'
  | 'answer_correctness'
  | 'context_correctness'
  | 'unitxt:faithfulness'
  | 'unitxt:answer_correctness'
  | 'ragas:faithfulness';

const qualifyTestOptimizationMetric = (optimizationMetric: TestOptimizationMetric): string => {
  if (optimizationMetric === 'faithfulness') {
    return 'unitxt:faithfulness';
  }
  if (optimizationMetric === 'answer_correctness') {
    return 'unitxt:answer_correctness';
  }
  return optimizationMetric;
};

// Helper to create mock parameters
const createMockParameters = (optimizationMetric: TestOptimizationMetric) => ({
  display_name: 'Test RAG Run',
  input_data_secret_name: 'test-secret',
  input_data_bucket_name: 'test-bucket',
  input_data_key: 'input.csv',
  test_data_secret_name: 'test-secret',
  test_data_bucket_name: 'test-bucket',
  test_data_key: 'test.csv',
  ogx_secret_name: 'ogx-secret',
  generation_models: ['llama-3'],
  embedding_models: ['text-embedding-3'],
  optimization_metric: qualifyTestOptimizationMetric(optimizationMetric),
  optimization_max_rag_patterns: 10,
});

const createMockPipelineRun = (
  state: RuntimeStateKF,
  optimizationMetric?: TestOptimizationMetric,
): PipelineRun => ({
  run_id: 'test-run-123',
  display_name: 'Test AutoRAG Run',
  state,
  created_at: '2025-01-17T00:00:00Z',
  runtime_config: optimizationMetric
    ? {
        parameters: createMockParameters(optimizationMetric),
      }
    : undefined,
});

// ============================================================================
// Test Helper Components
// ============================================================================

interface RenderWithContextOptions {
  patterns?: Record<string, AutoragPattern>;
  pipelineRun?: PipelineRun;
  pipelineRunLoading?: boolean;
  patternsLoading?: boolean;
  patternsError?: boolean;
  patternsLoadError?: Error;
  onRetryPatterns?: () => Promise<void>;
  optimizationMetric?: TestOptimizationMetric;
  namespace?: string;
  componentStageMap?: ComponentStageMap;
}

const renderWithContext = ({
  patterns = {},
  pipelineRun,
  pipelineRunLoading = false,
  patternsLoading = false,
  patternsError,
  patternsLoadError,
  onRetryPatterns,
  optimizationMetric,
  namespace = 'test-namespace',
  componentStageMap,
}: RenderWithContextOptions = {}) => {
  const finalOptimizationMetric: TestOptimizationMetric =
    optimizationMetric ??
    ((pipelineRun?.runtime_config?.parameters as Record<string, unknown> | undefined)
      ?.optimization_metric as TestOptimizationMetric | undefined) ??
    'unitxt:faithfulness';

  const contextValue = {
    pipelineRun,
    pipelineRunLoading,
    patterns,
    patternsLoading,
    patternsError,
    patternsLoadError,
    onRetryPatterns,
    parameters: createMockParameters(finalOptimizationMetric),
    optimizationMetric: resolveObjectiveReference(patterns, finalOptimizationMetric),
    componentStageMap,
  };

  return renderWithTracking(
    <MemoryRouter initialEntries={[`/autorag/${namespace}/results/test-run-123`]}>
      <Routes>
        <Route
          path="/autorag/:namespace/results/:runId"
          element={
            <AutoragResultsContext.Provider value={contextValue}>
              <AutoragLeaderboard />
            </AutoragResultsContext.Provider>
          }
        />
      </Routes>
    </MemoryRouter>,
  );
};

const showAllColumns = async () => {
  fireEvent.click(screen.getByTestId('manage-columns-button'));
  const checkboxes = screen.getAllByTestId(/^column-check-/);
  checkboxes.forEach((cb) => {
    if (!(cb as HTMLInputElement).checked) {
      fireEvent.click(cb);
    }
  });
  fireEvent.click(screen.getByText('Save'));
  await waitFor(() => expect(screen.queryByTestId('manage-columns-modal')).not.toBeInTheDocument());
};

// ============================================================================
// Utility Function Tests
// ============================================================================

describe('AutoragLeaderboard utility functions', () => {
  describe('formatMetricName', () => {
    it('should format RAG metrics correctly', async () => {
      renderWithContext({
        patterns: {
          'pattern-1': createMockPattern('Test Pattern', {
            faithfulness: 0.95,
            answer_correctness: 0.92,
            context_correctness: 0.9,
            answer_relevancy: 0.88,
            context_precision: 0.85,
            context_recall: 0.87,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Check that RAG metrics are displayed correctly (use testids since text appears multiple times)
      expect(screen.getByTestId('metric-header-faithfulness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-answer_relevancy-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_precision-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_recall-unitxt')).toBeInTheDocument();

      // For faithfulness optimization, faithfulness should be marked as optimized
      const faithfulnessHeader = screen.getByTestId('metric-header-faithfulness-unitxt');
      expect(faithfulnessHeader).toBeInTheDocument();
      expect(within(faithfulnessHeader).getByTestId('optimized-indicator')).toBeInTheDocument();
    });

    it('should convert snake_case to Title Case for custom metrics', async () => {
      renderWithContext({
        patterns: {
          'pattern-1': createMockPattern('Test Pattern', {
            custom_metric: 0.85,
            another_test_metric: 0.9,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      expect(screen.getByTestId('metric-header-custom_metric-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-another_test_metric-unitxt')).toBeInTheDocument();
    });

    it('should include the evaluator in every metric column label', () => {
      renderWithContext({
        patterns: {
          'pattern-1': createMockPattern('Test Pattern', {
            answer_correctness: 0.92,
            context_correctness: 0.9,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      expect(
        screen.getByRole('checkbox', { name: 'Answer correctness (unitxt)' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('checkbox', { name: 'Context correctness (unitxt)' }),
      ).toBeInTheDocument();
    });
  });

  describe('formatMetricValue', () => {
    it('should format normal values with 3 decimal places', () => {
      renderWithContext({
        patterns: {
          'pattern-1': createMockPattern('Test Pattern', {
            faithfulness: 0.95432,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Value should be formatted to 3 decimal places
      const metricCell = screen.getByTestId('metric-faithfulness-unitxt-1');
      expect(metricCell).toHaveTextContent('0.954');
    });

    it('should use scientific notation for very small values', () => {
      renderWithContext({
        patterns: mockPatternsWithSmallValues,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Very small values should use scientific notation
      const faithfulnessCell = screen.getByTestId('metric-faithfulness-unitxt-1');
      expect(faithfulnessCell.textContent).toMatch(/1\.230e-5|1\.23e-5/);
    });
  });
});

// ============================================================================
// Component Behavior Tests
// ============================================================================

describe('AutoragLeaderboard component', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // ========================================================================
  // Loading and Empty States
  // ========================================================================

  describe('loading states', () => {
    it('should show loading skeleton when pipelineRunLoading is true', () => {
      renderWithContext({
        pipelineRunLoading: true,
      });

      expect(screen.getByTestId('leaderboard-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show loading skeleton when patternsLoading is true', () => {
      renderWithContext({
        patternsLoading: true,
      });

      expect(screen.getByTestId('leaderboard-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show empty state with completion message when succeeded with no patterns', () => {
      renderWithContext({
        patterns: {},
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      const emptyState = screen.getByTestId('leaderboard-empty');
      expect(emptyState).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      expect(within(emptyState).getByText('No patterns produced')).toBeInTheDocument();
      // Text is split across multiple elements (spans and a button), so use toHaveTextContent
      expect(emptyState).toHaveTextContent(
        'The pipeline run completed but did not generate any patterns. Please check the pipeline configuration and logs.',
      );
      // Verify the interactive CTA link exists and navigates to the pipeline run page
      const link = within(emptyState).getByRole('link', {
        name: /pipeline configuration and logs/i,
      });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute(
        'href',
        '/develop-train/pipelines/runs/test-namespace/runs/test-run-123',
      );
    });

    it.each([
      [
        'when run failed',
        RuntimeStateKF.FAILED,
        'The pipeline run did not complete successfully. Please check the log for errors or pipeline configuration for more advanced details.',
        /pipeline configuration/i,
      ],
      [
        'when run was canceled',
        RuntimeStateKF.CANCELED,
        'The pipeline run did not complete successfully. Please check the log for errors or pipeline configuration for more advanced details.',
        /pipeline configuration/i,
      ],
      [
        'when pipelineRun is undefined',
        undefined,
        'Unable to determine pipeline run status. Please check the pipeline configuration and logs.',
        /pipeline configuration and logs/i,
      ],
      [
        'for SKIPPED state',
        RuntimeStateKF.SKIPPED,
        'The pipeline run is in an unexpected state. Please check the pipeline status and logs.',
        /pipeline status and logs/i,
      ],
      [
        'for PAUSED state',
        RuntimeStateKF.PAUSED,
        'The pipeline run is in an unexpected state. Please check the pipeline status and logs.',
        /pipeline status and logs/i,
      ],
    ])('should show empty state %s', (_testName, state, expectedMessage, linkName) => {
      renderWithContext({
        patterns: {},
        pipelineRun: state !== undefined ? createMockPipelineRun(state) : undefined,
      });

      const emptyState = screen.getByTestId('leaderboard-empty');
      expect(emptyState).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      expect(within(emptyState).getByText('No patterns produced')).toBeInTheDocument();
      expect(emptyState).toHaveTextContent(expectedMessage);

      // All non-SUCCEEDED states should NOT show the SUCCEEDED message
      if (state !== RuntimeStateKF.SUCCEEDED) {
        expect(emptyState).not.toHaveTextContent(
          'The pipeline run completed but did not generate any patterns. Please check the pipeline configuration and logs.',
        );
      }

      const link = within(emptyState).getByRole('link', { name: linkName });
      expect(link).toBeInTheDocument();
      expect(link).toHaveAttribute(
        'href',
        '/develop-train/pipelines/runs/test-namespace/runs/test-run-123',
      );
    });

    it('should open the executor log tearsheet from the failed-run message', async () => {
      const logText = '[KFP Executor ERROR]: TestDataLoaderError: bad keys in test data record';
      mockUseTaskExecutorError.mockReturnValue({ logText, isLoading: false, isError: false });
      renderWithContext({
        patterns: {},
        componentStageMap: {
          pipeline_id: 'rag-pipeline',
          description: 'RAG optimization pipeline',
          kfp_run_id: 'test-run-123',
          published_at: '2025-01-17T00:00:00Z',
          components: [
            { id: 'documents_discovery', description: '', stages: [] },
            { id: 'pattern_generation', description: '', stages: [] },
          ],
        },
        pipelineRun: {
          ...createMockPipelineRun(RuntimeStateKF.FAILED),
          run_details: {
            task_details: [
              // KFP system tasks fail alongside the run and precede the
              // component tasks in the listing — the stage map identifies
              // the step that actually failed.
              {
                task_id: 'uuid-0',
                display_name: 'documents-rag-optimization-pipeline-vtx7r',
                state: 'FAILED',
              },
              { task_id: 'uuid-1', display_name: 'documents-discovery', state: 'SUCCEEDED' },
              { task_id: 'uuid-2', display_name: 'pattern-generation', state: 'FAILED' },
            ],
          },
        },
      });

      // The log link targets the executor log of the first failed task.
      expect(mockUseTaskExecutorError).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'pattern-generation',
          rootDir: 'documents-rag-optimization-pipeline',
        }),
      );

      expect(screen.queryByTestId('executor-logs-content')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('leaderboard-failed-run-logs-link'));

      expect(screen.getByTestId('executor-logs-content')).toHaveTextContent(logText);

      fireEvent.click(screen.getByRole('button', { name: 'Close' }));

      await waitFor(() =>
        expect(screen.queryByTestId('executor-logs-content')).not.toBeInTheDocument(),
      );
    });

    it('should fall back to the first failed non-system task without a stage map', () => {
      const logText = '[KFP Executor ERROR]: stage map publisher crashed';
      mockUseTaskExecutorError.mockReturnValue({ logText, isLoading: false, isError: false });
      renderWithContext({
        patterns: {},
        pipelineRun: {
          ...createMockPipelineRun(RuntimeStateKF.FAILED),
          run_details: {
            task_details: [
              // No stage map (the publisher itself failed), so the component
              // walk is unavailable — the fallback must skip the KFP system
              // tasks via the pipeline name (the S3 rootDir).
              {
                task_id: 'uuid-0',
                display_name: 'documents-rag-optimization-pipeline-vtx7r',
                state: 'FAILED',
              },
              { task_id: 'uuid-1', display_name: 'root', state: 'FAILED' },
              { task_id: 'uuid-2', display_name: 'executor', state: 'FAILED' },
              {
                task_id: 'uuid-3',
                display_name: 'publish-component-stage-map',
                state: 'FAILED',
              },
            ],
          },
        },
      });

      expect(mockUseTaskExecutorError).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'publish-component-stage-map',
          rootDir: 'documents-rag-optimization-pipeline',
        }),
      );

      fireEvent.click(screen.getByTestId('leaderboard-failed-run-logs-link'));

      expect(screen.getByTestId('executor-logs-content')).toHaveTextContent(logText);
    });

    it('should render loading skeleton with correct structure', () => {
      renderWithContext({
        pipelineRunLoading: true,
      });

      const table = screen.getByTestId('leaderboard-loading');

      // Verify table structure exists
      expect(table).toBeInTheDocument();
      expect(table.tagName).toBe('TABLE');

      // Check for skeleton rows (5 rows expected in loading state)
      const skeletonRows = screen.getAllByRole('row');
      // Header row + 5 skeleton rows = 6 total
      expect(skeletonRows.length).toBeGreaterThanOrEqual(5);
    });
  });

  describe('error states', () => {
    it('should show error empty state when patternsError is true', () => {
      renderWithContext({
        patterns: {},
        patternsError: true,
        patternsLoadError: new Error('Failed to list RAG patterns directory'),
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      const errorState = screen.getByTestId('leaderboard-error');
      expect(errorState).toBeInTheDocument();
      expect(within(errorState).getByText('Unable to fetch RAG patterns')).toBeInTheDocument();
      expect(errorState).toHaveTextContent('An error occurred while loading pattern results.');
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show generic error message when patternsLoadError is undefined', () => {
      renderWithContext({
        patterns: {},
        patternsError: true,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      const errorState = screen.getByTestId('leaderboard-error');
      expect(errorState).toHaveTextContent('An error occurred while loading pattern results.');
    });

    it('should call onRetryPatterns when Retry button is clicked', () => {
      const mockRetry = jest.fn();

      renderWithContext({
        patterns: {},
        patternsError: true,
        patternsLoadError: new Error('S3 failure'),
        onRetryPatterns: mockRetry,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(mockRetry).toHaveBeenCalledTimes(1);
    });

    it('should display patterns after successful retry', () => {
      const mockRetry = jest.fn();

      const { rerender } = renderWithContext({
        patterns: {},
        patternsError: true,
        patternsLoadError: new Error('S3 failure'),
        onRetryPatterns: mockRetry,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      expect(screen.getByTestId('leaderboard-error')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      // Simulate successful refetch by rerendering with patterns
      const contextValue = {
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
        pipelineRunLoading: false,
        patterns: mockStandardPatterns,
        patternsLoading: false,
        patternsError: false,
        onRetryPatterns: mockRetry,
        parameters: createMockParameters('faithfulness'),
        optimizationMetric: { name: 'faithfulness', evaluator: 'unitxt' },
      };

      rerender(
        <MemoryRouter initialEntries={['/autorag/test-namespace/results/test-run-123']}>
          <Routes>
            <Route
              path="/autorag/:namespace/results/:runId"
              element={
                <AutoragResultsContext.Provider value={contextValue}>
                  <AutoragLeaderboard />
                </AutoragResultsContext.Provider>
              }
            />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.queryByTestId('leaderboard-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();
    });
  });

  describe('running pipeline state', () => {
    it('should show running state when pipeline is PENDING', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.PENDING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show running state when pipeline is RUNNING', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.RUNNING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show running state when pipeline is CANCELING', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.CANCELING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show running state with correct namespace', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.RUNNING),
        namespace: 'my-namespace',
      });

      expect(screen.getByText(/my-namespace/)).toBeInTheDocument();
    });

    it('should show table when pipeline is SUCCEEDED', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.queryByTestId('run-in-progress')).not.toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Table Structure
  // ========================================================================

  describe('table structure', () => {
    it('should render table with correct headers', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('rank-header')).toBeInTheDocument();
      expect(screen.getByTestId('pattern-name-header')).toBeInTheDocument();
    });

    it('should render one row per pattern', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('leaderboard-row-1')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-2')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-3')).toBeInTheDocument();
    });

    it('should display pattern names correctly', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByText('Basic RAG')).toBeInTheDocument();
      expect(screen.getByText('Advanced RAG')).toBeInTheDocument();
      expect(screen.getByText('Hybrid RAG')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Ranking Logic
  // ========================================================================

  describe('ranking logic', () => {
    it('should use complete backend ranks when objective order differs', () => {
      const patternsWithBackendRanks = {
        'pattern-1': { ...createMockPattern('Basic RAG', { faithfulness: 0.99 }), rank: 2 },
        'pattern-2': { ...createMockPattern('Advanced RAG', { faithfulness: 0.1 }), rank: 1 },
        'pattern-3': { ...createMockPattern('Hybrid RAG', { faithfulness: 0.5 }), rank: 3 },
      };

      renderWithContext({
        patterns: patternsWithBackendRanks,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(
        within(screen.getByTestId('leaderboard-row-1')).getByText('Advanced RAG'),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('leaderboard-row-2')).getByText('Basic RAG'),
      ).toBeInTheDocument();
    });

    it('should rank patterns by optimized metric (higher is better)', () => {
      // faithfulness: Advanced RAG (0.92) > Hybrid RAG (0.88) > Basic RAG (0.85)
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Rank 1 should be Advanced RAG (highest faithfulness: 0.92)
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('Advanced RAG')).toBeInTheDocument();

      // Rank 2 should be Hybrid RAG (faithfulness: 0.88)
      const rank2Row = screen.getByTestId('leaderboard-row-2');
      expect(within(rank2Row).getByText('Hybrid RAG')).toBeInTheDocument();

      // Rank 3 should be Basic RAG (lowest faithfulness: 0.85)
      const rank3Row = screen.getByTestId('leaderboard-row-3');
      expect(within(rank3Row).getByText('Basic RAG')).toBeInTheDocument();
    });

    it('should rank by answer_correctness when specified', () => {
      // answer_correctness: Advanced RAG (0.89) > Hybrid RAG (0.85) > Basic RAG (0.82)
      renderWithContext({
        patterns: patternsOptimizedFor('answer_correctness'),
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'answer_correctness'),
      });

      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('Advanced RAG')).toBeInTheDocument();
    });

    it('should rank by context_correctness when specified', () => {
      // context_correctness: Advanced RAG (0.94) > Hybrid RAG (0.90) > Basic RAG (0.88)
      renderWithContext({
        patterns: patternsOptimizedFor('context_correctness'),
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'context_correctness'),
      });

      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('Advanced RAG')).toBeInTheDocument();
    });

    it('should highlight top-ranked pattern', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('top-rank-label')).toBeInTheDocument();
      expect(screen.getByTestId('top-rank-label')).toHaveTextContent('1');
    });

    it('should use the selected evaluator for unflagged same-named metrics', () => {
      const selectedPattern = createMockPattern('Selected evaluator', { faithfulness: 0.6 });
      const unflaggedPattern = createMockPattern('Unflagged evaluator', { faithfulness: 0.9 });
      unflaggedPattern.evaluation.metrics[0].optimization_metric = false;
      unflaggedPattern.evaluation.metrics.push({
        evaluator: 'ragas',
        name: 'faithfulness',
        scores: { mean: 0.1, ci_high: 0.1, ci_low: 0.1 },
      });

      renderWithContext({
        patterns: { selected: selectedPattern, unflagged: unflaggedPattern },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('Unflagged evaluator')).toBeInTheDocument();
      expect(within(rank1Row).getByTestId('metric-faithfulness-unitxt-1')).toHaveTextContent(
        '0.900',
      );
    });

    it('should not highlight non-top patterns', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Only one top rank label should exist
      const topRankLabels = screen.queryAllByTestId('top-rank-label');
      expect(topRankLabels).toHaveLength(1);
    });
  });

  // ========================================================================
  // Optimized Metric Display
  // ========================================================================

  describe('optimized metric indicator', () => {
    it('should mark faithfulness as optimized when it is the optimization_metric', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const faithfulnessHeader = screen.getByTestId('metric-header-faithfulness-unitxt');
      expect(within(faithfulnessHeader).getByTestId('optimized-indicator')).toBeInTheDocument();
      expect(within(faithfulnessHeader).getByTestId('optimized-indicator')).toHaveTextContent(
        '(optimized)',
      );
    });

    it('should mark answer_correctness as optimized when specified', () => {
      renderWithContext({
        patterns: patternsOptimizedFor('answer_correctness'),
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'answer_correctness'),
      });

      const header = screen.getByTestId('metric-header-answer_correctness-unitxt');
      expect(within(header).getByTestId('optimized-indicator')).toBeInTheDocument();
    });

    it('should not mark non-optimized metrics', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      const answerCorrectnessHeader = screen.getByTestId('metric-header-answer_correctness-unitxt');
      expect(
        within(answerCorrectnessHeader).queryByTestId('optimized-indicator'),
      ).not.toBeInTheDocument();
    });

    it('qualifies duplicate metric names by evaluator and uses the flagged evaluator value', async () => {
      renderWithContext({
        patterns: { 'pattern-1': createMockPatternWithDuplicateFaithfulness() },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'ragas:faithfulness'),
      });

      const optimizedHeader = screen.getByTestId('metric-header-faithfulness-ragas');
      expect(optimizedHeader).toHaveTextContent('Faithfulness (RAGAS)');
      expect(within(optimizedHeader).getByTestId('optimized-indicator')).toBeInTheDocument();
      expect(screen.getByTestId('metric-faithfulness-ragas-1')).toHaveTextContent('0.771');

      await showAllColumns();

      expect(screen.getByText('Faithfulness (Unitxt)')).toBeInTheDocument();
      expect(screen.getByText('Faithfulness (RAGAS)')).toBeInTheDocument();
      expect(screen.getByTestId('metric-faithfulness-unitxt-1')).toHaveTextContent('0.618');
      expect(screen.getByTestId('metric-faithfulness-ragas-1')).toHaveTextContent('0.771');
    });
  });

  // ========================================================================
  // Sorting Functionality
  // ========================================================================

  describe('sorting', () => {
    it('should sort by rank in ascending order by default', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      expect(within(rows[0]).getByTestId('rank-1')).toBeInTheDocument();
      expect(within(rows[1]).getByTestId('rank-2')).toBeInTheDocument();
      expect(within(rows[2]).getByTestId('rank-3')).toBeInTheDocument();
    });

    it('should allow sorting by pattern name', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const patternNameHeader = screen.getByTestId('pattern-name-header');
      const sortButton = within(patternNameHeader).getByRole('button', { name: /Pattern name/ });

      fireEvent.click(sortButton);

      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      const firstPatternName = within(rows[0]).getByTestId(/^pattern-name-\d+$/);
      const lastPatternName = within(rows[2]).getByTestId(/^pattern-name-\d+$/);

      // After clicking, should be sorted alphabetically: Advanced RAG < Basic RAG < Hybrid RAG
      expect(firstPatternName).toHaveTextContent('Advanced RAG');
      expect(lastPatternName).toHaveTextContent('Hybrid RAG');
    });

    it('should allow sorting by metric columns', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      const answerCorrectnessHeader = screen.getByTestId('metric-header-answer_correctness-unitxt');
      const sortButton = within(answerCorrectnessHeader).getByRole('button', {
        name: /Answer correctness/,
      });

      fireEvent.click(sortButton);

      // After sorting by answer_correctness ascending, lowest should be first
      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      const firstRow = rows[0];

      // Basic RAG has lowest answer_correctness (0.82)
      expect(within(firstRow).getByText('Basic RAG')).toBeInTheDocument();
    });

    it('should toggle sort direction when clicking same column twice', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rankHeader = screen.getByTestId('rank-header');
      const sortButton = within(rankHeader).getByRole('button', { name: /Rank/ });

      // First click: descending
      fireEvent.click(sortButton);

      let rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      expect(within(rows[0]).getByTestId('rank-3')).toBeInTheDocument();

      // Second click: ascending
      fireEvent.click(sortButton);

      rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      expect(within(rows[0]).getByTestId('rank-1')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Metric Display
  // ========================================================================

  describe('metric display', () => {
    it('should keep metrics with the same name from different evaluators independent', async () => {
      const pattern = createMockPattern('Duplicate metric names', { faithfulness: 0.8 });
      pattern.evaluation.metrics.push({
        evaluator: 'custom',
        name: 'faithfulness',
        scores: { mean: 0.2, ci_high: 0.2, ci_low: 0.2 },
      });

      renderWithContext({
        patterns: { duplicate: pattern },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'answer_correctness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      expect(screen.getByRole('checkbox', { name: 'Faithfulness (Unitxt)' })).toBeInTheDocument();
      expect(
        screen.getByRole('checkbox', { name: 'Answer faithfulness (custom)' }),
      ).toBeInTheDocument();
      fireEvent.click(screen.getByText('Save'));

      await showAllColumns();

      expect(
        screen.getByRole('columnheader', { name: /Faithfulness \(Unitxt\)/i }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('columnheader', { name: /Answer faithfulness \(custom\)/i }),
      ).toBeInTheDocument();
      const row = screen.getByTestId('leaderboard-row-unranked-duplicate');
      expect(
        within(row).getByTestId('metric-faithfulness-unitxt-unranked-duplicate'),
      ).toBeInTheDocument();
      expect(
        within(row).getByTestId('metric-faithfulness-custom-unranked-duplicate'),
      ).toBeInTheDocument();
      expect(within(row).getByText('0.800')).toBeInTheDocument();
      expect(within(row).getByText('0.200')).toBeInTheDocument();
    });

    it('should mark duplicate normalized objective identities as unranked and N/A', () => {
      const pattern = createMockPattern('Ambiguous objective', { faithfulness: 0.8 });
      pattern.evaluation.metrics.push({
        evaluator: ' UNITXT ',
        name: ' Faithfulness ',
        scores: { mean: 0.2, ci_high: 0.2, ci_low: 0.2 },
      });

      renderWithContext({
        patterns: { ambiguous: pattern },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        optimizationMetric: 'faithfulness',
      });

      expect(screen.getByTestId('rank-unranked-ambiguous')).toHaveTextContent('Unranked');
      expect(screen.getByTestId('metric-faithfulness-unranked-ambiguous')).toHaveTextContent('N/A');
    });

    it('should provide definition hover help for metric headers including Answer correctness', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      const header = screen.getByTestId('metric-header-answer_correctness-unitxt');
      fireEvent.click(within(header).getByRole('button', { name: /more info/i }));
      expect(screen.getByText(/matches the expected ground-truth answers/i)).toBeInTheDocument();
    });

    it('should display all metrics for each pattern', async () => {
      renderWithContext({
        patterns: mockPatternsWithExtraMetrics,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Check that all metric headers are present (only mean values)
      expect(screen.getByTestId('metric-header-faithfulness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-answer_relevancy-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_precision-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_recall-unitxt')).toBeInTheDocument();
    });

    it('should display metric values with tooltip showing full precision', () => {
      renderWithContext({
        patterns: {
          'pattern-1': createMockPattern('Test', { faithfulness: 0.95432 }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const metricCell = screen.getByTestId('metric-faithfulness-unitxt-1');
      expect(metricCell).toHaveTextContent('0.954');

      // Tooltip should show full value
      const tooltip = within(metricCell).getByText('0.954').closest('span');
      expect(tooltip).toBeInTheDocument();
    });

    it('should display N/A for a null objective mean', () => {
      const pattern = createMockPattern('Null objective', { faithfulness: 0.9 });
      pattern.evaluation.metrics[0].scores.mean = null;

      renderWithContext({
        patterns: { pattern },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('metric-faithfulness-unitxt-unranked-pattern')).toHaveTextContent(
        'N/A',
      );
      expect(screen.getByTestId('rank-unranked-pattern')).toHaveTextContent('Unranked');
    });

    it('should keep invalid objective patterns visible and rank only valid patterns contiguously', () => {
      const invalidPattern = createMockPattern('Invalid objective', { answer_correctness: 0.99 });

      renderWithContext({
        patterns: { invalid: invalidPattern, ...mockStandardPatterns },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('leaderboard-row-unranked-invalid')).toBeInTheDocument();
      expect(screen.getByTestId('rank-unranked-invalid')).toHaveTextContent('Unranked');
      expect(screen.getByTestId('leaderboard-row-1')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-2')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-3')).toBeInTheDocument();
      expect(screen.getByTestId('invalid-objective-warning')).toBeInTheDocument();
    });

    it('should order multiple unranked patterns by record key', () => {
      const invalidPatternA = createMockPattern('Invalid objective A', {
        answer_correctness: 0.99,
      });
      const invalidPatternZ = createMockPattern('Invalid objective Z', {
        answer_correctness: 0.98,
      });

      renderWithContext({
        patterns: {
          z_invalid: invalidPatternZ,
          ...mockStandardPatterns,
          a_invalid: invalidPatternA,
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rows = screen.getAllByTestId(/^leaderboard-row-/);
      const aRow = screen
        .getByText('Invalid objective A')
        .closest('[data-testid^="leaderboard-row-"]');
      const zRow = screen
        .getByText('Invalid objective Z')
        .closest('[data-testid^="leaderboard-row-"]');
      const aIndex = rows.indexOf(aRow as HTMLElement);
      const zIndex = rows.indexOf(zRow as HTMLElement);

      expect(aRow).toBeInTheDocument();
      expect(zRow).toBeInTheDocument();
      expect(aIndex).toBeLessThan(zIndex);
    });

    it('should keep every pattern unranked when no objective score is available', () => {
      renderWithContext({
        patterns: {
          z_invalid: createMockPattern('Invalid objective Z', { answer_correctness: 0.98 }),
          a_invalid: createMockPattern('Invalid objective A', { answer_correctness: 0.99 }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('rank-unranked-a_invalid')).toHaveTextContent('Unranked');
      expect(screen.getByTestId('rank-unranked-z_invalid')).toHaveTextContent('Unranked');
      expect(screen.queryByTestId('top-rank-label')).not.toBeInTheDocument();
    });
  });

  // ========================================================================
  // Defensive Handling of Malformed Data
  // ========================================================================

  describe('defensive handling of malformed settings', () => {
    it('should handle patterns with null/undefined settings without crashing', () => {
      renderWithContext({
        patterns: mockPatternsWithMalformedSettings,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Table should render successfully
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();

      // All three patterns should be present
      expect(screen.getByTestId('leaderboard-row-1')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-2')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-3')).toBeInTheDocument();
    });

    it('should display "N/A" for missing settings fields', async () => {
      renderWithContext({
        patterns: mockPatternsWithMalformedSettings,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Check that N/A is displayed for missing settings
      // Pattern with null settings should show N/A for all fields
      const row1 = screen.getByTestId('leaderboard-row-1'); // Pattern with undefined settings (rank 1, highest faithfulness 0.90)
      expect(within(row1).getByTestId('chunking-method-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('chunking-chunk-size-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('chunking-chunk-overlap-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('retrieval-method-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('retrieval-number-of-chunks-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('retrieval-search-mode-1')).toHaveTextContent('N/A');
      expect(within(row1).getByTestId('retrieval-ranker-strategy-1')).toHaveTextContent('N/A');
      // Model names (generation + embedding) are now in the sticky "Model names" column
      expect(within(row1).getByTestId('model-name-1')).toHaveTextContent('N/A');
    });

    it('should allow sorting by settings columns with N/A values', async () => {
      renderWithContext({
        patterns: {
          ...mockPatternsWithMalformedSettings,
          'pattern-4': createMockPattern('Valid Pattern', {
            faithfulness: 0.92,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Click to sort by chunking method
      const chunkingMethodHeader = screen.getByTestId('chunking-method-header');
      const sortButton = within(chunkingMethodHeader).getByRole('button', {
        name: /Chunking method/,
      });
      fireEvent.click(sortButton);

      // Table should still render without errors
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();

      // N/A values should sort to the end
      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      const lastRow = rows[rows.length - 1];
      // Last row should have either "N/A" or a valid value, but N/A should be at the end
      // We can't guarantee the exact order, but the table should render
      expect(lastRow).toBeInTheDocument();
    });

    it('should rank patterns by metrics even when settings are malformed', () => {
      renderWithContext({
        patterns: mockPatternsWithMalformedSettings,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Ranking should be based on metrics only (faithfulness: 0.90 > 0.88 > 0.85)
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      const rank2Row = screen.getByTestId('leaderboard-row-2');
      const rank3Row = screen.getByTestId('leaderboard-row-3');

      // Rank 1: Pattern with undefined settings (faithfulness: 0.90)
      expect(within(rank1Row).getByText('Pattern with undefined settings')).toBeInTheDocument();
      expect(within(rank1Row).getByTestId('top-rank-label')).toBeInTheDocument();

      // Rank 2: Pattern with partial settings (faithfulness: 0.88)
      expect(within(rank2Row).getByText('Pattern with partial settings')).toBeInTheDocument();

      // Rank 3: Pattern with null settings (faithfulness: 0.85)
      expect(within(rank3Row).getByText('Pattern with null settings')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Actions
  // ========================================================================

  describe('row actions', () => {
    it('should render actions menu for each pattern', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      rows.forEach((row) => {
        const actionsButton = within(row).getByRole('button', { name: /kebab toggle/i });
        expect(actionsButton).toBeInTheDocument();
      });
    });

    it('should render pattern name as clickable link', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const patternLink = screen.getByTestId('pattern-link-1');
      expect(patternLink).toBeInTheDocument();
      expect(patternLink.tagName).toBe('BUTTON');
      expect(patternLink).toHaveTextContent('Advanced RAG');
    });
  });

  describe('OGX actions', () => {
    it('should not expose playground or code actions in pattern menus', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const row = screen.getByTestId('leaderboard-row-1');
      fireEvent.click(within(row).getByRole('button', { name: /kebab toggle/i }));

      expect(screen.queryByText('Try this pattern')).not.toBeInTheDocument();
      expect(screen.queryByText('View code')).not.toBeInTheDocument();
    });
  });

  // ========================================================================
  // Model Names Column
  // ========================================================================

  describe('model names column', () => {
    it('should display generation and embedding model IDs in the model names column', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Model names column shows both generation and embedding model short names
      const rank1ModelCell = screen.getByTestId('model-name-1');
      expect(rank1ModelCell).toBeInTheDocument();
      // Should display short names (last segment of model ID)
      expect(rank1ModelCell).toHaveTextContent('llama-3');
      expect(rank1ModelCell).toHaveTextContent('text-embedding-3');
    });

    it('should display N/A for missing model IDs with malformed settings', () => {
      renderWithContext({
        patterns: mockPatternsWithMalformedSettings,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Patterns with null/undefined settings should show N/A for model names
      const row1 = screen.getByTestId('leaderboard-row-1');
      const modelCell = within(row1).getByTestId('model-name-1');
      expect(modelCell).toHaveTextContent('N/A');
    });

    it('should render model name header with sort button', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const modelHeader = screen.getByTestId('model-name-header');
      expect(modelHeader).toBeInTheDocument();
      expect(within(modelHeader).getByText('Model names')).toBeInTheDocument();
      expect(within(modelHeader).getByRole('button', { name: /Model names/ })).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Settings Columns
  // ========================================================================

  describe('settings columns', () => {
    it('should display settings values for standard patterns', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Rank 1 is Advanced RAG
      const row1 = screen.getByTestId('leaderboard-row-1');
      expect(within(row1).getByTestId('retrieval-method-1')).toHaveTextContent('Simple');
      expect(within(row1).getByTestId('chunking-method-1')).toHaveTextContent('Sequential');
      expect(within(row1).getByTestId('chunking-chunk-size-1')).toHaveTextContent('512');
      expect(within(row1).getByTestId('chunking-chunk-overlap-1')).toHaveTextContent('50');
      expect(within(row1).getByTestId('retrieval-number-of-chunks-1')).toHaveTextContent('5');
      expect(within(row1).getByTestId('retrieval-search-mode-1')).toHaveTextContent('Vector');
    });

    it('should render settings column headers', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      expect(screen.getByTestId('retrieval-method-header')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-chunk-size-header')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-chunk-overlap-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-number-of-chunks-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-search-mode-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-ranker-strategy-header')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Manage Columns
  // ========================================================================

  describe('manage columns', () => {
    it('should render manage columns button', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const button = screen.getByTestId('manage-columns-button');
      expect(button).toBeInTheDocument();
      expect(button).toHaveTextContent('Manage columns');
    });

    it('should open column management modal when button is clicked', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      // Modal should be open
      expect(
        screen.getByText(/Selected categories will be displayed in the table/),
      ).toBeInTheDocument();
      // All columns should have checkboxes
      expect(screen.getByTestId('column-check-rank')).toBeInTheDocument();
      expect(screen.getByTestId('column-check-pattern')).toBeInTheDocument();
      expect(screen.getByTestId('column-check-modelNames')).toBeInTheDocument();
      expect(screen.getByTestId('column-check-optimized-metric')).toBeInTheDocument();
    });

    it('should allow toggling non-sticky metric columns', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Verify non-optimized metric headers exist before hiding
      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-context_correctness-unitxt')).toBeInTheDocument();

      // Open modal and uncheck answer_correctness
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const checkbox = screen.getByTestId('column-check-metric---unitxt---answer_correctness--');
      expect(checkbox).not.toBeDisabled();
      fireEvent.click(checkbox);
      fireEvent.click(screen.getByText('Save'));

      // answer_correctness header and cells should be hidden
      expect(
        screen.queryByTestId('metric-header-answer_correctness-unitxt'),
      ).not.toBeInTheDocument();
      // context_correctness should still be visible
      expect(screen.getByTestId('metric-header-context_correctness-unitxt')).toBeInTheDocument();
    });

    it('should allow toggling settings columns', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Verify settings column exists
      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();

      // Hide chunking method column
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const checkbox = screen.getByTestId('column-check-chunkingMethod');
      expect(checkbox).not.toBeDisabled();
      fireEvent.click(checkbox);
      fireEvent.click(screen.getByText('Save'));

      // Chunking method should be hidden
      expect(screen.queryByTestId('chunking-method-header')).not.toBeInTheDocument();
      // Other settings columns should still be visible
      expect(screen.getByTestId('retrieval-method-header')).toBeInTheDocument();
    });

    it('should hide data cells when column is hidden', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Verify data cell exists
      expect(screen.getByTestId('chunking-method-1')).toBeInTheDocument();

      // Hide chunking method
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-chunkingMethod'));
      fireEvent.click(screen.getByText('Save'));

      // Data cells should also be hidden
      expect(screen.queryByTestId('chunking-method-1')).not.toBeInTheDocument();
    });

    it('should not change columns when modal is cancelled', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();

      // Open modal, uncheck, then cancel
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric---unitxt---answer_correctness--'));
      fireEvent.click(screen.getByText('Cancel'));

      // Column should still be visible
      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();
    });

    it('should allow toggling the optimized metric column', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('metric-header-faithfulness-unitxt')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const optimizedCheckbox = screen.getByTestId('column-check-optimized-metric');
      expect(optimizedCheckbox).not.toBeDisabled();
      fireEvent.click(optimizedCheckbox);
      fireEvent.click(screen.getByText('Save'));

      expect(screen.queryByTestId('metric-header-faithfulness-unitxt')).not.toBeInTheDocument();
    });

    describe('AutoRAG Results Column Toggled tracking', () => {
      it('should fire with the mapped metric name when hiding a non-optimized metric column', async () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });
        await showAllColumns();
        trackEventMock.mockClear();

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-metric---unitxt---answer_correctness--'));
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED, {
          columnName: 'answerCorrectness',
          isVisible: false,
        });
      });

      it('should fire with the settings column id when hiding a settings column', async () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });
        await showAllColumns();
        trackEventMock.mockClear();

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-chunkingMethod'));
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED, {
          columnName: 'chunkingMethod',
          isVisible: false,
        });
      });

      it('should fire with the mapped metric name when hiding the sticky optimized metric column', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-optimized-metric'));
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED, {
          columnName: 'answerFaithfulness',
          isVisible: false,
        });
      });

      it('should fire with isVisible: true when showing a hidden column', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-metric---unitxt---answer_correctness--'));
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED, {
          columnName: 'answerCorrectness',
          isVisible: true,
        });
      });

      it('should not fire when the modal is cancelled', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-optimized-metric'));
        fireEvent.click(screen.getByText('Cancel'));

        expect(trackEventMock).not.toHaveBeenCalledWith(
          AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED,
          expect.anything(),
        );
      });

      it('should not fire when a column is toggled back to its originally applied state before saving', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        const checkbox = screen.getByTestId('column-check-optimized-metric');
        fireEvent.click(checkbox);
        fireEvent.click(checkbox);
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).not.toHaveBeenCalledWith(
          AUTORAG_EVENTS.RESULTS_COLUMN_TOGGLED,
          expect.anything(),
        );
      });
    });

    describe('AutoRAG Leaderboard Preset Applied tracking', () => {
      it('should fire with the mapped presetType when a preset is selected', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });
        trackEventMock.mockClear();

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('organize-by-toggle'));
        fireEvent.click(screen.getByText('Optimization metrics and chunking'));

        expect(trackEventMock).toHaveBeenCalledTimes(1);
        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.LEADERBOARD_PRESET_APPLIED, {
          presetType: 'optimizationMetricsAndChunking',
        });
      });

      it('should fire on selection even if the modal is subsequently cancelled', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });
        trackEventMock.mockClear();

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('organize-by-toggle'));
        fireEvent.click(screen.getByText('Full configuration'));
        fireEvent.click(screen.getByText('Cancel'));

        expect(trackEventMock).toHaveBeenCalledTimes(1);
        expect(trackEventMock).toHaveBeenCalledWith(AUTORAG_EVENTS.LEADERBOARD_PRESET_APPLIED, {
          presetType: 'fullConfiguration',
        });
      });

      it('should not fire when the modal is opened but no preset is selected', () => {
        renderWithContext({
          patterns: mockStandardPatterns,
          pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
        });
        trackEventMock.mockClear();

        fireEvent.click(screen.getByTestId('manage-columns-button'));
        fireEvent.click(screen.getByTestId('column-check-optimized-metric'));
        fireEvent.click(screen.getByText('Save'));

        expect(trackEventMock).not.toHaveBeenCalledWith(
          AUTORAG_EVENTS.LEADERBOARD_PRESET_APPLIED,
          expect.anything(),
        );
      });
    });

    it('should display column count in toolbar', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const countText = screen.getByTestId('columns-selected-count');
      expect(countText).toHaveTextContent(/8\/\d+ columns selected/);
    });

    it('should default to the key configuration columns visible', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      expect(screen.getByTestId('rank-header')).toBeInTheDocument();
      expect(screen.getByTestId('pattern-name-header')).toBeInTheDocument();
      expect(screen.getByTestId('model-name-header')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-faithfulness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-method-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-search-mode-header')).toBeInTheDocument();
      expect(screen.getByTestId('retrieval-ranker-strategy-header')).toBeInTheDocument();
      expect(
        screen.queryByTestId('metric-header-answer_correctness-unitxt'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('metric-header-context_correctness-unitxt'),
      ).not.toBeInTheDocument();
    });

    it('should reset to default visibility and order when reset button is clicked', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      expect(screen.getByTestId('rank-header')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-faithfulness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();
      expect(
        screen.queryByTestId('metric-header-answer_correctness-unitxt'),
      ).not.toBeInTheDocument();
    });

    it('should show organize-by presets in the modal', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      const toggle = screen.getByTestId('organize-by-toggle');
      expect(toggle).toBeInTheDocument();
      expect(toggle).toHaveTextContent('None selected');

      fireEvent.click(toggle);
      expect(screen.getByText('Optimization metrics')).toBeInTheDocument();
      expect(screen.getByText('Optimization metrics and chunking')).toBeInTheDocument();
      expect(screen.getByText('Full configuration')).toBeInTheDocument();
    });

    it('should apply preset selection when a preset is chosen', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('organize-by-toggle'));
      fireEvent.click(screen.getByText('Optimization metrics and chunking'));
      fireEvent.click(screen.getByText('Save'));

      expect(screen.getByTestId('metric-header-answer_correctness-unitxt')).toBeInTheDocument();
      expect(screen.getByTestId('chunking-method-header')).toBeInTheDocument();
      expect(screen.queryByTestId('retrieval-method-header')).not.toBeInTheDocument();
    });

    it('should auto-detect Full configuration preset when all columns are checked', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      // Check all columns
      const checkboxes = screen.getAllByTestId(/^column-check-/);
      checkboxes.forEach((cb) => {
        if (!(cb as HTMLInputElement).checked) {
          fireEvent.click(cb);
        }
      });

      const toggle = screen.getByTestId('organize-by-toggle');
      expect(toggle).toHaveTextContent('Full configuration');
    });

    it('should reset sort when a sorted column is hidden', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Sort by answer_correctness
      const header = screen.getByTestId('metric-header-answer_correctness-unitxt');
      fireEvent.click(within(header).getByRole('button', { name: /Answer correctness/ }));

      // Now hide that column
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric---unitxt---answer_correctness--'));
      fireEvent.click(screen.getByText('Save'));

      // Table should still render (sort reset to rank)
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();
      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      expect(within(rows[0]).getByTestId('rank-1')).toBeInTheDocument();
    });

    it('should not have sticky columns on the left side', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      const rankHeader = screen.getByTestId('rank-header');
      expect(rankHeader).not.toHaveClass('pf-m-sticky-column');

      const patternHeader = screen.getByTestId('pattern-name-header');
      expect(patternHeader).not.toHaveClass('pf-m-sticky-column');
    });

    it('should persist column order after save', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Use a preset to get a known set of visible columns in default order
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('organize-by-toggle'));
      fireEvent.click(screen.getByText('Optimization metrics and chunking'));
      fireEvent.click(screen.getByText('Save'));

      // Verify the table headers are in the expected default order
      const headers = screen.getAllByTestId(
        /^(rank-header|pattern-name-header|model-name-header|metric-header-|chunking-method-header|chunking-chunk-size-header|chunking-chunk-overlap-header)/,
      );
      const headerIds = headers.map((h) => h.getAttribute('data-testid'));

      expect(headerIds).toEqual([
        'rank-header',
        'pattern-name-header',
        'model-name-header',
        `metric-header-faithfulness-unitxt`,
        'metric-header-answer_correctness-unitxt',
        'metric-header-context_correctness-unitxt',
        'chunking-method-header',
        'chunking-chunk-size-header',
        'chunking-chunk-overlap-header',
      ]);
    });

    it('should reset column order (not just visibility) when reset is clicked', async () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });
      await showAllColumns();

      // Verify all columns are visible — capture original header order
      const originalHeaders = screen.getAllByTestId(
        /^(rank-header|pattern-name-header|model-name-header|metric-header-.+|chunking-.+-header|retrieval-.+-header)$/,
      );
      const originalOrder = originalHeaders.map((h) => h.getAttribute('data-testid'));

      // Open modal, select a preset (resets to default order), then save
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('organize-by-toggle'));
      fireEvent.click(screen.getByTestId('organize-by-option-Full configuration'));
      fireEvent.click(screen.getByText('Save'));

      // Headers should still be in the same default order
      const headersAfterPreset = screen.getAllByTestId(
        /^(rank-header|pattern-name-header|model-name-header|metric-header-.+|chunking-.+-header|retrieval-.+-header)$/,
      );
      const orderAfterPreset = headersAfterPreset.map((h) => h.getAttribute('data-testid'));
      expect(orderAfterPreset).toEqual(originalOrder);

      // Now reset to default — should restore default visibility and order
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      const headersAfterReset = screen.getAllByTestId(
        /^(rank-header|pattern-name-header|model-name-header|metric-header-.+|chunking-.+-header|retrieval-.+-header)$/,
      );
      const orderAfterReset = headersAfterReset.map((h) => h.getAttribute('data-testid'));
      expect(orderAfterReset).toEqual([
        'rank-header',
        'pattern-name-header',
        'model-name-header',
        'metric-header-faithfulness-unitxt',
        'chunking-method-header',
        'retrieval-method-header',
        'retrieval-search-mode-header',
        'retrieval-ranker-strategy-header',
      ]);
    });

    it('should discard dirty state when modal is cancelled and reopened', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      // Open modal and uncheck rank
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const rankCheckbox = screen.getByTestId('column-check-rank');
      expect((rankCheckbox as HTMLInputElement).checked).toBe(true);
      fireEvent.click(rankCheckbox);
      expect((rankCheckbox as HTMLInputElement).checked).toBe(false);

      // Cancel
      fireEvent.click(screen.getByText('Cancel'));

      // Reopen — rank should be checked again (dirty state discarded)
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const rankCheckboxAfterReopen = screen.getByTestId('column-check-rank');
      expect((rankCheckboxAfterReopen as HTMLInputElement).checked).toBe(true);
    });

    it('should disable save button when no changes are made', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const saveButton = screen.getByRole('button', { name: 'Save' });
      expect(saveButton).toBeDisabled();
    });

    it('should enable save button after toggling a column', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

      fireEvent.click(screen.getByTestId('column-check-metric---unitxt---answer_correctness--'));
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    it('should disable save button when all columns are unchecked', () => {
      renderWithContext({
        patterns: mockStandardPatterns,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'faithfulness'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      // Uncheck all currently checked columns
      const checkboxes = screen.getAllByTestId(/^column-check-/);
      checkboxes.forEach((cb) => {
        if ((cb as HTMLInputElement).checked) {
          fireEvent.click(cb);
        }
      });

      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  });
});
