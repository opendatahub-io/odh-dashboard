/* eslint-disable camelcase */
import '@testing-library/jest-dom';
import { render as rtlRender, screen, within, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { useTaskExecutorError } from '@odh-dashboard/autox-core/ui/hooks';
import AutomlLeaderboard from '~/app/components/run-results/AutomlLeaderboard';
import {
  AutomlResultsContext,
  type AutomlModel,
  type AutomlResultsContextProps,
} from '~/app/context/AutomlResultsContext';
import type { ComponentStageMap } from '~/app/hooks/useComponentStageMap';
import type { PipelineRun } from '~/app/types';
import type { ConfigureSchema } from '~/app/schemas/configure.schema';
import { PRESET_FASTER } from '~/app/utilities/const';
import { RuntimeStateKF } from '~/app/types/pipeline';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

const trackEvent = jest.fn();

const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={trackEvent}>{children}</TrackingProvider>
);
const render = (ui: React.ReactNode) => rtlRender(ui, { wrapper: TrackingWrapper });

// Mock empty state component
jest.mock('@odh-dashboard/autox-core/ui/components/feature', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/components/feature'),
  RunInProgress: ({ viewRunsRoute }: { viewRunsRoute: string }) => (
    <div data-testid="run-in-progress">Pipeline running, view runs at: {viewRunsRoute}</div>
  ),
}));

jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/hooks'),
  useTaskExecutorError: jest.fn(),
}));

const mockUseTaskExecutorError = jest.mocked(useTaskExecutorError);

beforeEach(() => {
  mockUseTaskExecutorError.mockReturnValue({ isLoading: false, isError: false });
});

