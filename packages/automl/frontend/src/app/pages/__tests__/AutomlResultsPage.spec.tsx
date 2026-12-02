/* eslint-disable camelcase */
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';
import { render as rtlRender, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import React from 'react';
import AutomlResultsPage from '~/app/pages/AutomlResultsPage';
import type { AutomlModel } from '~/app/context/AutomlResultsContext';
import type { PipelineRun } from '~/app/types';
import type { ConfigureSchema } from '~/app/schemas/configure.schema';
import { downloadBlob } from '~/app/utilities/utils';
import { TrackingProvider } from '~/__tests__/unit/testUtils/TrackingProvider';

const TrackingWrapper: React.FC<React.PropsWithChildren> = ({ children }) => (
  <TrackingProvider trackEvent={trackEvent}>{children}</TrackingProvider>
);
const render = (ui: React.ReactNode) => rtlRender(ui, { wrapper: TrackingWrapper });

const trackEvent = jest.fn();

const downloadBlobMock = jest.mocked(downloadBlob);

// ============================================================================
// Mocks
// ============================================================================

const mockUseParams = jest.fn();
const mockUseLocation = jest.fn<{ state: unknown }, []>(() => ({ state: null }));
jest.mock('react-router', () => ({
  ...jest.requireActual('react-router'),
  useParams: () => mockUseParams(),
  useLocation: () => mockUseLocation(),
  Link: ({
    to,
    children,
    state,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    state?: { from?: string };
  } & Record<string, unknown>) => (
    <a href={to} data-from={state?.from} {...rest}>
      {children}
    </a>
  ),
}));

jest.mock('mod-arch-core', () => ({
  ...jest.requireActual('mod-arch-core'),
  useNamespaceSelector: jest.fn().mockReturnValue({
    namespaces: [{ name: 'test-ns' }],
    updatePreferredNamespace: jest.fn(),
    namespacesLoaded: true,
    namespacesLoadError: undefined,
  }),
}));

const mockUsePipelineRunQuery = jest.fn();
const mockUseAutomlResults = jest.fn();
const mockUseS3ListFilesQuery = jest.fn();
const mockFetchS3File = jest.fn();

jest.mock('~/app/hooks/usePipelineRunQuery', () => ({
  usePipelineRunQuery: (...args: unknown[]) => mockUsePipelineRunQuery(...args),
}));

jest.mock('~/app/utilities/utils', () => ({
  ...jest.requireActual('~/app/utilities/utils'),
  downloadBlob: jest.fn(),
}));
jest.mock('@odh-dashboard/autox-core/ui/hooks', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/hooks'),
  useS3ListFilesQuery: (...args: unknown[]) => mockUseS3ListFilesQuery(...args),
  useFetchS3File: () => mockFetchS3File,
  useTerminatePipelineRunMutation: jest.fn(),
  useRetryPipelineRunMutation: jest.fn(),
  useDeletePipelineRunMutation: jest.fn(),
}));

jest.mock('~/app/hooks/useAutomlResults', () => ({
  useAutomlResults: (...args: unknown[]) => mockUseAutomlResults(...args),
}));

const mockUseComponentStageMap = jest.fn();
jest.mock('~/app/hooks/useComponentStageMap', () => ({
  useComponentStageMap: (...args: unknown[]) => mockUseComponentStageMap(...args),
}));

const mockUseComponentStatuses = jest.fn();
jest.mock('~/app/hooks/useComponentStatuses', () => ({
  useComponentStatuses: (...args: unknown[]) => mockUseComponentStatuses(...args),
}));

// Mock AutomlResults to capture context
let capturedContext: unknown = null;
jest.mock('~/app/components/run-results/AutomlResults', () => ({
  __esModule: true,
  default: () => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const { useAutomlResultsContext } = jest.requireActual('~/app/context/AutomlResultsContext');
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const context = useAutomlResultsContext();
    capturedContext = context;
    return <div data-testid="automl-results">AutoML Results Component</div>;
  },
}));

jest.mock('@odh-dashboard/autox-core/ui/components/feature', () => ({
  ...jest.requireActual('@odh-dashboard/autox-core/ui/components/feature'),
  InvalidPipelineRun: () => <div data-testid="invalid-run">Invalid Run</div>,
  StopRunModal: ({
    isOpen,
    isTerminating,
    onConfirm,
    onClose,
    onCancel,
  }: {
    isOpen: boolean;
    isTerminating: boolean;
    onConfirm: () => void;
    onClose: () => void;
    onCancel?: () => void;
  }) =>
    isOpen ? (
      <div data-testid="stop-run-modal">
        <button data-testid="confirm-stop-run-button" onClick={onConfirm} disabled={isTerminating}>
          Stop
        </button>
        <button
          data-testid="cancel-stop-run-button"
          onClick={() => {
            onCancel?.();
            onClose();
          }}
          disabled={isTerminating}
        >
          Cancel
        </button>
      </div>
    ) : null,
}));

jest.mock('~/app/components/empty-states/InvalidProject', () => ({
  __esModule: true,
  default: () => <div data-testid="invalid-project">Invalid Project</div>,
}));

const mockNotification = { success: jest.fn(), error: jest.fn(), warning: jest.fn() };
jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => mockNotification,
}));

jest.mock('mod-arch-shared', () => ({
  ApplicationsPage: ({
    children,
    empty,
    loaded,
    loadError,
    emptyStatePage,
    breadcrumb,
    noHeader,
  }: {
    children: React.ReactNode;
    empty: boolean;
    loaded: boolean;
    loadError?: Error;
    emptyStatePage: React.ReactNode;
    breadcrumb?: React.ReactNode;
    noHeader?: boolean;
    [key: string]: unknown;
  }) => (
    <div data-testid="applications-page" data-no-header={noHeader ? 'true' : 'false'}>
      {breadcrumb}
      {loadError ? <div data-testid="load-error">{loadError.message}</div> : null}
      {empty ? emptyStatePage : null}
      {loaded && !empty ? children : null}
    </div>
  ),
}));

