/* eslint-disable camelcase */
import * as React from 'react';
import { screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';

import StartEvaluationRunPage from '~/app/pages/StartEvaluationRunPage';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import type { Collection, FlatBenchmark } from '~/app/types';
import type { ReconfigureFormData } from '~/app/utils/extractReconfigureData';
import { testDataRefDefaultValues } from '~/app/schemas/testDataRef.schema';

const { mockTrackEvent, render } = setupTrackingTest();

type SelectionResult = {
  benchmark: FlatBenchmark | undefined;
  dataLoaded: boolean;
  loadError: Error | undefined;
};

const mockUseEvaluationSelection = jest.fn<SelectionResult, [string | undefined, boolean?]>();

jest.mock('~/app/hooks/useEvaluationSelection', () => ({
  useEvaluationSelection: (...args: [string | undefined, boolean?]) =>
    mockUseEvaluationSelection(...args),
}));

jest.mock('~/app/hooks/useNamespaceSelectorWithPersistence', () => ({
  useNamespaceSelectorWithPersistence: () => ({
    namespaces: [{ name: 'test-ns', displayName: 'Test Project' }],
    namespacesLoaded: true,
  }),
}));

jest.mock('@odh-dashboard/internal/concepts/mlflow', () => {
  const actualReact = jest.requireActual<typeof import('react')>('react');
  const MlflowExperimentSelector = () =>
    actualReact.createElement(
      'button',
      { type: 'button', 'data-testid': 'mlflow-experiment-selector-probe' },
      'MLflow experiment selector',
    );
  return {
    MlflowExperimentSelector,
    useMlflowExperiments: () => ({ data: [{ name: 'EvalHub' }], loaded: true }),
  };
});

jest.mock('~/app/hooks/useInferenceServices', () => ({
  useInferenceServices: () => ({
    inferenceServices: [],
    loaded: true,
    loadError: undefined,
    warning: undefined,
  }),
}));

jest.mock('~/app/hooks/useConnectionValidation', () => ({
  useConnectionValidation: () => ({
    connectionValidation: { status: 'idle' },
    setConnectionValidation: jest.fn(),
    handleVerifyConnection: jest.fn(),
  }),
}));

jest.mock('~/app/hooks/useHardwareProfiles', () => ({
  useHardwareProfiles: () => ({ profiles: [], loaded: true, error: undefined }),
}));

jest.mock('~/app/hooks/useKueueAvailability', () => ({
  useKueueAvailability: () => ({ availability: undefined, loaded: true, error: undefined }),
}));

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    success: jest.fn(),
    error: jest.fn(),
  }),
}));

jest.mock('~/app/api/k8s', () => ({
  createEvaluationJob: jest.fn(() => () => Promise.resolve({})),
}));

jest.mock('@odh-dashboard/ui-core', () => ({
  ...jest.requireActual('@odh-dashboard/ui-core'),
  ...require('~/__tests__/unit/testUtils/mocks').mockApplicationsPageModule(),
}));

const benchmark: FlatBenchmark = {
  id: 'benchmark-a',
  name: 'Benchmark A',
  providerId: 'provider-a',
  providerName: 'Provider A',
};

const collection: Collection = {
  resource: { id: 'collection-a' },
  name: 'My collection',
  benchmarks: [{ id: 'benchmark-a', provider_id: 'provider-b' }],
};

const reconfigureValues: ReconfigureFormData = {
  evaluationName: 'Reconfigured eval',
  sourceMode: 'model',
  modelSelection: 'cluster',
  modelName: '',
  selectedInferenceService: undefined,
  endpointUrl: '',
  apiKeySecretRef: '',
  sourceName: '',
  datasetUrl: '',
  accessToken: '',
  testDataRef: { ...testDataRefDefaultValues },
  benchmark,
  collection: undefined,
  isCollectionFlow: false,
  threshold: 0.5,
  primaryMetric: undefined,
  additionalArgs: '',
  experimentName: undefined,
  hardwareProfile: undefined,
  queue: undefined,
};

type PageProps = React.ComponentProps<typeof StartEvaluationRunPage>;

const renderPage = (props: PageProps = {}) => render(getPageTree(props));