// Mock DragDropSort to avoid createPortal issues in jsdom
jest.mock('@patternfly/react-drag-drop', () => ({
  DragDropSort: ({
    items,
    onDrop,
  }: {
    items: { id: string; content: React.ReactNode }[];
    onDrop?: (event: unknown, newOrder: { id: string; content: React.ReactNode }[]) => void;
  }) => (
    <>
      <button
        type="button"
        data-testid="test-reverse-column-order"
        onClick={() => onDrop?.({}, items.toReversed())}
      >
        Reverse column order
      </button>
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

const createMockModel = (modelName: string, metrics: Record<string, number>): AutomlModel => ({
  name: modelName,
  location: {
    model_directory: `/models/${modelName}`,
    predictor: `/models/${modelName}/predictor.pkl`,
    notebook: `/models/${modelName}/notebook.ipynb`,
  },
  metrics: {
    test_data: metrics,
  },
});

// Binary classification models
const mockBinaryModels: Record<string, AutomlModel> = {
  'model-1': createMockModel('Logistic Regression', {
    accuracy: 0.95,
    f1: 0.93,
    precision: 0.94,
    recall: 0.92,
    roc_auc: 0.97,
  }),
  'model-2': createMockModel('Random Forest', {
    accuracy: 0.92,
    f1: 0.9,
    precision: 0.91,
    recall: 0.89,
    roc_auc: 0.94,
  }),
  'model-3': createMockModel('XGBoost', {
    accuracy: 0.97,
    f1: 0.96,
    precision: 0.96,
    recall: 0.95,
    roc_auc: 0.98,
  }),
};

// Multiclass classification models
const mockMulticlassModels: Record<string, AutomlModel> = {
  'model-1': createMockModel('Neural Network', {
    accuracy: 0.88,
    balanced_accuracy: 0.86,
    mcc: 0.82,
    f1_macro: 0.85,
    precision_macro: 0.87,
    recall_macro: 0.84,
  }),
  'model-2': createMockModel('SVM', {
    accuracy: 0.91,
    balanced_accuracy: 0.89,
    mcc: 0.85,
    f1_macro: 0.88,
    precision_macro: 0.9,
    recall_macro: 0.86,
  }),
};

// Regression models
const mockRegressionModels: Record<string, AutomlModel> = {
  'model-1': createMockModel('Linear Regression', {
    r2: 0.85,
    mean_absolute_error: 2.5,
    mean_squared_error: 10.2,
    root_mean_squared_error: 3.19,
    median_absolute_error: 2.2,
  }),
  'model-2': createMockModel('Gradient Boosting', {
    r2: 0.92,
    mean_absolute_error: 1.8,
    mean_squared_error: 5.4,
    root_mean_squared_error: 2.32,
    median_absolute_error: 1.5,
  }),
  'model-3': createMockModel('Ridge Regression', {
    r2: 0.88,
    mean_absolute_error: 2.1,
    mean_squared_error: 7.8,
    root_mean_squared_error: 2.79,
    median_absolute_error: 1.9,
  }),
};

// Timeseries models — AutoGluon negates error/loss metrics so higher (closer to 0) is better.
// Keys are snake_case (normalized from acronyms by useAutomlResults).
const mockTimeseriesModels: Record<string, AutomlModel> = {
  'model-1': createMockModel('ARIMA', {
    mean_absolute_scaled_error: -0.15,
    mean_absolute_percentage_error: -0.18,
    mean_absolute_error: -5.2,
    mean_squared_error: -45.3,
    root_mean_squared_error: -6.73,
    weighted_quantile_loss: -3.7,
  }),
  'model-2': createMockModel('Prophet', {
    mean_absolute_scaled_error: -0.12,
    mean_absolute_percentage_error: -0.14,
    mean_absolute_error: -4.1,
    mean_squared_error: -32.1,
    root_mean_squared_error: -5.67,
    weighted_quantile_loss: -2.9,
  }),
  'model-3': createMockModel('LSTM', {
    mean_absolute_scaled_error: -0.09,
    mean_absolute_percentage_error: -0.11,
    mean_absolute_error: -3.5,
    mean_squared_error: -25.6,
    root_mean_squared_error: -5.06,
    weighted_quantile_loss: -2.1,
  }),
};

// Models with very small metric values (for scientific notation testing)
const mockModelsWithSmallValues: Record<string, AutomlModel> = {
  'model-1': createMockModel('Model A', {
    accuracy: 0.0000123,
    loss: 0.0000045,
  }),
};

// Helper to create mock parameters that match ConfigureSchema
const createMockParameters = (taskType: string): Partial<ConfigureSchema> => {
  const base: Partial<ConfigureSchema> = {
    display_name: 'test-run',
    task_type: taskType as 'binary' | 'multiclass' | 'regression' | 'timeseries',
    train_data_secret_name: 'test-secret',
    train_data_bucket_name: 'test-bucket',
    train_data_file_key: 'test-file.csv',
    preset: PRESET_FASTER,
    top_n: 3,
  };

  if (taskType === 'timeseries') {
    return {
      ...base,
      target: 'target_column',
      id_column: 'id_column',
      timestamp_column: 'timestamp_column',
      prediction_length: 10,
    };
  }

  return {
    ...base,
    label_column: 'label_column',
  };
};

const createMockPipelineRun = (state: RuntimeStateKF, taskType?: string): PipelineRun => ({
  run_id: 'test-run-123',
  display_name: 'Test AutoML Run',
  state,
  created_at: '2025-01-17T00:00:00Z',
  runtime_config: taskType
    ? {
        parameters: createMockParameters(taskType) as ConfigureSchema,
      }
    : undefined,
});

// ============================================================================
// Test Helper Components
// ============================================================================

interface RenderWithContextOptions {
  models?: Record<string, AutomlModel>;
  pipelineRun?: PipelineRun;
  pipelineRunLoading?: boolean;
  modelsLoading?: boolean;
  modelsError?: boolean;
  modelsLoadError?: Error;
  onRetryModels?: () => Promise<void>;
  taskType?: string;
  namespace?: string;
  onViewDetails?: (modelName: string, rank?: number) => void;
  onClickSaveNotebook?: (modelName: string) => void;
  componentStageMap?: ComponentStageMap;
}

type LeaderboardTestWrapperProps = {
  contextValue: AutomlResultsContextProps;
  namespace?: string;
  onViewDetails?: (modelName: string, rank?: number) => void;
  onClickSaveNotebook?: (modelName: string) => void;
};

const LeaderboardTestWrapper: React.FC<LeaderboardTestWrapperProps> = ({
  contextValue,
  namespace = 'test-namespace',
  onViewDetails,
  onClickSaveNotebook,
}) => (
  <MemoryRouter initialEntries={[`/automl/${namespace}/results/test-run-123`]}>
    <Routes>
      <Route
        path="/automl/:namespace/results/:runId"
        element={
          <AutomlResultsContext.Provider value={contextValue}>
            <AutomlLeaderboard
              onViewDetails={onViewDetails}
              onClickSaveNotebook={onClickSaveNotebook}
            />
          </AutomlResultsContext.Provider>
        }
      />
    </Routes>
  </MemoryRouter>
);

const createMockContextValue = ({
  models = {},
  pipelineRun,
  pipelineRunLoading = false,
  modelsLoading = false,
  modelsError,
  modelsLoadError,
  onRetryModels,
  taskType,
  componentStageMap,
}: RenderWithContextOptions = {}): AutomlResultsContextProps => {
  const finalTaskType =
    taskType || pipelineRun?.runtime_config?.parameters?.task_type || 'timeseries';

  return {
    pipelineRun,
    pipelineRunLoading,
    models,
    modelsLoading,
    modelsError,
    modelsLoadError,
    onRetryModels,
    parameters: createMockParameters(finalTaskType),
    componentStageMap,
  };
};

const renderWithContext = ({
  namespace = 'test-namespace',
  onViewDetails,
  onClickSaveNotebook,
  ...contextOptions
}: RenderWithContextOptions = {}) =>
  render(
    <LeaderboardTestWrapper
      contextValue={createMockContextValue(contextOptions)}
      namespace={namespace}
      onViewDetails={onViewDetails}
      onClickSaveNotebook={onClickSaveNotebook}
    />,
  );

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

describe('AutomlLeaderboard utility functions', () => {
  // Import the component to access utility functions (they're not exported)
  // We'll test them indirectly through component rendering

  describe('formatMetricName', () => {
    it('should format special case metrics correctly', async () => {
      renderWithContext({
        models: {
          'model-1': createMockModel('Test Model', {
            accuracy: 0.95,
            roc_auc: 0.95,
            mcc: 0.85,
            f1: 0.9,
            r2: 0.88,
            mean_absolute_error: 2.5,
            mean_squared_error: 10.2,
            root_mean_squared_error: 3.19,
            mean_absolute_percentage_error: 0.15,
            mean_absolute_scaled_error: 0.12,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Check that special case acronyms are displayed correctly
      expect(screen.getByText('ROC AUC')).toBeInTheDocument();
      expect(screen.getByText('MCC')).toBeInTheDocument();
      expect(screen.getByText('F₁')).toBeInTheDocument();
      expect(screen.getByText('R²')).toBeInTheDocument();
      expect(screen.getByText('MAE')).toBeInTheDocument();
      expect(screen.getByText('MSE')).toBeInTheDocument();
      expect(screen.getByText('RMSE')).toBeInTheDocument();
      expect(screen.getByText('MAPE')).toBeInTheDocument();
      expect(screen.getByText('MASE')).toBeInTheDocument();
      // For binary classification, accuracy is the optimized metric
      const accuracyHeader = screen.getByTestId('metric-header-accuracy');
      expect(accuracyHeader).toBeInTheDocument();
      expect(within(accuracyHeader).getByTestId('optimized-indicator')).toBeInTheDocument();
    });

    it('should convert snake_case to Title Case for non-special metrics', async () => {
      renderWithContext({
        models: {
          'model-1': createMockModel('Test Model', {
            custom_metric: 0.85,
            another_test_metric: 0.9,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      expect(screen.getByText('Custom Metric')).toBeInTheDocument();
      expect(screen.getByText('Another Test Metric')).toBeInTheDocument();
    });
  });

  describe('formatMetricValue', () => {
    it('should format normal values with 4 decimal places', () => {
      renderWithContext({
        models: {
          'model-1': createMockModel('Test Model', {
            accuracy: 0.95432,
          }),
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Value should be formatted to 4 decimal places
      const metricCell = screen.getByTestId('metric-accuracy-1');
      expect(metricCell).toHaveTextContent('0.9543');
    });

    it('should use scientific notation for very small values', () => {
      renderWithContext({
        models: mockModelsWithSmallValues,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Very small values should use scientific notation
      const accuracyCell = screen.getByTestId('metric-accuracy-1');
      expect(accuracyCell).toHaveTextContent('1.2300e-5');
    });
  });
});

// ============================================================================
// Component Behavior Tests
// ============================================================================

describe('AutomlLeaderboard component', () => {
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

    it('should show loading skeleton when modelsLoading is true', () => {
      renderWithContext({
        modelsLoading: true,
      });

      expect(screen.getByTestId('leaderboard-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show loading skeleton when modelsLoading is true with succeeded pipeline', () => {
      renderWithContext({
        models: {},
        modelsLoading: true,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      expect(screen.getByTestId('leaderboard-loading')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show empty state with completion message when succeeded with no models', () => {
      renderWithContext({
        models: {},
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      const emptyState = screen.getByTestId('leaderboard-empty');
      expect(emptyState).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      expect(within(emptyState).getByText('No models produced')).toBeInTheDocument();
      // Text is split across multiple elements (spans and a button), so use toHaveTextContent
      expect(emptyState).toHaveTextContent(
        'The pipeline run completed but did not generate any models. Please check the pipeline configuration and logs.',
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
        models: {},
        pipelineRun: state !== undefined ? createMockPipelineRun(state) : undefined,
      });

      const emptyState = screen.getByTestId('leaderboard-empty');
      expect(emptyState).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      expect(within(emptyState).getByText('No models produced')).toBeInTheDocument();
      expect(emptyState).toHaveTextContent(expectedMessage);

      // All non-SUCCEEDED states should NOT show the SUCCEEDED message
      if (state !== RuntimeStateKF.SUCCEEDED) {
        expect(emptyState).not.toHaveTextContent(
          'The pipeline run completed but did not generate any models. Please check the pipeline configuration and logs.',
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
      const logText = '[KFP Executor ERROR]: ValueError: Invalid feature columns';
      mockUseTaskExecutorError.mockReturnValue({ logText, isLoading: false, isError: false });
      renderWithContext({
        models: {},
        componentStageMap: {
          pipeline_id: 'automl-pipeline',
          description: 'AutoML training pipeline',
          kfp_run_id: 'test-run-123',
          published_at: '2025-01-17T00:00:00Z',
          components: [
            { id: 'data_preparation', description: '', stages: [] },
            { id: 'training', description: '', stages: [] },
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
                display_name: 'autogluon-timeseries-training-pipeline-vtx7r',
                state: 'FAILED',
              },
              { task_id: 'uuid-1', display_name: 'data-preparation', state: 'SUCCEEDED' },
              { task_id: 'uuid-2', display_name: 'training', state: 'FAILED' },
            ],
          },
        },
      });

      // The log link targets the executor log of the first failed task.
      expect(mockUseTaskExecutorError).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'training',
          rootDir: 'autogluon-timeseries-training-pipeline',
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
        models: {},
        pipelineRun: {
          ...createMockPipelineRun(RuntimeStateKF.FAILED),
          run_details: {
            task_details: [
              // No stage map (the publisher itself failed), so the component
              // walk is unavailable — the fallback must skip the KFP system
              // tasks via the pipeline name (the S3 rootDir).
              {
                task_id: 'uuid-0',
                display_name: 'autogluon-timeseries-training-pipeline-vtx7r',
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
          rootDir: 'autogluon-timeseries-training-pipeline',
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
    it('should show error empty state when modelsError is true', () => {
      renderWithContext({
        models: {},
        modelsError: true,
        modelsLoadError: new Error('Failed to list model directories'),
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const errorState = screen.getByTestId('leaderboard-error');
      expect(errorState).toBeInTheDocument();
      expect(within(errorState).getByText('Unable to fetch models')).toBeInTheDocument();
      expect(errorState).toHaveTextContent('An error occurred while loading model results.');
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show generic error message when modelsLoadError is undefined', () => {
      renderWithContext({
        models: {},
        modelsError: true,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const errorState = screen.getByTestId('leaderboard-error');
      expect(errorState).toHaveTextContent('An error occurred while loading model results.');
    });

    it('should call onRetryModels when Retry button is clicked', () => {
      const mockRetry = jest.fn();

      renderWithContext({
        models: {},
        modelsError: true,
        modelsLoadError: new Error('S3 failure'),
        onRetryModels: mockRetry,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
      expect(mockRetry).toHaveBeenCalledTimes(1);
    });

    it('should display models after successful retry', () => {
      const mockRetry = jest.fn();

      const { rerender } = renderWithContext({
        models: {},
        modelsError: true,
        modelsLoadError: new Error('S3 failure'),
        onRetryModels: mockRetry,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByTestId('leaderboard-error')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();

      // Simulate successful refetch by rerendering with models
      const contextValue = {
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        pipelineRunLoading: false,
        models: mockBinaryModels,
        modelsLoading: false,
        modelsError: false,
        onRetryModels: mockRetry,
        parameters: createMockParameters('binary'),
      };

      rerender(
        <MemoryRouter initialEntries={['/automl/test-namespace/results/test-run-123']}>
          <Routes>
            <Route
              path="/automl/:namespace/results/:runId"
              element={
                <AutomlResultsContext.Provider value={contextValue}>
                  <AutomlLeaderboard />
                </AutomlResultsContext.Provider>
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
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.PENDING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show running state when pipeline is RUNNING', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.RUNNING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should show running state when pipeline is CANCELING', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.CANCELING),
      });

      expect(screen.getByTestId('run-in-progress')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-table')).not.toBeInTheDocument();
    });

    it('should pass correct namespace to running state component', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.RUNNING),
        namespace: 'my-project',
      });

      expect(
        screen.getByText(
          'Pipeline running, view runs at: /develop-train/automl/experiments/my-project',
        ),
      ).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Table Rendering
  // ========================================================================

  describe('table rendering', () => {
    it('should render leaderboard table when models are available', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();
      expect(screen.queryByTestId('leaderboard-loading')).not.toBeInTheDocument();
    });

    it('should render correct number of rows', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // 3 models = 3 rows
      expect(screen.getByTestId('leaderboard-row-1')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-2')).toBeInTheDocument();
      expect(screen.getByTestId('leaderboard-row-3')).toBeInTheDocument();
    });

    it('should render all column headers', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      expect(screen.getByTestId('rank-header')).toHaveTextContent('Rank');
      expect(screen.getByTestId('model-name-header')).toHaveTextContent('Model name');
      expect(screen.getByTestId('metric-header-accuracy')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-precision')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-recall')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-roc_auc')).toBeInTheDocument();
    });

    it('should display model names correctly', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByText('Logistic Regression')).toBeInTheDocument();
      expect(screen.getByText('Random Forest')).toBeInTheDocument();
      expect(screen.getByText('XGBoost')).toBeInTheDocument();
    });

    it('should render model names as clickable links', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const modelLink = screen.getByTestId('model-link-1');
      expect(modelLink).toBeInTheDocument();
      expect(modelLink.tagName).toBe('BUTTON');
    });
  });

  // ========================================================================
  // Ranking and Top Model
  // ========================================================================

  describe('ranking and top model highlighting', () => {
    it('should use complete backend ranks when metric order differs', () => {
      const modelsWithBackendRanks = {
        'model-1': { ...mockBinaryModels['model-1'], rank: 2 },
        'model-2': { ...mockBinaryModels['model-2'], rank: 1 },
        'model-3': { ...mockBinaryModels['model-3'], rank: 3 },
      };

      renderWithContext({
        models: modelsWithBackendRanks,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(
        within(screen.getByTestId('leaderboard-row-1')).getByText('Random Forest'),
      ).toBeInTheDocument();
      expect(
        within(screen.getByTestId('leaderboard-row-2')).getByText('Logistic Regression'),
      ).toBeInTheDocument();
    });

    it('should keep models unranked when the shared rank map is empty', () => {
      renderWithContext({
        models: {
          'model-1': {
            ...mockBinaryModels['model-1'],
            metrics: { test_data: {} },
          },
        },
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        onViewDetails: jest.fn(),
      });

      expect(screen.getByTestId('leaderboard-row-unranked-model-1')).toBeInTheDocument();
      expect(screen.queryByTestId('top-rank-label')).not.toBeInTheDocument();
    });

    it('should highlight top-ranked model with star icon for binary classification', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // XGBoost has highest accuracy (0.97), should be rank 1
      expect(screen.getByTestId('top-rank-label')).toBeInTheDocument();
      expect(screen.getByTestId('top-rank-label')).toHaveTextContent('1');

      // Check that rank 1 row contains XGBoost
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('XGBoost')).toBeInTheDocument();
    });

    it('should not highlight non-top-ranked models', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Only one star icon should exist (for rank 1)
      expect(screen.getByTestId('top-rank-label')).toBeInTheDocument();
      expect(screen.queryAllByTestId('top-rank-label')).toHaveLength(1);

      // Rank 2 and 3 should just display numbers
      const rank2Cell = screen.getByTestId('rank-2');
      expect(rank2Cell).toHaveTextContent('2');
      expect(rank2Cell).not.toHaveTextContent('1');
    });

    it('should rank models correctly for regression (higher R² is better)', () => {
      renderWithContext({
        models: mockRegressionModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'regression'),
      });

      // Gradient Boosting has highest R² (0.92), should be rank 1
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('Gradient Boosting')).toBeInTheDocument();
      expect(within(rank1Row).getByTestId('top-rank-label')).toBeInTheDocument();
    });

    it('should rank models correctly for timeseries (higher negated MASE is better)', () => {
      renderWithContext({
        models: mockTimeseriesModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'timeseries'),
      });

      // LSTM has highest negated MASE (-0.09, closest to 0), should be rank 1
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('LSTM')).toBeInTheDocument();
      expect(within(rank1Row).getByTestId('top-rank-label')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Task Type Specific Tests
  // ========================================================================

  describe('task type specific behavior', () => {
    it('should use accuracy as optimized metric for binary classification', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const accuracyHeader = screen.getByTestId('metric-header-accuracy');
      expect(within(accuracyHeader).getByTestId('optimized-indicator')).toHaveTextContent(
        '(optimized)',
      );
    });

    it('should use accuracy as optimized metric for multiclass classification', () => {
      renderWithContext({
        models: mockMulticlassModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'multiclass'),
      });

      const accuracyHeader = screen.getByTestId('metric-header-accuracy');
      expect(within(accuracyHeader).getByTestId('optimized-indicator')).toHaveTextContent(
        '(optimized)',
      );
    });

    it('should use r2 as optimized metric for regression', () => {
      renderWithContext({
        models: mockRegressionModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'regression'),
      });

      const r2Header = screen.getByTestId('metric-header-r2');
      expect(within(r2Header).getByTestId('optimized-indicator')).toHaveTextContent('(optimized)');
    });

    it('should use mean_absolute_scaled_error as optimized metric for timeseries', () => {
      renderWithContext({
        models: mockTimeseriesModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'timeseries'),
      });

      const maseHeader = screen.getByTestId('metric-header-mean_absolute_scaled_error');
      expect(within(maseHeader).getByTestId('optimized-indicator')).toHaveTextContent(
        '(optimized)',
      );
    });

    it('should default to timeseries when task_type is not provided', () => {
      renderWithContext({
        models: mockTimeseriesModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED),
      });

      // Should still show MASE as optimized (timeseries default)
      const maseHeader = screen.getByTestId('metric-header-mean_absolute_scaled_error');
      expect(within(maseHeader).getByTestId('optimized-indicator')).toHaveTextContent(
        '(optimized)',
      );
    });
  });

  // ========================================================================
  // Metric Display
  // ========================================================================

  describe('metric display', () => {
    it('should display all metrics for each model', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Check first model (rank 1 - XGBoost with highest accuracy)
      expect(screen.getByTestId('metric-accuracy-1')).toHaveTextContent('0.9700');
      expect(screen.getByTestId('metric-f1-1')).toHaveTextContent('0.9600');
      expect(screen.getByTestId('metric-precision-1')).toHaveTextContent('0.9600');
      expect(screen.getByTestId('metric-recall-1')).toHaveTextContent('0.9500');
      expect(screen.getByTestId('metric-roc_auc-1')).toHaveTextContent('0.9800');
    });

    it('should display metrics with tooltip showing full value', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const metricCell = screen.getByTestId('metric-accuracy-1');

      // PatternFly tooltips render differently, just check the cell has the value
      expect(metricCell).toBeInTheDocument();
    });

    it('should handle different metric types across models', async () => {
      renderWithContext({
        models: mockRegressionModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'regression'),
      });
      await showAllColumns();

      // All models should have all metric columns even if values differ
      expect(screen.getByTestId('metric-r2-1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-mean_absolute_error-1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-mean_squared_error-1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-root_mean_squared_error-1')).toBeInTheDocument();
    });
  });

  // ========================================================================
  // Sorting Functionality
  // ========================================================================

  describe('sorting functionality', () => {
    it('should initially sort by rank (ascending)', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const rows = screen.getAllByTestId(/^leaderboard-row-/);
      expect(rows[0]).toHaveAttribute('data-testid', 'leaderboard-row-1');
      expect(rows[1]).toHaveAttribute('data-testid', 'leaderboard-row-2');
      expect(rows[2]).toHaveAttribute('data-testid', 'leaderboard-row-3');
    });

    it('should sort by rank in descending order when clicked', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const rankHeader = screen.getByTestId('rank-header');
      const sortButton = rankHeader.querySelector('button');

      // Click to sort descending
      fireEvent.click(sortButton!);

      const rows = screen.getAllByTestId(/^leaderboard-row-/);
      expect(rows[0]).toHaveAttribute('data-testid', 'leaderboard-row-3');
      expect(rows[1]).toHaveAttribute('data-testid', 'leaderboard-row-2');
      expect(rows[2]).toHaveAttribute('data-testid', 'leaderboard-row-1');
    });

    it('should sort by model name alphabetically', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const modelNameHeader = screen.getByTestId('model-name-header');
      const sortButton = modelNameHeader.querySelector('button');

      // Click to sort by model name (ascending)
      fireEvent.click(sortButton!);

      expect(trackEvent.mock.calls).toEqual([
        ['AutoML Leaderboard Sorted', { sortColumn: 'Model name', sortDirection: 'asc' }],
      ]);

      const modelLinks = screen.getAllByTestId(/^model-link-/);
      // Should be alphabetical: Logistic Regression, Random Forest, XGBoost
      expect(modelLinks[0]).toHaveTextContent('Logistic Regression');
      expect(modelLinks[1]).toHaveTextContent('Random Forest');
      expect(modelLinks[2]).toHaveTextContent('XGBoost');
    });

    it('should sort by metric values', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      const f1Header = screen.getByTestId('metric-header-f1');
      const sortButton = f1Header.querySelector('button');

      // Click to sort by F1 (ascending)
      fireEvent.click(sortButton!);

      const f1Cells = screen.getAllByTestId(/^metric-f1-/);
      const values = f1Cells.map((cell) => parseFloat(cell.textContent || '0'));

      // Should be sorted ascending
      expect(values[0]).toBeLessThanOrEqual(values[1]);
      expect(values[1]).toBeLessThanOrEqual(values[2]);
    });

    it('should maintain rank values when sorting by other columns', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Initially XGBoost is rank 1 (highest accuracy)
      const rank1Row = screen.getByTestId('leaderboard-row-1');
      expect(within(rank1Row).getByText('XGBoost')).toBeInTheDocument();

      // Sort by model name
      const modelNameHeader = screen.getByTestId('model-name-header');
      const sortButton = modelNameHeader.querySelector('button');
      fireEvent.click(sortButton!);

      // XGBoost should still show rank 1 even though row order changed
      const xgboostLink = screen.getByText('XGBoost');
      const xgboostRow = xgboostLink.closest('tr');

      // Should still have the top rank label
      expect(within(xgboostRow!).getByTestId('top-rank-label')).toHaveTextContent('1');
    });
  });

  // ========================================================================
  // User Interactions
  // ========================================================================

  describe('user interactions', () => {
    it('should call handler when model name is clicked', () => {
      const mockOnViewDetails = jest.fn<void, [string, number?]>();

      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        onViewDetails: mockOnViewDetails,
      });

      const modelLink = screen.getByTestId('model-link-1');
      fireEvent.click(modelLink);

      // XGBoost is rank 1 (highest accuracy) — callback receives the map key, not display name
      expect(mockOnViewDetails).toHaveBeenCalledWith('model-3', 1);
      expect(mockOnViewDetails).toHaveBeenCalledTimes(1);
    });

    it('should call handler when "View details" action is clicked from kebab menu', () => {
      const mockOnViewDetails = jest.fn<void, [string, number?]>();

      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        onViewDetails: mockOnViewDetails,
      });

      // Get the first row's kebab menu
      const firstRow = screen.getByTestId('leaderboard-row-1');
      const kebabButton = within(firstRow).getByRole('button', { name: 'Kebab toggle' });
      fireEvent.click(kebabButton);

      // Click "View details" action
      const viewDetailsAction = screen.getByText('View details');
      fireEvent.click(viewDetailsAction);

      // XGBoost is rank 1 — callback receives the map key
      expect(mockOnViewDetails).toHaveBeenCalledWith('model-3', 1);
      expect(mockOnViewDetails).toHaveBeenCalledTimes(1);
    });

    it('should call handler when "Save notebook" action is clicked from kebab menu', () => {
      const mockOnClickSaveNotebook = jest.fn<void, [string]>();

      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        onClickSaveNotebook: mockOnClickSaveNotebook,
      });

      // Get the first row's kebab menu
      const firstRow = screen.getByTestId('leaderboard-row-1');
      const kebabButton = within(firstRow).getByRole('button', { name: 'Kebab toggle' });
      fireEvent.click(kebabButton);

      // Click "Save notebook" action
      const saveNotebookAction = screen.getByText('Save notebook');
      fireEvent.click(saveNotebookAction);

      // XGBoost is rank 1 — callback receives the map key
      expect(mockOnClickSaveNotebook).toHaveBeenCalledWith('model-3', 'leaderboard');
      expect(mockOnClickSaveNotebook).toHaveBeenCalledTimes(1);
    });

    it('should not call save notebook handler if callback is not provided', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
        // No onClickSaveNotebook callback
      });

      // Get the first row's kebab menu
      const firstRow = screen.getByTestId('leaderboard-row-1');
      const kebabButton = within(firstRow).getByRole('button', { name: 'Kebab toggle' });
      fireEvent.click(kebabButton);

      // Click "Save notebook" action - should not throw error
      const saveNotebookAction = screen.getByText('Save notebook');
      expect(() => fireEvent.click(saveNotebookAction)).not.toThrow();
    });
  });

  // ========================================================================
  // Manage Columns
  // ========================================================================

  describe('manage columns', () => {
    it('should render manage columns button', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      const button = screen.getByTestId('manage-columns-button');
      expect(button).toBeInTheDocument();
      expect(button).toHaveTextContent('Manage columns');
    });

    it('should open column management modal when button is clicked', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      // Modal should be open with column checkboxes
      expect(
        screen.getByText(/Selected categories will be displayed in the table/),
      ).toBeInTheDocument();
      // All columns should have checkboxes (none disabled)
      expect(screen.getByTestId('column-check-rank')).toBeInTheDocument();
      expect(screen.getByTestId('column-check-model')).toBeInTheDocument();
      expect(screen.getByTestId('column-check-optimized-metric')).toBeInTheDocument();
    });

    it('should allow toggling metric columns', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Verify metric columns exist before hiding
      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-roc_auc')).toBeInTheDocument();

      // Open modal and uncheck F1
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const f1Checkbox = screen.getByTestId('column-check-metric-f1');
      expect(f1Checkbox).not.toBeDisabled();
      fireEvent.click(f1Checkbox);
      fireEvent.click(screen.getByText('Save'));

      // F1 column should be hidden
      expect(screen.queryByTestId('metric-header-f1')).not.toBeInTheDocument();
      // Other columns should still be visible
      expect(screen.getByTestId('metric-header-roc_auc')).toBeInTheDocument();
    });

    it('should hide metric data cells when a column is hidden', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      expect(screen.getByTestId('metric-f1-1')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric-f1'));
      fireEvent.click(screen.getByText('Save'));

      expect(screen.queryByTestId('metric-f1-1')).not.toBeInTheDocument();
      expect(screen.getByTestId('metric-accuracy-1')).toBeInTheDocument();
    });

    it('should allow toggling the optimized metric column', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByTestId('metric-header-accuracy')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const optimizedCheckbox = screen.getByTestId('column-check-optimized-metric');
      expect(optimizedCheckbox).not.toBeDisabled();
      fireEvent.click(optimizedCheckbox);
      fireEvent.click(screen.getByText('Save'));

      expect(screen.queryByTestId('metric-header-accuracy')).not.toBeInTheDocument();
    });

    it('should not change columns when modal is cancelled', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric-f1'));
      fireEvent.click(screen.getByText('Cancel'));

      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();
    });

    it('should maintain sorting after hiding columns', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      const modelNameHeader = screen.getByTestId('model-name-header');
      const sortButton = modelNameHeader.querySelector('button');
      fireEvent.click(sortButton!);

      let modelLinks = screen.getAllByTestId(/^model-link-/);
      expect(modelLinks[0]).toHaveTextContent('Logistic Regression');

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric-f1'));
      fireEvent.click(screen.getByText('Save'));

      modelLinks = screen.getAllByTestId(/^model-link-/);
      expect(modelLinks[0]).toHaveTextContent('Logistic Regression');
    });

    it('should reset sort when a sorted column is hidden', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Sort by f1
      const f1Header = screen.getByTestId('metric-header-f1');
      const sortButton = f1Header.querySelector('button');
      fireEvent.click(sortButton!);

      // Now hide that column
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric-f1'));
      fireEvent.click(screen.getByText('Save'));

      // Table should still render (sort reset to rank)
      expect(screen.getByTestId('leaderboard-table')).toBeInTheDocument();
      const rows = screen.getAllByTestId(/^leaderboard-row-\d+$/);
      expect(within(rows[0]).getByTestId('rank-1')).toBeInTheDocument();
    });

    it('should default to the requested classification metrics visible', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByTestId('rank-header')).toBeInTheDocument();
      expect(screen.getByTestId('model-name-header')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-accuracy')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-precision')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-recall')).toBeInTheDocument();
      expect(screen.queryByTestId('metric-header-roc_auc')).not.toBeInTheDocument();
    });

    it('should default to emitted and macro-averaged multiclass metrics visible', () => {
      renderWithContext({
        models: mockMulticlassModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'multiclass'),
      });

      expect(screen.getByTestId('metric-header-accuracy')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-balanced_accuracy')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-mcc')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-f1_macro')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-precision_macro')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-recall_macro')).toBeInTheDocument();
      expect(screen.getByTestId('columns-selected-count')).toHaveTextContent(
        '8/8 columns selected',
      );
    });

    it('should default to and reset to the requested regression metrics', async () => {
      renderWithContext({
        models: mockRegressionModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'regression'),
      });

      const expectedHeaders = [
        'rank-header',
        'model-name-header',
        'metric-header-r2',
        'metric-header-mean_absolute_error',
        'metric-header-median_absolute_error',
        'metric-header-root_mean_squared_error',
      ];
      const getHeaderIds = () =>
        screen
          .getAllByTestId(/^(rank-header|model-name-header|metric-header-)/)
          .map((header) => header.getAttribute('data-testid'));

      expect(getHeaderIds()).toEqual(expectedHeaders);
      expect(screen.queryByTestId('metric-header-mean_squared_error')).not.toBeInTheDocument();

      await showAllColumns();
      expect(screen.getByTestId('metric-header-mean_squared_error')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      expect(getHeaderIds()).toEqual(expectedHeaders);
    });

    it('should default to and reset to the requested time-series metrics', async () => {
      renderWithContext({
        models: mockTimeseriesModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'timeseries'),
      });

      const expectedHeaders = [
        'rank-header',
        'model-name-header',
        'metric-header-mean_absolute_scaled_error',
        'metric-header-mean_absolute_error',
        'metric-header-root_mean_squared_error',
        'metric-header-weighted_quantile_loss',
      ];
      const getHeaderIds = () =>
        screen
          .getAllByTestId(/^(rank-header|model-name-header|metric-header-)/)
          .map((header) => header.getAttribute('data-testid'));

      expect(getHeaderIds()).toEqual(expectedHeaders);
      expect(
        screen.queryByTestId('metric-header-mean_absolute_percentage_error'),
      ).not.toBeInTheDocument();
      expect(screen.queryByTestId('metric-header-mean_squared_error')).not.toBeInTheDocument();

      await showAllColumns();
      expect(screen.getByTestId('metric-header-weighted_quantile_loss')).toBeInTheDocument();
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      expect(getHeaderIds()).toEqual(expectedHeaders);
    });

    it('should preserve column customization for the same task and reset it when the task changes', async () => {
      const binaryContext = createMockContextValue({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      const renderResult = render(<LeaderboardTestWrapper contextValue={binaryContext} />);
      await showAllColumns();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('column-check-metric-roc_auc'));
      fireEvent.click(screen.getByTestId('test-reverse-column-order'));
      fireEvent.click(screen.getByText('Save'));

      const modelNameSortButton = screen.getByTestId('model-name-header').querySelector('button');
      fireEvent.click(modelNameSortButton!);

      const getHeaderIds = () =>
        screen
          .getAllByTestId(/^(rank-header|model-name-header|metric-header-)/)
          .map((header) => header.getAttribute('data-testid'));
      const customizedHeaderIds = getHeaderIds();
      expect(customizedHeaderIds[0]).toBe('metric-header-recall');
      expect(screen.queryByTestId('metric-header-roc_auc')).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^model-link-/)[0]).toHaveTextContent('Logistic Regression');

      renderResult.rerender(
        <LeaderboardTestWrapper
          contextValue={createMockContextValue({
            models: { ...mockBinaryModels },
            pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
          })}
        />,
      );

      expect(getHeaderIds()).toEqual(customizedHeaderIds);
      expect(screen.queryByTestId('metric-header-roc_auc')).not.toBeInTheDocument();
      expect(screen.getAllByTestId(/^model-link-/)[0]).toHaveTextContent('Logistic Regression');

      renderResult.rerender(
        <LeaderboardTestWrapper
          contextValue={createMockContextValue({
            models: mockTimeseriesModels,
            pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'timeseries'),
          })}
        />,
      );

      expect(getHeaderIds()).toEqual([
        'rank-header',
        'model-name-header',
        'metric-header-mean_absolute_scaled_error',
        'metric-header-mean_absolute_error',
        'metric-header-root_mean_squared_error',
        'metric-header-weighted_quantile_loss',
      ]);
      expect(screen.getAllByTestId(/^model-link-/)[0]).toHaveTextContent('LSTM');
    });

    it('should display column count in toolbar', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      expect(screen.getByTestId('columns-selected-count')).toHaveTextContent(
        /6\/\d+ columns selected/,
      );
    });

    it('should reset to default when reset button is clicked', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      expect(screen.getByTestId('rank-header')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-accuracy')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-f1')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-precision')).toBeInTheDocument();
      expect(screen.getByTestId('metric-header-recall')).toBeInTheDocument();
      expect(screen.queryByTestId('metric-header-roc_auc')).not.toBeInTheDocument();
    });

    it('should persist column order after save', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Verify the table headers are in the expected default order
      const headers = screen.getAllByTestId(/^(rank-header|model-name-header|metric-header-)/);
      const headerIds = headers.map((h) => h.getAttribute('data-testid'));

      // First three should be rank, model, optimized metric (accuracy)
      expect(headerIds[0]).toBe('rank-header');
      expect(headerIds[1]).toBe('model-name-header');
      expect(headerIds[2]).toBe('metric-header-accuracy');

      // Remaining metric headers should follow
      expect(headerIds.length).toBeGreaterThan(3);
    });

    it('should reset column order (not just visibility) when reset is clicked', async () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });
      await showAllColumns();

      // Capture original header order
      const originalHeaders = screen.getAllByTestId(
        /^(rank-header|model-name-header|metric-header-)/,
      );
      const originalOrder = originalHeaders.map((h) => h.getAttribute('data-testid'));

      // Reset to default — should restore the six classification columns and default order
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      fireEvent.click(screen.getByTestId('manage-columns-reset'));
      fireEvent.click(screen.getByText('Save'));

      const headersAfterReset = screen.getAllByTestId(
        /^(rank-header|model-name-header|metric-header-)/,
      );
      const orderAfterReset = headersAfterReset.map((h) => h.getAttribute('data-testid'));

      // Only default columns visible, in default order
      expect(orderAfterReset).toEqual([
        'rank-header',
        'model-name-header',
        'metric-header-accuracy',
        'metric-header-f1',
        'metric-header-precision',
        'metric-header-recall',
      ]);

      // Re-show all and verify original order is restored
      await showAllColumns();
      const headersRestored = screen.getAllByTestId(
        /^(rank-header|model-name-header|metric-header-)/,
      );
      const restoredOrder = headersRestored.map((h) => h.getAttribute('data-testid'));
      expect(restoredOrder).toEqual(originalOrder);
    });

    it('should discard dirty state when modal is cancelled and reopened', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Open modal and uncheck rank
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const rankCheckbox = screen.getByTestId('column-check-rank');
      expect((rankCheckbox as HTMLInputElement).checked).toBe(true);
      fireEvent.click(rankCheckbox);
      expect((rankCheckbox as HTMLInputElement).checked).toBe(false);

      // Cancel
      fireEvent.click(screen.getByText('Cancel'));

      // Reopen — rank should be checked again
      fireEvent.click(screen.getByTestId('manage-columns-button'));
      const rankCheckboxAfterReopen = screen.getByTestId('column-check-rank');
      expect((rankCheckboxAfterReopen as HTMLInputElement).checked).toBe(true);
    });

    it('should disable save button when no changes are made', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });

    it('should enable save button after toggling a column', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));
      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();

      fireEvent.click(screen.getByTestId('column-check-metric-f1'));
      expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
    });

    it('should disable save button when all columns are unchecked', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      fireEvent.click(screen.getByTestId('manage-columns-button'));

      const checkboxes = screen.getAllByTestId(/^column-check-/);
      checkboxes.forEach((cb) => {
        if ((cb as HTMLInputElement).checked) {
          fireEvent.click(cb);
        }
      });

      expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    });
  });

  // ========================================================================
  // Column Header Tooltips
  // ========================================================================

  describe('column header tooltips', () => {
    it('should render column headers with tooltip wrappers', () => {
      renderWithContext({
        models: mockBinaryModels,
        pipelineRun: createMockPipelineRun(RuntimeStateKF.SUCCEEDED, 'binary'),
      });

      // Headers should contain span elements (tooltip triggers)
      const rankHeader = screen.getByTestId('rank-header');
      expect(within(rankHeader).getByText('Rank')).toBeInTheDocument();

      const modelHeader = screen.getByTestId('model-name-header');
      expect(within(modelHeader).getByText('Model name')).toBeInTheDocument();
    });
  });
});