// ============================================================================
// Test Helpers
// ============================================================================

const createMockModel = (modelName: string, metrics: Record<string, number>): AutomlModel => ({
  name: modelName,
  location: {
    model_directory: `/models/${modelName}`,
    predictor: `/models/${modelName}/predictor`,
    notebook: `/models/${modelName}/notebook.ipynb`,
  },
  metrics: {
    test_data: metrics,
  },
});

const mockModels: Record<string, AutomlModel> = {
  'model-1': createMockModel('Model 1', { accuracy: 0.95 }),
  'model-2': createMockModel('Model 2', { accuracy: 0.92 }),
};

const createMockPipelineRun = (
  overrides?: Partial<PipelineRun>,
  parameters?: Partial<ConfigureSchema>,
): PipelineRun => ({
  run_id: 'run-123',
  display_name: 'Test Run',
  state: 'SUCCEEDED',
  created_at: '2025-01-17T00:00:00Z',
  runtime_config: parameters ? ({ parameters } as PipelineRun['runtime_config']) : undefined,
  ...overrides,
});

// ============================================================================
// Tests
// ============================================================================

const createTestQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
      },
    },
  });

const renderPage = () => {
  const queryClient = createTestQueryClient();
  return render(
    <QueryClientProvider client={queryClient}>
      <AutomlResultsPage />
    </QueryClientProvider>,
  );
};

const expectHeaderActions = (conditionalAction?: 'stop' | 'retry') => {
  const actionIds = [
    conditionalAction === 'stop' ? 'stop-run-button' : undefined,
    conditionalAction === 'retry' ? 'retry-run-button' : undefined,
    'reconfigure-run-button',
    'run-notebook-download-button',
    'run-details-button',
  ].filter((id): id is string => id !== undefined);

  const actions = actionIds.map((id) => screen.getByTestId(id));
  actions.forEach((action) => expect(action).toHaveClass('pf-m-link'));
  actions.slice(0, -1).forEach((action, index) => {
    expect(action.compareDocumentPosition(actions[index + 1])).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });
};