const getPageTree = (props: PageProps = {}) => (
  <MemoryRouter initialEntries={['/evaluation/test-ns/create/start?type=benchmark']}>
    <Routes>
      <Route
        path="/evaluation/:namespace/create/start"
        element={<StartEvaluationRunPage {...props} />}
      />
    </Routes>
  </MemoryRouter>
);

describe('StartEvaluationRunPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseEvaluationSelection.mockReturnValue({
      benchmark,
      dataLoaded: true,
      loadError: undefined,
    });
  });

  it('should prefill the evaluation name with the benchmark name and date/time', () => {
    renderPage();

    expect((screen.getByTestId('evaluation-name-input') as HTMLInputElement).value).toMatch(
      /^Benchmark A - .+/,
    );
  });

  it('should prefill the evaluation name from reconfigure values', () => {
    renderPage({ initialValues: reconfigureValues, sourceJobId: 'job-123' });

    expect(screen.getByTestId('evaluation-name-input')).toHaveValue('Reconfigured eval');
  });

  it('should track job create opened when the full-page create form loads', () => {
    renderPage();

    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
    expect(mockTrackEvent).toHaveBeenCalledWith(
      EVAL_HUB_EVENTS.JOB_CREATE_OPENED,
      expect.objectContaining({
        surface: 'create_run_page',
        collection_type: 'unknown',
        provider_type: 'provider-a',
      }),
      expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
    );
  });

  it('should track job create opened only once per page opening', () => {
    const { rerender } = renderPage();
    expect(mockTrackEvent).toHaveBeenCalledTimes(1);

    // A new selection object identity on a later render must not re-emit.
    mockUseEvaluationSelection.mockReturnValue({
      benchmark: { ...benchmark },
      dataLoaded: true,
      loadError: undefined,
    });
    rerender(getPageTree());

    expect(mockTrackEvent).toHaveBeenCalledTimes(1);
  });

  it('should not track job create opened while the selection is loading', () => {
    mockUseEvaluationSelection.mockReturnValue({
      benchmark: undefined,
      dataLoaded: false,
      loadError: undefined,
    });

    renderPage();

    expect(screen.getByLabelText('Loading evaluation data')).toBeInTheDocument();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should not track job create opened when a direct URL visit has no benchmark selection', () => {
    mockUseEvaluationSelection.mockReturnValue({
      benchmark: undefined,
      dataLoaded: true,
      loadError: undefined,
    });

    renderPage();

    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should not track job create opened when the selection fails to load', () => {
    mockUseEvaluationSelection.mockReturnValue({
      benchmark: undefined,
      dataLoaded: true,
      loadError: new Error('Selection load failed'),
    });

    renderPage();

    expect(screen.getByTestId('start-evaluation-load-error')).toBeInTheDocument();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should not track job create opened for the reconfigure flow', () => {
    renderPage({ initialValues: reconfigureValues, sourceJobId: 'job-123' });

    expect(screen.getByTestId('start-evaluation-form')).toBeInTheDocument();
    expect(screen.getByText('Benchmark threshold')).toBeInTheDocument();
    expect(mockTrackEvent).not.toHaveBeenCalled();
  });

  it('should retain collection data when reconfiguring a collection evaluation', () => {
    renderPage({
      initialValues: {
        ...reconfigureValues,
        benchmark: undefined,
        collection,
        isCollectionFlow: true,
      },
      sourceJobId: 'job-collection',
    });

    expect(screen.getByText('Collection')).toBeInTheDocument();
    expect(screen.getByText('My collection')).toBeInTheDocument();
    expect(screen.queryByText('Collection threshold')).not.toBeInTheDocument();
    expect(screen.queryByTestId('benchmark-threshold')).not.toBeInTheDocument();
    expect(screen.queryByTestId('primary-scorer-metric-toggle')).not.toBeInTheDocument();
  });

  it('should not show a collection threshold for GuideLLM throughput', () => {
    renderPage({
      initialValues: {
        ...reconfigureValues,
        benchmark: undefined,
        collection: {
          ...collection,
          benchmarks: [
            {
              id: 'throughput',
              provider_id: 'guidellm',
              primary_score: { metric: 'accuracy', lower_is_better: false },
            },
          ],
        },
        isCollectionFlow: true,
      },
      sourceJobId: 'job-guidellm',
    });

    expect(
      screen.queryByRole('spinbutton', { name: 'Collection threshold' }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('slider')).not.toBeInTheDocument();
  });
});