describe('AutomlResultsPage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    capturedContext = null;
    mockUseParams.mockReturnValue({ namespace: 'test-ns', runId: 'run-123' });
    mockUseLocation.mockReturnValue({ state: null });

    // Reset useNamespaceSelector mock to default state
    const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
    useNamespaceSelector.mockReturnValue({
      namespaces: [{ name: 'test-ns' }],
      updatePreferredNamespace: jest.fn(),
      namespacesLoaded: true,
      namespacesLoadError: undefined,
    });

    // Reset mutation mocks to default state
    const {
      useTerminatePipelineRunMutation,
      useRetryPipelineRunMutation,
      useDeletePipelineRunMutation,
    } = jest.requireMock('@odh-dashboard/autox-core/ui/hooks');
    useTerminatePipelineRunMutation.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    });
    useRetryPipelineRunMutation.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    });
    useDeletePipelineRunMutation.mockReturnValue({
      mutateAsync: jest.fn(),
      isPending: false,
    });

    mockUseAutomlResults.mockReturnValue({
      models: {},
      failedModels: [],
      isLoading: false,
      isError: false,
      modelsBasePath: undefined,
      error: undefined,
      refetch: jest.fn(),
    });
    mockUseS3ListFilesQuery.mockReturnValue({
      data: undefined,
      isLoading: false,
      isError: false,
    });
    mockFetchS3File.mockReset();

    mockUseComponentStageMap.mockReturnValue({
      componentStageMap: undefined,
      isLoading: false,
      isError: false,
      error: undefined,
    });

    mockUseComponentStatuses.mockReturnValue({
      mergedStageMap: undefined,
      isLoading: false,
    });
  });

  describe('hook integration', () => {
    it('should pass namespace and runId from URL params to usePipelineRunQuery', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: true,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(mockUsePipelineRunQuery).toHaveBeenCalledWith('run-123', 'test-ns');
    });

    it('should pass runId, namespace, and pipelineRun to useAutomlResults', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(mockUseAutomlResults).toHaveBeenCalledWith('run-123', 'test-ns', mockPipelineRun);
    });
  });

  describe('context integration', () => {
    it('should provide context with pipelineRun and models', () => {
      const mockPipelineRun = createMockPipelineRun(undefined, {
        task_type: 'binary',
        train_data_secret_name: 'my-secret',
        train_data_bucket_name: 'my-bucket',
        train_data_file_key: 'data.csv',
        label_column: 'target',
        top_n: 3,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseAutomlResults.mockReturnValue({
        models: mockModels,
        failedModels: [],
        isLoading: false,
        isError: false,
        modelsBasePath: 's3://bucket/models',
      });

      renderPage();

      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
      expect(capturedContext).toMatchObject({
        pipelineRun: mockPipelineRun,
        models: mockModels,
        pipelineRunLoading: false,
        modelsLoading: false,
        modelsBasePath: 's3://bucket/models',
        parameters: {
          task_type: 'binary',
          train_data_secret_name: 'my-secret',
          train_data_bucket_name: 'my-bucket',
          train_data_file_key: 'data.csv',
          label_column: 'target',
          top_n: 3,
        },
      });
    });

    it('should set pipelineRunLoading when isPending is true', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: true,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      // Page should still be loading
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });

    it('should set pipelineRunLoading when isFetching is true', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: true,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
      expect(capturedContext).toMatchObject({
        pipelineRunLoading: true,
      });
    });

    it('should set modelsLoading when useAutomlResults is loading', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseAutomlResults.mockReturnValue({
        models: {},
        failedModels: [],
        isLoading: true,
        isError: false,
        modelsBasePath: undefined,
      });

      renderPage();

      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
      expect(capturedContext).toMatchObject({
        modelsLoading: true,
      });
    });

    it('should combine component stage map and status loading flags in context', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseComponentStageMap.mockReturnValue({
        componentStageMap: undefined,
        isLoading: false,
        isError: false,
        error: undefined,
      });

      mockUseComponentStatuses.mockReturnValue({
        mergedStageMap: undefined,
        isLoading: true,
      });

      renderPage();

      expect(capturedContext).toMatchObject({
        componentStageMapLoading: true,
      });
    });

    it('should default task_type to timeseries when not in parameters', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(capturedContext).toMatchObject({
        parameters: {
          task_type: 'timeseries',
        },
      });
    });

    it('should handle all task types', () => {
      const taskTypes = ['binary', 'multiclass', 'regression', 'timeseries'] as const;

      taskTypes.forEach((taskType) => {
        jest.clearAllMocks();
        capturedContext = null;

        const mockPipelineRun = createMockPipelineRun(undefined, {
          task_type: taskType,
          train_data_secret_name: 'secret',
          train_data_bucket_name: 'bucket',
          train_data_file_key: 'file.csv',
          top_n: 3,
        });

        mockUsePipelineRunQuery.mockReturnValue({
          data: mockPipelineRun,
          isPending: false,
          isFetching: false,
          isError: false,
          error: null,
        });

        renderPage();

        expect(capturedContext).toMatchObject({
          parameters: expect.objectContaining({
            task_type: taskType,
          }),
        });
      });
    });

    it('should handle empty models', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseAutomlResults.mockReturnValue({
        models: {},
        failedModels: [],
        isLoading: false,
        isError: false,
        modelsBasePath: undefined,
      });

      renderPage();

      expect(capturedContext).toMatchObject({
        models: {},
      });
    });
  });

  describe('empty states', () => {
    it('should render InvalidPipelineRun when query errors', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: false,
        isFetching: false,
        isError: true,
        error: new Error('Pipeline run not found: status code 404'),
      });

      renderPage();

      expect(screen.getByTestId('invalid-run')).toBeInTheDocument();
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });

    it('should render InvalidProject for invalid namespace', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [{ name: 'other-ns' }],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: true,
        namespacesLoadError: undefined,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('invalid-project')).toBeInTheDocument();
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });

    it('should render InvalidProject for no namespaces', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: true,
        namespacesLoadError: undefined,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('invalid-project')).toBeInTheDocument();
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });
  });

  describe('loading states', () => {
    it('should not render AutomlResults when namespaces not loaded', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: false,
        namespacesLoadError: undefined,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expectHeaderActions();
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });

    it('should not render AutomlResults when pipelineRun is pending', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: true,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expectHeaderActions();
      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(screen.queryByTestId('automl-results')).not.toBeInTheDocument();
    });
  });

  describe('parameters with different configurations', () => {
    it('should handle tabular parameters (binary)', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [{ name: 'test-ns' }],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: true,
        namespacesLoadError: undefined,
      });

      const mockPipelineRun = createMockPipelineRun(undefined, {
        task_type: 'binary',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'train.csv',
        label_column: 'label',
        top_n: 5,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
      expect(capturedContext).toMatchObject({
        parameters: {
          task_type: 'binary',
          label_column: 'label',
          top_n: 5,
        },
      });
    });

    it('should handle timeseries parameters', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [{ name: 'test-ns' }],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: true,
        namespacesLoadError: undefined,
      });

      const mockPipelineRun = createMockPipelineRun(undefined, {
        task_type: 'timeseries',
        train_data_secret_name: 'secret',
        train_data_bucket_name: 'bucket',
        train_data_file_key: 'timeseries.csv',
        target: 'sales',
        id_column: 'store_id',
        timestamp_column: 'date',
        prediction_length: 30,
        known_covariates_names: ['holiday', 'promotion'],
        top_n: 3,
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
      expect(capturedContext).toMatchObject({
        parameters: {
          task_type: 'timeseries',
          target: 'sales',
          id_column: 'store_id',
          timestamp_column: 'date',
          prediction_length: 30,
          known_covariates_names: ['holiday', 'promotion'],
          top_n: 3,
        },
      });
    });
  });

  describe('breadcrumb', () => {
    it('should display experiment context breadcrumb with the run name as the final item', () => {
      const { useNamespaceSelector } = jest.requireMock('mod-arch-core');
      useNamespaceSelector.mockReturnValue({
        namespaces: [{ name: 'test-ns' }],
        updatePreferredNamespace: jest.fn(),
        namespacesLoaded: true,
        namespacesLoadError: undefined,
      });

      const mockPipelineRun = createMockPipelineRun({
        display_name: 'My Custom Run Name',
      });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('experiment-breadcrumb-home')).toHaveTextContent(/AutoML in/);
      expect(screen.getByTestId('experiment-breadcrumb-home')).toHaveTextContent('test-ns');
      expect(screen.getByTestId('project-navigator-link-in-breadcrumb')).toHaveTextContent(/Go to/);
      const experimentConfigLink = screen.getByTestId(
        'results-breadcrumb-experiment-configurations',
      );
      expect(experimentConfigLink).toHaveTextContent('Run configurations');
      expect(experimentConfigLink.querySelector('a')).toHaveAttribute(
        'href',
        '/develop-train/automl/reconfigure/test-ns/run-123',
      );
      expect(experimentConfigLink.querySelector('a')).toHaveAttribute('data-from', 'results');
      expect(screen.getByTestId('results-breadcrumb-run-name')).toHaveTextContent(
        'My Custom Run Name results',
      );
      expect(screen.queryByText('Run results')).not.toBeInTheDocument();
      expect(
        screen.getByTestId('project-navigator-link-in-breadcrumb').querySelector('a'),
      ).toHaveAttribute('href', '/projects/test-ns');
    });

    it('should render the page without a header section', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('applications-page')).toHaveAttribute('data-no-header', 'true');
    });
  });

  describe('stop and retry actions', () => {
    const setupWithRunState = (state: PipelineRun['state']) => {
      const mockPipelineRun = createMockPipelineRun({ state });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });
    };

    it('should show Stop button when run is RUNNING', () => {
      setupWithRunState('RUNNING');
      renderPage();

      expect(screen.getByTestId('stop-run-button')).toBeInTheDocument();
      expect(screen.queryByTestId('retry-run-button')).not.toBeInTheDocument();
    });

    it('should show Stop button when run is PENDING', () => {
      setupWithRunState('PENDING');
      renderPage();

      expect(screen.getByTestId('stop-run-button')).toBeInTheDocument();
    });

    it('should not show Stop button when run is CANCELING', () => {
      setupWithRunState('CANCELING');
      renderPage();

      expect(screen.queryByTestId('stop-run-button')).not.toBeInTheDocument();
    });

    it('should show Stop button when run is PAUSED', () => {
      setupWithRunState('PAUSED');
      renderPage();

      expect(screen.getByTestId('stop-run-button')).toBeInTheDocument();
    });

    it('should show Retry button when run is FAILED', () => {
      setupWithRunState('FAILED');
      renderPage();

      expect(screen.getByTestId('retry-run-button')).toBeInTheDocument();
      expect(screen.queryByTestId('stop-run-button')).not.toBeInTheDocument();
    });

    it('should show Retry button when run is CANCELED', () => {
      setupWithRunState('CANCELED');
      renderPage();

      expect(screen.getByTestId('retry-run-button')).toBeInTheDocument();
      expect(screen.queryByTestId('stop-run-button')).not.toBeInTheDocument();
    });

    it('should not show Stop or Retry buttons when run is SUCCEEDED', () => {
      setupWithRunState('SUCCEEDED');
      renderPage();

      expect(screen.queryByTestId('stop-run-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('retry-run-button')).not.toBeInTheDocument();
    });

    it.each([
      ['SUCCEEDED', undefined],
      ['RUNNING', 'stop'],
      ['PAUSED', 'stop'],
      ['FAILED', 'retry'],
      ['CANCELED', 'retry'],
    ] as const)('should render header actions in order for %s runs', (state, conditionalAction) => {
      setupWithRunState(state);
      renderPage();

      expectHeaderActions(conditionalAction);
    });

    it('should open StopRunModal when Stop button is clicked', async () => {
      setupWithRunState('RUNNING');
      renderPage();

      expect(screen.queryByTestId('stop-run-modal')).not.toBeInTheDocument();

      await userEvent.click(screen.getByTestId('stop-run-button'));

      expect(screen.getByTestId('stop-run-modal')).toBeInTheDocument();
    });

    it('should forward stop cancellation exactly once from the results page', async () => {
      setupWithRunState('RUNNING');
      renderPage();
      await userEvent.click(screen.getByTestId('stop-run-button'));
      trackEvent.mockClear();
      await userEvent.click(screen.getByTestId('cancel-stop-run-button'));
      expect(trackEvent.mock.calls).toEqual([
        ['AutoML Run Stopped', { outcome: 'cancel', source: 'resultsPage' }],
      ]);
      expect(screen.queryByTestId('stop-run-modal')).not.toBeInTheDocument();
    });

    it('should call terminate mutation when stop is confirmed', async () => {
      setupWithRunState('RUNNING');
      const mockMutateAsync = jest.fn().mockResolvedValue(undefined);
      const { useTerminatePipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useTerminatePipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      renderPage();

      await userEvent.click(screen.getByTestId('stop-run-button'));
      await userEvent.click(screen.getByTestId('confirm-stop-run-button'));

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
      });
    });

    it('should show success notification after successful stop', async () => {
      setupWithRunState('RUNNING');
      const mockMutateAsync = jest.fn().mockResolvedValue(undefined);
      const { useTerminatePipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useTerminatePipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      renderPage();

      await userEvent.click(screen.getByTestId('stop-run-button'));
      await userEvent.click(screen.getByTestId('confirm-stop-run-button'));

      await waitFor(() => {
        expect(mockNotification.success).toHaveBeenCalledWith(
          'Stop submitted successfully',
          'The process is asynchronous and may take some time to take effect',
        );
      });
    });

    it('should show error notification when stop fails', async () => {
      setupWithRunState('RUNNING');
      const mockMutateAsync = jest.fn().mockRejectedValue(new Error('Network error'));
      const { useTerminatePipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useTerminatePipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      renderPage();

      await userEvent.click(screen.getByTestId('stop-run-button'));
      await userEvent.click(screen.getByTestId('confirm-stop-run-button'));

      await waitFor(() => {
        expect(mockNotification.error).toHaveBeenCalledWith('Failed to stop run', 'Network error');
      });

      expect(screen.getByTestId('stop-run-modal')).toBeInTheDocument();
    });

    it('should close StopRunModal after stop completes', async () => {
      setupWithRunState('RUNNING');
      const mockMutateAsync = jest.fn().mockResolvedValue(undefined);
      const { useTerminatePipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useTerminatePipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      renderPage();

      await userEvent.click(screen.getByTestId('stop-run-button'));
      expect(screen.getByTestId('stop-run-modal')).toBeInTheDocument();

      await userEvent.click(screen.getByTestId('confirm-stop-run-button'));

      await waitFor(() => {
        expect(screen.queryByTestId('stop-run-modal')).not.toBeInTheDocument();
      });
    });

    it('should disable modal buttons while termination is pending', async () => {
      setupWithRunState('RUNNING');
      const { useTerminatePipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      // Start with isPending: false so the Stop button is clickable
      useTerminatePipelineRunMutation.mockReturnValue({
        // eslint-disable-next-line @typescript-eslint/no-empty-function
        mutateAsync: jest.fn().mockReturnValue(new Promise(() => {})),
        isPending: false,
      });

      const { rerender } = render(
        <QueryClientProvider client={createTestQueryClient()}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      // Open the modal
      await userEvent.click(screen.getByTestId('stop-run-button'));
      expect(screen.getByTestId('stop-run-modal')).toBeInTheDocument();

      // Now set isPending: true to simulate in-progress termination
      useTerminatePipelineRunMutation.mockReturnValue({
        // eslint-disable-next-line @typescript-eslint/no-empty-function
        mutateAsync: jest.fn().mockReturnValue(new Promise(() => {})),
        isPending: true,
      });

      rerender(
        <QueryClientProvider client={createTestQueryClient()}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(screen.getByTestId('confirm-stop-run-button')).toBeDisabled();
      expect(screen.getByTestId('cancel-stop-run-button')).toBeDisabled();
    });

    it('should show success notification and invalidate queries when retry succeeds', async () => {
      setupWithRunState('FAILED');
      const mockMutateAsync = jest.fn().mockResolvedValue(undefined);
      const { useRetryPipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useRetryPipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      const invalidateQueriesSpy = jest.spyOn(QueryClient.prototype, 'invalidateQueries');

      renderPage();

      await userEvent.click(screen.getByTestId('retry-run-button'));

      await waitFor(() => {
        expect(mockMutateAsync).toHaveBeenCalledTimes(1);
        expect(invalidateQueriesSpy).toHaveBeenCalledWith({
          queryKey: ['pipelineRun', 'run-123', 'test-ns'],
        });
        expect(mockNotification.success).toHaveBeenCalledWith(
          'Retry submitted successfully',
          'The process is asynchronous and may take some time to take effect',
        );
      });

      // Verify call order: mutateAsync -> invalidateQueries -> success notification
      const mutateOrder = mockMutateAsync.mock.invocationCallOrder[0];
      const invalidateOrder = invalidateQueriesSpy.mock.invocationCallOrder[0];
      const notifyOrder = mockNotification.success.mock.invocationCallOrder[0];
      expect(mutateOrder).toBeLessThan(invalidateOrder);
      expect(invalidateOrder).toBeLessThan(notifyOrder);
    });

    it('should show error notification when retry fails', async () => {
      setupWithRunState('FAILED');
      const mockMutateAsync = jest.fn().mockRejectedValue(new Error('Retry failed'));
      const { useRetryPipelineRunMutation } = jest.requireMock(
        '@odh-dashboard/autox-core/ui/hooks',
      );
      useRetryPipelineRunMutation.mockReturnValue({
        mutateAsync: mockMutateAsync,
        isPending: false,
      });

      renderPage();

      await userEvent.click(screen.getByTestId('retry-run-button'));

      await waitFor(() => {
        expect(mockNotification.error).toHaveBeenCalledWith('Failed to retry run', 'Retry failed');
      });
    });
  });

  describe('error handling', () => {
    it('should not show loadError when pipeline run query fails but has previous data', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: true,
        error: new Error('Network timeout'),
      });

      renderPage();

      expect(screen.queryByTestId('load-error')).not.toBeInTheDocument();
      expect(screen.getByTestId('automl-results')).toBeInTheDocument();
    });

    it('should show loadError when pipeline run query fails on initial load', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: false,
        isFetching: false,
        isError: true,
        error: new Error('Server unavailable'),
      });

      renderPage();

      expect(screen.getByTestId('load-error')).toBeInTheDocument();
      expect(screen.getByTestId('load-error')).toHaveTextContent('Server unavailable');
    });

    it('should trigger warning notification when polling error occurs with previous data', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: true,
        error: new Error('Network timeout'),
      });

      renderPage();

      expect(mockNotification.warning).toHaveBeenCalledWith(
        'Pipeline run status update failed',
        'The status update has failed consistently for multiple attempts. The displayed results may not reflect the current state of the pipeline run.',
      );
    });

    it('should trigger warning notification when some models fail to load', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseAutomlResults.mockReturnValue({
        models: mockModels,
        failedModels: ['BrokenModel_L1', 'BrokenModel_L2'],
        isLoading: false,
        isError: false,
        error: undefined,
        refetch: jest.fn(),
      });

      renderPage();

      expect(mockNotification.warning).toHaveBeenCalledTimes(1);
      expect(mockNotification.warning).toHaveBeenCalledWith(
        '2 of 4 models could not be loaded',
        'The following models failed to load: BrokenModel_L1, BrokenModel_L2',
      );
    });

    it('should warn once for a settled incomplete result set', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });
      mockUseAutomlResults.mockReturnValue({
        models: mockModels,
        failedModels: [],
        resultsIncomplete: true,
        resultsRefreshing: false,
        isLoading: false,
        isError: false,
        error: undefined,
        refetch: jest.fn(),
      });

      const queryClient = createTestQueryClient();
      const { rerender } = render(
        <QueryClientProvider client={queryClient}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(mockNotification.warning).toHaveBeenCalledWith(
        'AutoML results may be incomplete',
        'Some model artifacts were skipped or unavailable. The displayed ordering uses metric fallback and may not include every trained model.',
      );

      rerender(
        <QueryClientProvider client={queryClient}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );
      expect(
        mockNotification.warning.mock.calls.filter(
          ([title]) => title === 'AutoML results may be incomplete',
        ),
      ).toHaveLength(1);
    });

    it('should suppress the incomplete-result warning during refresh', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });
      mockUseAutomlResults.mockReturnValue({
        models: mockModels,
        failedModels: [],
        resultsIncomplete: true,
        resultsRefreshing: true,
        isLoading: false,
        isError: false,
        error: undefined,
        refetch: jest.fn(),
      });

      renderPage();

      expect(
        mockNotification.warning.mock.calls.some(
          ([title]) => title === 'AutoML results may be incomplete',
        ),
      ).toBe(false);
    });

    it('should only trigger failed models notification once across re-renders', () => {
      const mockPipelineRun = createMockPipelineRun();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      const failedModels = ['BrokenModel_L1'];
      mockUseAutomlResults.mockReturnValueOnce({
        models: mockModels,
        failedModels,
        isLoading: false,
        isError: false,
        error: undefined,
        refetch: jest.fn(),
      });

      mockUseAutomlResults.mockReturnValueOnce({
        models: { ...mockModels },
        failedModels: ['BrokenModel_L1'],
        isLoading: false,
        isError: false,
        error: undefined,
        refetch: jest.fn(),
      });

      const testQueryClient = createTestQueryClient();

      const { rerender } = render(
        <QueryClientProvider client={testQueryClient}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(mockNotification.warning).toHaveBeenCalledTimes(1);

      rerender(
        <QueryClientProvider client={testQueryClient}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(mockNotification.warning).toHaveBeenCalledTimes(1);
    });

    it('should pass modelsError, modelsLoadError, and onRetryModels through context', () => {
      const mockPipelineRun = createMockPipelineRun();
      const mockRefetch = jest.fn();

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      mockUseAutomlResults.mockReturnValue({
        models: {},
        failedModels: [],
        resultsIncomplete: true,
        isLoading: false,
        isError: true,
        error: new Error('Failed to list model directories'),
        refetch: mockRefetch,
      });

      renderPage();

      expect(capturedContext).toMatchObject({
        modelsError: true,
        modelsLoadError: expect.objectContaining({
          message: 'Failed to list model directories',
        }),
        onRetryModels: mockRefetch,
      });
    });
  });

  describe('reconfigure action', () => {
    it('should always show Reconfigure button when pipeline run is loaded', () => {
      const mockPipelineRun = createMockPipelineRun({ state: 'SUCCEEDED' });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('reconfigure-run-button')).toBeInTheDocument();
    });

    it('should link to the reconfigure route with namespace and runId', () => {
      const mockPipelineRun = createMockPipelineRun({ state: 'SUCCEEDED' });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      const reconfigureButton = screen.getByTestId('reconfigure-run-button');
      const link = reconfigureButton.closest('a');
      expect(link).toHaveAttribute('href', '/develop-train/automl/reconfigure/test-ns/run-123');
      expect(link).toHaveAttribute('data-from', 'results');
    });

    it('should show Reconfigure button alongside Stop button for active runs', () => {
      const mockPipelineRun = createMockPipelineRun({ state: 'RUNNING' });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('stop-run-button')).toBeInTheDocument();
      expect(screen.getByTestId('reconfigure-run-button')).toBeInTheDocument();
    });

    it('should show Reconfigure button alongside Retry button for failed runs', () => {
      const mockPipelineRun = createMockPipelineRun({ state: 'FAILED' });

      mockUsePipelineRunQuery.mockReturnValue({
        data: mockPipelineRun,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(screen.getByTestId('retry-run-button')).toBeInTheDocument();
      expect(screen.getByTestId('reconfigure-run-button')).toBeInTheDocument();
    });
  });

  describe('run notebook download', () => {
    const tabularRun = () =>
      createMockPipelineRun(undefined, { task_type: 'binary' } as Partial<ConfigureSchema>);

    const renderWithRun = (run: PipelineRun) => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: run,
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });
      return renderPage();
    };

    const mockNestedArtifactLists = (
      run: PipelineRun,
      options: {
        runLevelPrefixes?: { prefix: string }[];
        taskName?: string;
        taskPrefixes?: { prefix: string }[];
        notebookContents?: { key: string; size: number }[];
        errorPath?: string;
        loadingPath?: string;
      } = {},
    ): string => {
      const isTimeseries = run.runtime_config?.parameters?.task_type === 'timeseries';
      const rootDir = isTimeseries
        ? 'autogluon-timeseries-training-pipeline'
        : 'autogluon-tabular-training-pipeline';
      const taskName =
        options.taskName ??
        (isTimeseries ? 'autogluon-timeseries-models-training-2' : 'autogluon-models-training-2');
      const taskPath = `${rootDir}/run-123/${taskName}`;
      const executionPath = `${taskPath}/11111111-1111-1111-1111-111111111111`;
      const notebookPath = `${executionPath}/experiment_notebook`;
      const key = `${notebookPath}/automl_experiment_notebook.ipynb`;

      mockUseS3ListFilesQuery.mockImplementation((_namespace: string, path?: string) => {
        if (path === `${rootDir}/run-123`) {
          return {
            data: {
              contents: [],
              common_prefixes: options.runLevelPrefixes ?? [{ prefix: `${taskPath}/` }],
            },
            isLoading: options.loadingPath === path,
            isError: options.errorPath === path,
          };
        }
        if (path === taskPath) {
          return {
            data: {
              contents: [],
              common_prefixes: options.taskPrefixes ?? [{ prefix: `${executionPath}/` }],
            },
            isLoading: options.loadingPath === path,
            isError: options.errorPath === path,
          };
        }
        if (path === notebookPath) {
          return {
            data: {
              contents: options.notebookContents ?? [{ key, size: 1 }],
              common_prefixes: [],
            },
            isLoading: options.loadingPath === path,
            isError: options.errorPath === path,
          };
        }
        return { data: undefined, isLoading: false, isError: false };
      });

      return key;
    };

    it.each(['PENDING', 'RUNNING', 'CANCELING', 'PAUSED', undefined])(
      'should disable the action before successful completion for state %s',
      (state) => {
        renderWithRun(createMockPipelineRun({ state: state as PipelineRun['state'] }));

        expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
          'aria-disabled',
          'true',
        );
      },
    );

    it.each(['FAILED', 'CANCELED', 'SKIPPED', 'CACHED'])(
      'should disable the action after unsuccessful completion for state %s',
      (state) => {
        renderWithRun(createMockPipelineRun({ state: state as PipelineRun['state'] }));

        expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
          'aria-disabled',
          'true',
        );
      },
    );

    it('should show the artifact-checking tooltip while successful-run discovery is pending', async () => {
      const user = userEvent.setup();
      mockUseS3ListFilesQuery.mockReturnValue({ data: undefined, isLoading: true, isError: false });
      renderWithRun(tabularRun());

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      await user.hover(screen.getByTestId('run-notebook-download-button'));
      expect(await screen.findByText('Checking artifact availability...')).toBeInTheDocument();
    });

    it.each([
      ['missing task', []],
      [
        'invalid task suffix',
        [{ prefix: 'autogluon-tabular-training-pipeline/run-123/autogluon-models-training-x/' }],
      ],
      [
        'duplicate allowed tasks',
        [
          { prefix: 'autogluon-tabular-training-pipeline/run-123/autogluon-models-training/' },
          { prefix: 'autogluon-tabular-training-pipeline/run-123/autogluon-models-training-2/' },
        ],
      ],
    ])('should disable the action for %s', (_caseName, runLevelPrefixes) => {
      const run = tabularRun();
      mockNestedArtifactLists(run, { runLevelPrefixes });
      renderWithRun(run);

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it.each([
      ['missing execution UUID', []],
      [
        'duplicate execution UUIDs',
        [
          {
            prefix:
              'autogluon-tabular-training-pipeline/run-123/autogluon-models-training-2/11111111-1111-1111-1111-111111111111/',
          },
          {
            prefix:
              'autogluon-tabular-training-pipeline/run-123/autogluon-models-training-2/22222222-2222-2222-2222-222222222222/',
          },
        ],
      ],
    ])('should disable the action for %s', (_caseName, taskPrefixes) => {
      const run = tabularRun();
      mockNestedArtifactLists(run, { taskPrefixes });
      renderWithRun(run);

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('should show the approved tooltip for an incomplete run', async () => {
      const user = userEvent.setup();
      renderWithRun(createMockPipelineRun({ state: 'RUNNING' }));

      await user.hover(screen.getByTestId('run-notebook-download-button'));

      expect(
        await screen.findByText('Available after the run completes successfully'),
      ).toBeInTheDocument();
    });

    it('should show the approved tooltip for an unsuccessful run', async () => {
      const user = userEvent.setup();
      renderWithRun(createMockPipelineRun({ state: 'FAILED' }));

      await user.hover(screen.getByTestId('run-notebook-download-button'));

      expect(
        await screen.findByText('Unavailable because the run did not complete successfully'),
      ).toBeInTheDocument();
    });

    it('should remain disabled when the exact artifact is absent', () => {
      const run = tabularRun();
      mockNestedArtifactLists(run, { notebookContents: [] });
      renderWithRun(run);

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('should remain disabled when a nested artifact listing fails', () => {
      const run = tabularRun();
      mockNestedArtifactLists(run, {
        errorPath:
          'autogluon-tabular-training-pipeline/run-123/autogluon-models-training-2/11111111-1111-1111-1111-111111111111/experiment_notebook',
      });
      renderWithRun(run);

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('should show Artifact unavailable when a successful run has no exact artifact', async () => {
      const user = userEvent.setup();
      const run = tabularRun();
      mockNestedArtifactLists(run, { notebookContents: [] });
      renderWithRun(run);

      expectHeaderActions();
      await user.hover(screen.getByTestId('run-notebook-download-button'));

      expect(await screen.findByText('Artifact unavailable')).toBeInTheDocument();
    });

    it('should not show a tooltip when the action is enabled', async () => {
      const user = userEvent.setup();
      mockNestedArtifactLists(tabularRun());
      renderWithRun(tabularRun());

      await user.hover(screen.getByTestId('run-notebook-download-button'));

      expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    });

    it('should hide the artifact behind the unavailable state when listing fails', () => {
      const run = tabularRun();
      mockNestedArtifactLists(run, { errorPath: 'autogluon-tabular-training-pipeline/run-123' });
      renderWithRun(run);

      expect(screen.getByTestId('run-notebook-download-button')).toHaveAttribute(
        'aria-disabled',
        'true',
      );
    });

    it('should download the exact run notebook and track only after success', async () => {
      const run = tabularRun();
      const blob = new Blob(['notebook']);
      const key = mockNestedArtifactLists(run);
      mockFetchS3File.mockResolvedValue(blob);
      renderWithRun(run);

      await userEvent.click(screen.getByTestId('run-notebook-download-button'));

      await waitFor(() => {
        expect(mockFetchS3File).toHaveBeenCalledWith(
          'test-ns',
          key,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(downloadBlobMock).toHaveBeenCalledWith(blob, 'automl_experiment_notebook.ipynb');
        expect(trackEvent).toHaveBeenCalledWith('AutoML Run Notebook Downloaded', {
          downloadType: 'runNotebook',
        });
      });
    });

    it('should discover a run notebook from any numeric training task suffix', async () => {
      const run = tabularRun();
      const blob = new Blob(['notebook']);
      const key = mockNestedArtifactLists(run, { taskName: 'autogluon-models-training-3' });
      mockFetchS3File.mockResolvedValue(blob);
      renderWithRun(run);

      await userEvent.click(screen.getByTestId('run-notebook-download-button'));

      await waitFor(() => {
        expect(mockFetchS3File).toHaveBeenCalledWith(
          'test-ns',
          key,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(downloadBlobMock).toHaveBeenCalledWith(blob, 'automl_experiment_notebook.ipynb');
      });
    });

    it('should discover and download the time-series run notebook from its root', async () => {
      const blob = new Blob(['notebook']);
      const timeSeriesRun = createMockPipelineRun(undefined, {
        task_type: 'timeseries',
      } as Partial<ConfigureSchema>);
      const key = mockNestedArtifactLists(timeSeriesRun);
      mockFetchS3File.mockResolvedValue(blob);
      renderWithRun(timeSeriesRun);

      const button = screen.getByTestId('run-notebook-download-button');
      expect(button).not.toHaveAttribute('aria-disabled', 'true');
      await userEvent.click(button);

      await waitFor(() => {
        expect(mockFetchS3File).toHaveBeenCalledWith(
          'test-ns',
          key,
          expect.objectContaining({ signal: expect.any(AbortSignal) }),
        );
        expect(downloadBlobMock).toHaveBeenCalledWith(blob, 'automl_experiment_notebook.ipynb');
      });
    });

    it('should show the existing danger alert and not track a failed download', async () => {
      const run = tabularRun();
      mockNestedArtifactLists(run);
      mockFetchS3File.mockRejectedValue(new Error('S3 connection failed'));
      renderWithRun(run);

      await userEvent.click(screen.getByTestId('run-notebook-download-button'));

      expect(await screen.findByText('Run notebook download failed')).toBeInTheDocument();
      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Run Notebook Downloaded',
        expect.anything(),
      );
    });

    it('should abort and ignore a pending download after the route changes', async () => {
      const run = tabularRun();
      let resolveDownload: (value: Blob) => void = () => undefined;
      const pendingDownload = new Promise<Blob>((resolve) => {
        resolveDownload = resolve;
      });
      mockNestedArtifactLists(run);
      mockFetchS3File.mockReturnValue(pendingDownload);
      const renderResult = renderWithRun(run);

      await userEvent.click(screen.getByTestId('run-notebook-download-button'));
      const controller = mockFetchS3File.mock.calls[0][2].signal as AbortSignal;

      mockUseParams.mockReturnValue({ namespace: 'other-ns', runId: 'run-456' });
      renderResult.rerender(
        <QueryClientProvider client={createTestQueryClient()}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(controller.aborted).toBe(true);
      resolveDownload(new Blob(['stale notebook']));
      await waitFor(() => {
        expect(downloadBlobMock).not.toHaveBeenCalled();
        expect(trackEvent).not.toHaveBeenCalledWith(
          'AutoML Run Notebook Downloaded',
          expect.anything(),
        );
        expect(screen.queryByText('Run notebook download failed')).not.toBeInTheDocument();
      });
    });

    it('should abort and ignore a pending download after unmount', async () => {
      const run = tabularRun();
      let rejectDownload: (reason?: unknown) => void = () => undefined;
      const pendingDownload = new Promise<Blob>((_, reject) => {
        rejectDownload = reject;
      });
      mockNestedArtifactLists(run);
      mockFetchS3File.mockReturnValue(pendingDownload);
      const { unmount } = renderWithRun(run);

      await userEvent.click(screen.getByTestId('run-notebook-download-button'));
      const controller = mockFetchS3File.mock.calls[0][2].signal as AbortSignal;
      unmount();

      expect(controller.aborted).toBe(true);
      rejectDownload(new Error('stale download failed'));
      await pendingDownload.catch(() => undefined);

      expect(downloadBlobMock).not.toHaveBeenCalled();
      expect(trackEvent).not.toHaveBeenCalledWith(
        'AutoML Run Notebook Downloaded',
        expect.anything(),
      );
    });
  });

  describe('AutoML Results Viewed tracking', () => {
    it('should fire with entrySource from location state when navigated from the experiments list', () => {
      mockUseLocation.mockReturnValue({ state: { entrySource: 'experimentsList' } });
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(trackEvent).toHaveBeenCalledWith('AutoML Results Viewed', {
        entrySource: 'experimentsList',
      });
    });

    it('should fall back to entrySource: other when location state is missing/invalid', () => {
      mockUseLocation.mockReturnValue({ state: null });
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(trackEvent).toHaveBeenCalledWith('AutoML Results Viewed', {
        entrySource: 'other',
      });
    });

    it('should not fire again on re-renders for the same run', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: createMockPipelineRun(),
        isPending: false,
        isFetching: false,
        isError: false,
        error: null,
      });

      const { rerender } = renderPage();
      rerender(
        <QueryClientProvider client={createTestQueryClient()}>
          <AutomlResultsPage />
        </QueryClientProvider>,
      );

      expect(trackEvent).toHaveBeenCalledTimes(1);
    });

    it('should not fire while the pipeline run has not yet loaded', () => {
      mockUsePipelineRunQuery.mockReturnValue({
        data: undefined,
        isPending: true,
        isFetching: false,
        isError: false,
        error: null,
      });

      renderPage();

      expect(trackEvent).not.toHaveBeenCalled();
    });
  });
});
