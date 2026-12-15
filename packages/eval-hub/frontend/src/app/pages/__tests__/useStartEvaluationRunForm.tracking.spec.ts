/* eslint-disable camelcase */
import { act, waitFor } from '@testing-library/react';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { setupTrackingTest } from '~/__tests__/unit/testUtils/setupTrackingTest';

import { createEvaluationJob, getInfo, validateHardwareProfiles } from '~/app/api/k8s';
import { EVAL_HUB_EVENTS } from '~/app/tracking/evalhubTrackingConstants';
import { mockEvaluationJob } from '~/__tests__/unit/testUtils/mockEvaluationData';
import type { ReconfigureFormData } from '~/app/utils/extractReconfigureData';
import { testDataRefDefaultValues } from '~/app/schemas/testDataRef.schema';
import type {
  FlatBenchmark,
  Collection,
  HardwareProfileInfo,
  InferenceServiceItem,
  KueueAvailability,
} from '~/app/types';
import {
  useStartEvaluationRunForm,
  EXTERNAL_ENDPOINT_VALUE,
} from '~/app/pages/useStartEvaluationRunForm';

const { mockTrackEvent, renderHook } = setupTrackingTest();

const mockNavigate = jest.fn();
let mockHardwareProfilesLoaded = true;
let mockKueueAvailabilityLoaded = true;
let mockHardwareProfiles: HardwareProfileInfo[] = [];
let mockKueueAvailability: KueueAvailability | undefined;
let mockHardwareProfilesError: Error | undefined;
let mockHardwareProfileCompatibilityError: Error | undefined;
let mockKueueAvailabilityError: Error | undefined;
const mockNotificationError = jest.fn();
const mockNotificationWarning = jest.fn();

jest.mock('react-router-dom', () => ({
  useNavigate: jest.fn(() => mockNavigate),
}));

jest.mock('~/app/api/k8s', () => ({
  createEvaluationJob: jest.fn(() => () => Promise.resolve({})),
  getInfo: jest.fn(() => () => Promise.resolve({ hardware_profiles: [] })),
  validateHardwareProfiles: jest.fn(() => () => Promise.resolve({ items: [] })),
}));

jest.mock('~/app/hooks/useNotification', () => ({
  useNotification: () => ({
    success: jest.fn(),
    error: mockNotificationError,
    warning: mockNotificationWarning,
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
  useHardwareProfiles: () => ({
    profiles: mockHardwareProfiles,
    loaded: mockHardwareProfilesLoaded,
    error: mockHardwareProfilesError,
    compatibilityError: mockHardwareProfileCompatibilityError,
  }),
}));

jest.mock('~/app/hooks/useKueueAvailability', () => ({
  useKueueAvailability: () => ({
    availability: mockKueueAvailability,
    loaded: mockKueueAvailabilityLoaded,
    error: mockKueueAvailabilityError,
  }),
}));

const expectTracked = (eventName: string, properties: unknown): void => {
  expect(mockTrackEvent).toHaveBeenCalledWith(
    eventName,
    expect.objectContaining(properties),
    expect.objectContaining({ pageContextPolicy: expect.any(Function) }),
  );
};
const mockCreateEvaluationJob = jest.mocked(createEvaluationJob);
const mockGetInfo = jest.mocked(getInfo);
const mockValidateHardwareProfiles = jest.mocked(validateHardwareProfiles);

const mockBenchmark: FlatBenchmark = {
  id: 'arc_easy',
  name: 'ARC Easy',
  providerId: 'prov-1',
  providerName: 'Provider 1',
  metrics: ['accuracy', 'f1_score'],
  primary_score: { metric: 'accuracy', lower_is_better: false },
  pass_criteria: { threshold: 0.7 },
};

const mockCollection: Collection = {
  resource: { id: 'col-1' },
  name: 'My Collection',
  pass_criteria: { threshold: 0.8 },
  benchmarks: [{ id: 'mmlu', provider_id: 'lm_harness' }],
};

const mockInferenceServices: InferenceServiceItem[] = [
  { name: 'model-a', url: 'http://model-a.svc:8080', ready: true },
  { name: 'model-b', url: 'http://model-b.svc:8080', ready: true },
];

const mockCompatibleHardwareProfile: HardwareProfileInfo = {
  name: 'gpu-small',
  display_name: 'GPU small',
  scheduling_type: 'queue',
  queue_name: 'gpu-default',
  identifiers: [],
};

const mockKueueEnabled: KueueAvailability = {
  enabled: true,
  scheduling_ready: true,
};

const reconfigureValues: ReconfigureFormData = {
  evaluationName: 'Reconfigured evaluation',
  sourceMode: 'model',
  modelSelection: 'cluster',
  modelName: 'model-a',
  selectedInferenceService: mockInferenceServices[0],
  endpointUrl: mockInferenceServices[0].url ?? '',
  apiKeySecretRef: '',
  sourceName: '',
  datasetUrl: '',
  accessToken: '',
  testDataRef: { ...testDataRefDefaultValues },
  benchmark: mockBenchmark,
  collection: undefined,
  isCollectionFlow: false,
  threshold: 70,
  primaryMetric: 'accuracy',
  additionalArgs: '',
  experimentName: 'EvalHub',
  hardwareProfile: mockCompatibleHardwareProfile.name,
  queue: mockCompatibleHardwareProfile.queue_name,
};

const collectionReconfigureValues: ReconfigureFormData = {
  ...reconfigureValues,
  benchmark: undefined,
  collection: mockCollection,
  isCollectionFlow: true,
  // Hydrated from a collection benchmark; the empty secret ref fails
  // single-benchmark form validation.
  testDataRef: {
    ...testDataRefDefaultValues,
    source: 's3',
    bucket: 'legacy-bucket',
    key: 'data.jsonl',
    secretRef: '',
  },
};

const defaultFormParams = {
  namespace: 'test-ns',
  benchmark: mockBenchmark,
  collection: undefined as Collection | undefined,
  isCollectionFlow: false,
  experiments: [],
  experimentsLoaded: true,
};

const renderForm = (overrides = {}) =>
  renderHook(() => useStartEvaluationRunForm({ ...defaultFormParams, ...overrides }));

describe('useStartEvaluationRunForm - Tracking Events', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateEvaluationJob.mockReturnValue(() => Promise.resolve(mockEvaluationJob()));
    mockGetInfo.mockReturnValue(() =>
      Promise.resolve({ hardware_profiles: [mockCompatibleHardwareProfile] }),
    );
    mockValidateHardwareProfiles.mockReturnValue(() => Promise.resolve({ items: [] }));
    mockHardwareProfilesLoaded = true;
    mockKueueAvailabilityLoaded = true;
    mockHardwareProfiles = [];
    mockKueueAvailability = undefined;
    mockHardwareProfilesError = undefined;
    mockHardwareProfileCompatibilityError = undefined;
    mockKueueAvailabilityError = undefined;
  });

  it.each([undefined, reconfigureValues])(
    'should leave initialized create and reconfigure forms pristine',
    async (initialValues) => {
      const { result } = renderForm({ initialValues });
      await waitFor(() => expect(result.current.experimentMode).toBe('new'));
      expect(result.current.isDirty).toBe(false);
    },
  );

  it.each([
    [
      'name',
      (form: ReturnType<typeof useStartEvaluationRunForm>) => form.setEvaluationName('Edited'),
    ],
    [
      'model',
      (form: ReturnType<typeof useStartEvaluationRunForm>) =>
        form.handleModelDropdownSelect('model-a', mockInferenceServices),
    ],
    [
      'source',
      (form: ReturnType<typeof useStartEvaluationRunForm>) => form.handleSourceModeChange('agent'),
    ],
    [
      'endpoint',
      (form: ReturnType<typeof useStartEvaluationRunForm>) =>
        form.setEndpointUrl('https://model.example.com'),
    ],
    [
      'threshold',
      (form: ReturnType<typeof useStartEvaluationRunForm>) => form.handleThresholdChange(42),
    ],
    [
      'metric',
      (form: ReturnType<typeof useStartEvaluationRunForm>) =>
        form.handlePrimaryMetricChange('f1_score'),
    ],
    [
      'test data',
      (form: ReturnType<typeof useStartEvaluationRunForm>) =>
        form.setTestDataRef({ ...testDataRefDefaultValues, bucket: 'edited' }),
    ],
    [
      'hardware',
      (form: ReturnType<typeof useStartEvaluationRunForm>) =>
        form.setHardwareProfile(mockCompatibleHardwareProfile.name),
    ],
  ] as const)('should mark a user change to %s dirty', async (_field, edit) => {
    mockHardwareProfiles = [mockCompatibleHardwareProfile];
    const { result } = renderForm();
    expect(result.current.isDirty).toBe(false);
    await act(async () => edit(result.current));
    expect(result.current.isDirty).toBe(true);
  });

  it('should clear the dirty state when an edit is reverted', async () => {
    const { result } = renderForm();
    const originalName = result.current.evaluationName;
    await act(async () => result.current.setEvaluationName('Edited'));
    expect(result.current.isDirty).toBe(true);
    await act(async () => result.current.setEvaluationName(originalName));
    expect(result.current.isDirty).toBe(false);
  });

  it('should remain invalid while hardware profile data is loading', () => {
    mockHardwareProfilesLoaded = false;
    const renderResult = renderForm();

    expect(renderResult.result.current.isValid).toBe(false);
  });

  it.each([-1, 1.5])(
    'should block submission when a dedicated benchmark parameter is invalid (%s)',
    async (value) => {
      const renderResult = renderForm({
        benchmarkParameterValues: { num_examples: value },
        benchmarkParameterKeys: ['num_examples'],
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
      });

      await waitFor(() => {
        expect(renderResult.result.current.benchmarkParameterErrors).toEqual({
          num_examples: 'Enter a non-negative whole number.',
        });
      });
      expect(renderResult.result.current.isValid).toBe(false);

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
    },
  );

  it('should reject advanced JSON that duplicates a dedicated benchmark parameter', async () => {
    const renderResult = renderForm({ benchmarkParameterKeys: ['num_examples'] });

    act(() => {
      renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      renderResult.result.current.setShowAdditionalArgs(true);
      renderResult.result.current.handleAdditionalArgsTextChange(
        {} as React.ChangeEvent<HTMLTextAreaElement>,
        '{"num_examples": 5}',
      );
    });

    await act(async () => {
      await renderResult.result.current.handleSubmit();
    });

    expect(mockNotificationError).toHaveBeenCalledWith(
      'Conflicting benchmark parameters',
      'Use the dedicated fields for num_examples. Remove them from the advanced JSON.',
    );
    expectTracked(EVAL_HUB_EVENTS.JOB_CREATE_VALIDATION_FAILED, {
      validation_error_category: 'duplicate_benchmark_parameter_keys',
    });
    expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
  });

  it('allows submission without a HardwareProfile in a Kueue-managed namespace', async () => {
    mockHardwareProfiles = [mockCompatibleHardwareProfile];
    mockKueueAvailability = mockKueueEnabled;
    const renderResult = renderForm();

    act(() => {
      renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      renderResult.result.current.setExperimentMode('new');
      renderResult.result.current.setNewExperimentName('EvalHub');
    });

    await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
    expect(renderResult.result.current.hardwareProfile).toBeUndefined();

    await act(async () => {
      await renderResult.result.current.handleSubmit();
    });

    expect(mockGetInfo).not.toHaveBeenCalled();
    expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
    expect(mockCreateEvaluationJob.mock.calls[0][2]).not.toHaveProperty('hardware_config');
  });

  it('stays submittable when a Kueue-managed namespace has no compatible profiles', async () => {
    mockKueueAvailability = mockKueueEnabled;
    const renderResult = renderForm();

    act(() => {
      renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      renderResult.result.current.setExperimentMode('new');
      renderResult.result.current.setNewExperimentName('EvalHub');
    });

    await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
    expect(renderResult.result.current.hardwareProfile).toBeUndefined();
  });

  it('stays submittable when Kueue or HardwareProfiles cannot be loaded', async () => {
    mockKueueAvailability = mockKueueEnabled;
    mockHardwareProfilesError = new Error('Unable to load HardwareProfiles');
    const renderResult = renderForm();

    act(() => {
      renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      renderResult.result.current.setExperimentMode('new');
      renderResult.result.current.setNewExperimentName('EvalHub');
    });

    await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
    expect(renderResult.result.current.hardwareProfile).toBeUndefined();
  });

  describe('Evaluations Run Source Selected', () => {
    it('should fire source selected event when switching to model mode', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleSourceModeChange('model');
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_SOURCE_SELECTED, {
        sourceType: 'model',
      });
    });

    it('should fire source selected event when switching to agent mode', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleSourceModeChange('agent');
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_SOURCE_SELECTED, {
        sourceType: 'agent',
      });
    });

    it('should fire source selected event when switching to prerecorded mode', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleSourceModeChange('prerecorded');
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_SOURCE_SELECTED, {
        sourceType: 'prerecorded',
      });
    });

    it('should fire exactly one event per source change', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleSourceModeChange('agent');
      });

      const sourceSelectedCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.RUN_SOURCE_SELECTED,
      );
      expect(sourceSelectedCalls).toHaveLength(1);
    });
  });

  describe('Evaluations Run Model Selected', () => {
    it('should fire model selected event when selecting a cluster model', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_MODEL_SELECTED, {
        selectedModel: 'model-a',
        isExternal: false,
      });
    });

    it('should fire model selected event when selecting external endpoint', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect(
          EXTERNAL_ENDPOINT_VALUE,
          mockInferenceServices,
        );
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_MODEL_SELECTED, {
        selectedModel: 'Other (External endpoint)',
        isExternal: true,
      });
    });

    it('should not fire model selected event when value is undefined', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect(undefined, mockInferenceServices);
      });

      const modelSelectedCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.RUN_MODEL_SELECTED,
      );
      expect(modelSelectedCalls).toHaveLength(0);
    });
  });

  describe('Evaluations Run Threshold Changed', () => {
    it('should fire threshold changed event with value and benchmark name', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleThresholdChange(85);
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_THRESHOLD_CHANGED, {
        thresholdValue: 85,
        benchmarkName: 'ARC Easy',
      });
    });

    it('should fire event on each threshold change', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleThresholdChange(50);
      });
      act(() => {
        renderResult.result.current.handleThresholdChange(75);
      });

      const thresholdCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.RUN_THRESHOLD_CHANGED,
      );
      expect(thresholdCalls).toHaveLength(2);
      expect(thresholdCalls[0][1]).toEqual(expect.objectContaining({ thresholdValue: 50 }));
      expect(thresholdCalls[1][1]).toEqual(expect.objectContaining({ thresholdValue: 75 }));
    });
  });

  describe('Evaluations Run Metric Selected', () => {
    it('should fire metric selected event with isDefault true when selecting default metric', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handlePrimaryMetricChange('accuracy');
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_METRIC_SELECTED, {
        metricName: 'accuracy',
        isDefault: true,
        benchmarkName: 'ARC Easy',
      });
    });

    it('should preserve the threshold when reselecting the current metric', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleThresholdChange(80);
      });
      act(() => {
        renderResult.result.current.handlePrimaryMetricChange('accuracy');
      });

      expect(renderResult.result.current.threshold).toBe(80);
    });

    it('should fire metric selected event with isDefault false when selecting non-default metric', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handlePrimaryMetricChange('f1_score');
      });

      expectTracked(EVAL_HUB_EVENTS.RUN_METRIC_SELECTED, {
        metricName: 'f1_score',
        isDefault: false,
        benchmarkName: 'ARC Easy',
      });
    });

    it('should reset the threshold to the default when switching to another metric', () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleThresholdChange(80);
      });
      act(() => {
        renderResult.result.current.handlePrimaryMetricChange('f1_score');
      });

      expect(renderResult.result.current.threshold).toBe(70);
    });

    it('should convert the default threshold to the newly selected metric scale', () => {
      const mixedScaleBenchmark: FlatBenchmark = {
        ...mockBenchmark,
        metrics: ['pct_stereotype', 'likelihood_diff'],
        primary_score: { metric: 'pct_stereotype', lower_is_better: false },
        pass_criteria: { threshold: 0.6 },
      };
      const renderResult = renderForm({ benchmark: mixedScaleBenchmark });

      expect(renderResult.result.current.threshold).toBe(60);

      act(() => {
        renderResult.result.current.handlePrimaryMetricChange('likelihood_diff');
      });

      expect(renderResult.result.current.threshold).toBe(0.6);
    });
  });

  describe('Evaluations Run Parameter Changed', () => {
    it('should fire parameter changed events for each parameter on submit', async () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.setShowAdditionalArgs(true);
      });

      await act(async () => {
        renderResult.result.current.handleAdditionalArgsTextChange(
          {} as React.ChangeEvent<HTMLTextAreaElement>,
          '{"num_examples": 10, "temperature": 0.5}',
        );
      });

      act(() => {
        renderResult.result.current.setEvaluationName('Test Eval');
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      const paramCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.RUN_PARAMETER_CHANGED,
      );
      expect(paramCalls).toHaveLength(2);

      expect(paramCalls[0][1]).toEqual({
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'prov-1',
        parameterName: 'num_examples',
        parameterValueShape: 'number',
        benchmarkName: 'ARC Easy',
        isDefault: false,
      });

      expect(paramCalls[1][1]).toEqual({
        event_source: 'evalhub_ui',
        collection_type: 'unknown',
        provider_type: 'prov-1',
        parameterName: 'temperature',
        parameterValueShape: 'number',
        benchmarkName: 'ARC Easy',
        isDefault: false,
      });
    });

    it('should not fire parameter changed events when no additional args are provided', async () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      const paramCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.RUN_PARAMETER_CHANGED,
      );
      expect(paramCalls).toHaveLength(0);
    });
  });

  describe('Successful evaluation run submission', () => {
    it('should navigate to the Runs tab after submitting the form', async () => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockNavigate).toHaveBeenCalledWith({
        pathname: '/evaluation/test-ns',
        search: '?tab=runs',
      });
    });
  });

  describe('Evaluation run cancellation', () => {
    it('should track cancellation and notify the parent when a close handler is provided', () => {
      const onCancel = jest.fn();
      const renderResult = renderForm({ trackingSource: 'copy_suite', onCancel });

      act(() => {
        renderResult.result.current.setEvaluationName('Copied suite evaluation');
        renderResult.result.current.setShowAdditionalArgs(true);
        renderResult.result.current.handleAdditionalArgsTextChange(
          {} as React.ChangeEvent<HTMLTextAreaElement>,
          '{"num_examples": 10}',
        );
      });

      act(() => {
        renderResult.result.current.handleCancel();
      });

      expectTracked(EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED, {
        source: 'copy_suite',
        evaluationName: 'Copied suite evaluation',
        sourceType: 'model',
        hasAPIKey: false,
        hasAdditionalArguments: true,
        outcome: TrackingOutcome.cancel,
      });
      expect(onCancel).toHaveBeenCalledTimes(1);
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('Evaluation run submission', () => {
    it.each([
      ['http://model-a.svc:8080', 'http://model-a.svc:8080/v1'],
      ['http://model-a.svc:8080/', 'http://model-a.svc:8080/v1'],
      ['http://model-a.svc:8080/v1', 'http://model-a.svc:8080/v1'],
      ['http://model-a.svc:8080?key=value', 'http://model-a.svc:8080/v1?key=value'],
      ['http://model-a.svc:8080/#section', 'http://model-a.svc:8080/v1#section'],
      [
        'http://model-a.svc:8080/v1/?key=value#section',
        'http://model-a.svc:8080/v1?key=value#section',
      ],
      [
        'http://model-a.svc:8080/api/?key=value#section',
        'http://model-a.svc:8080/api/v1?key=value#section',
      ],
      ['', ''],
    ])('should submit cluster model URL %s as %s', async (serviceUrl, expectedUrl) => {
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', [
          { ...mockInferenceServices[0], url: serviceUrl },
        ]);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.objectContaining({ model: expect.objectContaining({ url: expectedUrl }) }),
      );
    });

    it('should report an invalid cluster URL and allow a retry', async () => {
      mockHardwareProfiles = [mockCompatibleHardwareProfile];
      mockKueueAvailability = mockKueueEnabled;
      const onRunFailure = jest.fn();
      const renderResult = renderForm({
        collection: mockCollection,
        isCollectionFlow: true,
        onRunFailure,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', [
          { ...mockInferenceServices[0], url: 'not-a-url' },
        ]);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
      // The URL parse error must fire before hardware-profile verification, which sends
      // its own request and would mask the parse failure when it errors.
      expect(mockGetInfo).not.toHaveBeenCalled();
      expect(onRunFailure).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'The selected model endpoint URL is invalid.' }),
        mockCollection,
      );
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Invalid request',
        'The selected model endpoint URL is invalid.',
      );
      expect(renderResult.result.current.isSubmitting).toBe(false);

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
    });

    it('should reject a cluster endpoint URL with an unsupported protocol', async () => {
      const onRunFailure = jest.fn();
      const renderResult = renderForm({
        collection: mockCollection,
        isCollectionFlow: true,
        onRunFailure,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', [
          { ...mockInferenceServices[0], url: 'ftp://model-a.svc:21' },
        ]);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
      expect(onRunFailure).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'The selected model endpoint URL is invalid.' }),
        mockCollection,
      );
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Invalid request',
        'The selected model endpoint URL is invalid.',
      );
      expect(renderResult.result.current.isSubmitting).toBe(false);
    });

    it('should preserve a manually entered external endpoint URL', async () => {
      const renderResult = renderForm();
      const externalUrl = 'https://external.example.com/custom/openai?key=value#section';

      act(() => {
        renderResult.result.current.handleModelDropdownSelect(
          EXTERNAL_ENDPOINT_VALUE,
          mockInferenceServices,
        );
        renderResult.result.current.setModelName('external-model');
        renderResult.result.current.setEndpointUrl(externalUrl);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.objectContaining({ model: expect.objectContaining({ url: externalUrl }) }),
      );
    });

    it('should notify the parent and track the configured source after a successful submission', async () => {
      const onSuccess = jest.fn();
      const renderResult = renderForm({ trackingSource: 'copy_suite', onSuccess });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(onSuccess).toHaveBeenCalledTimes(1);
      expectTracked(EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED, {
        source: 'copy_suite',
        outcome: TrackingOutcome.submit,
        success: true,
      });
      expect(mockNavigate).not.toHaveBeenCalled();
    });

    it('should derive submission tracking context from the collection resolved at submit', async () => {
      const systemCollection: Collection = {
        ...mockCollection,
        resource: { id: 'col-1', read_only: true },
      };
      const copiedCollection: Collection = {
        ...mockCollection,
        resource: { id: 'col-2', read_only: false },
      };
      const renderResult = renderForm({
        benchmark: undefined,
        collection: systemCollection,
        isCollectionFlow: true,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit({
          collection: copiedCollection,
          collectionWasCreated: true,
        });
      });

      const runStartedCalls = mockTrackEvent.mock.calls.filter(
        ([event]) => event === EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
      );
      expect(runStartedCalls).toHaveLength(1);
      expect(runStartedCalls[0][1]).toMatchObject({
        collection_type: 'custom',
        provider_type: 'lm_harness',
      });
    });

    it('should clean up a newly created collection copy when the submission is cancelled', async () => {
      const onRunFailure = jest.fn();
      const copiedCollection: Collection = {
        ...mockCollection,
        resource: { id: 'col-2', read_only: false },
      };
      const renderResult = renderForm({
        collection: mockCollection,
        isCollectionFlow: true,
        onRunFailure,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      let rejectJob: (reason?: unknown) => void = () => undefined;
      mockCreateEvaluationJob.mockImplementation(
        () => () =>
          new Promise((_resolve, reject) => {
            rejectJob = reject;
          }),
      );

      let submitted: Promise<void> = Promise.resolve();
      await act(async () => {
        submitted = renderResult.result.current.handleSubmit({
          collection: copiedCollection,
          collectionWasCreated: true,
        });
        await waitFor(() => expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1));
      });

      act(() => {
        renderResult.result.current.handleCancel();
      });
      rejectJob(Object.assign(new Error('The user aborted a request.'), { name: 'AbortError' }));
      await act(async () => {
        await submitted;
      });

      expect(onRunFailure).toHaveBeenCalledWith(expect.anything(), copiedCollection, true);
      expect(renderResult.result.current.isSubmitting).toBe(false);
    });

    it('should submit when advisory compatibility fails and a collection omits provider IDs', async () => {
      mockHardwareProfiles = [mockCompatibleHardwareProfile];
      mockKueueAvailability = mockKueueEnabled;
      mockHardwareProfileCompatibilityError = new Error('Provider lookup unavailable');
      const renderResult = renderForm({
        benchmark: undefined,
        collection: { ...mockCollection, benchmarks: [{ id: 'mmlu' }] },
        isCollectionFlow: true,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockGetInfo).toHaveBeenCalledWith('', 'test-ns');
      expect(mockValidateHardwareProfiles).not.toHaveBeenCalled();
      expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
      expect(mockCreateEvaluationJob.mock.calls[0][2]).toEqual(
        expect.objectContaining({
          hardware_config: { hardware_profile_name: mockCompatibleHardwareProfile.name },
        }),
      );
    });

    it('should submit a profile-backed job when every offered LocalQueue is inactive', async () => {
      mockHardwareProfiles = [
        {
          ...mockCompatibleHardwareProfile,
          queue_availability: {
            status: 'inactive',
            reason: 'ClusterQueueIsInactive',
            message: 'queue is paused',
          },
        },
      ];
      mockKueueAvailability = { ...mockKueueEnabled, scheduling_ready: false };
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockGetInfo).toHaveBeenCalledWith('', 'test-ns');
      expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
      expect(mockCreateEvaluationJob.mock.calls[0][2]).toEqual(
        expect.objectContaining({
          hardware_config: { hardware_profile_name: mockCompatibleHardwareProfile.name },
        }),
      );
    });

    it('should omit stale profile and queue settings when Kueue is disabled during reconfigure', async () => {
      mockKueueAvailability = {
        ...mockKueueEnabled,
        enabled: false,
        scheduling_ready: false,
      };
      const renderResult = renderForm({ initialValues: reconfigureValues });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
      expect(renderResult.result.current.hardwareProfile).toBeUndefined();

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockGetInfo).not.toHaveBeenCalled();
      expect(mockCreateEvaluationJob.mock.calls[0][2]).not.toHaveProperty('hardware_config');
    });

    it('should drop a stale reconfigured profile and stay submittable', () => {
      mockKueueAvailability = mockKueueEnabled;
      mockHardwareProfiles = [{ ...mockCompatibleHardwareProfile, name: 'other-profile' }];
      const renderResult = renderForm({ initialValues: reconfigureValues });

      expect(renderResult.result.current.isValid).toBe(true);
      expect(renderResult.result.current.hardwareProfile).toBeUndefined();
    });

    it('should require reselection when an explicitly reselected initial profile disappears', async () => {
      mockKueueAvailability = mockKueueEnabled;
      const otherProfile: HardwareProfileInfo = {
        ...mockCompatibleHardwareProfile,
        name: 'gpu-large',
        display_name: 'GPU large',
      };
      mockHardwareProfiles = [mockCompatibleHardwareProfile, otherProfile];
      const renderResult = renderForm({ initialValues: reconfigureValues });

      // Selecting another profile and returning to the initial value is still an
      // explicit selection — it must not fall back to the stale-value tolerance.
      act(() => {
        renderResult.result.current.setHardwareProfile(otherProfile.name);
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      // A later /info refresh removes the reselected initial profile.
      mockHardwareProfiles = [otherProfile];
      renderResult.rerender();

      expect(renderResult.result.current.hardwareProfileSelectionLost).toBe(true);
      expect(renderResult.result.current.isValid).toBe(false);
    });

    it('should stay valid when a collection reconfigure hydrates a test-data ref that fails single-benchmark validation', async () => {
      const renderResult = renderForm({
        benchmark: undefined,
        collection: mockCollection,
        isCollectionFlow: true,
        initialValues: collectionReconfigureValues,
      });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
      expect(renderResult.result.current.testDataRefErrors).toBeUndefined();
    });

    it('should preserve a saved raw collection threshold when reconfiguring', async () => {
      const rawCollection: Collection = {
        ...mockCollection,
        pass_criteria: { threshold: 119.5 },
        benchmarks: [
          {
            id: 'throughput',
            provider_id: 'guidellm',
            primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          },
        ],
      };
      const renderResult = renderForm({
        benchmark: undefined,
        collection: rawCollection,
        isCollectionFlow: true,
        initialValues: {
          ...collectionReconfigureValues,
          collection: rawCollection,
          threshold: 119.5,
        },
      });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.objectContaining({ pass_criteria: { threshold: 119.5 } }),
      );
    });

    it('should omit a collection threshold on reconfigure when none was saved on the job', async () => {
      const collectionWithoutThreshold: Collection = {
        ...mockCollection,
        pass_criteria: undefined,
      };
      const renderResult = renderForm({
        benchmark: undefined,
        collection: collectionWithoutThreshold,
        isCollectionFlow: true,
        initialValues: {
          ...collectionReconfigureValues,
          collection: collectionWithoutThreshold,
        },
      });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.not.objectContaining({ pass_criteria: expect.anything() }),
      );
    });

    it('should keep ordinary collection starts on their existing threshold scale', async () => {
      const rawCollection: Collection = {
        ...mockCollection,
        benchmarks: [
          {
            id: 'throughput',
            provider_id: 'guidellm',
            primary_score: { metric: 'output_tokens_per_second', lower_is_better: false },
          },
        ],
      };
      const renderResult = renderForm({
        benchmark: undefined,
        collection: rawCollection,
        isCollectionFlow: true,
      });

      expect(renderResult.result.current.threshold).toBe(80);
      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.objectContaining({ pass_criteria: { threshold: 0.8 } }),
      );
    });

    it('should submit a saved raw collection threshold unchanged on an ordinary start', async () => {
      const rawCollection: Collection = {
        ...mockCollection,
        pass_criteria: { threshold: 119.5 },
      };
      const renderResult = renderForm({
        benchmark: undefined,
        collection: rawCollection,
        isCollectionFlow: true,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));
      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).toHaveBeenCalledWith(
        '',
        'test-ns',
        expect.objectContaining({ pass_criteria: { threshold: 119.5 } }),
      );
    });

    it('should stay invalid when a single-benchmark reconfigure hydrates the same failing test-data ref', async () => {
      const renderResult = renderForm({
        initialValues: {
          ...reconfigureValues,
          testDataRef: collectionReconfigureValues.testDataRef,
        },
      });

      await waitFor(() => expect(renderResult.result.current.testDataRefErrors).toBeDefined());
      expect(renderResult.result.current.isValid).toBe(false);
    });

    it('should stop submission when the selected profile disappears after loading', async () => {
      mockKueueAvailability = mockKueueEnabled;
      mockHardwareProfiles = [mockCompatibleHardwareProfile];
      mockGetInfo.mockReturnValue(() => Promise.resolve({ hardware_profiles: [] }));
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockCreateEvaluationJob).not.toHaveBeenCalled();
      expect(mockNotificationError).toHaveBeenCalledWith(
        'Failed to start evaluation',
        expect.stringContaining('no longer available'),
      );
    });

    it('should warn but still submit when pre-submit revalidation finds the profile incompatible', async () => {
      mockKueueAvailability = mockKueueEnabled;
      mockHardwareProfiles = [mockCompatibleHardwareProfile];
      mockValidateHardwareProfiles.mockReturnValue(() =>
        Promise.resolve({
          items: [
            {
              compatible: false,
              hardware_profile: mockCompatibleHardwareProfile.name,
              mismatches: [
                {
                  provider_id: 'prov-1',
                  resource: 'cpu',
                  required: '4',
                  available: '2',
                  message: 'HardwareProfile provides 2 CPU, but the provider requires at least 4',
                },
              ],
            },
          ],
        }),
      );
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockValidateHardwareProfiles).toHaveBeenCalledWith('', 'test-ns', {
        hardware_profiles: [mockCompatibleHardwareProfile.name],
        provider_ids: ['prov-1'],
      });
      expect(mockNotificationWarning).toHaveBeenCalledWith(
        'Hardware profile may be undersized',
        expect.stringContaining('GPU small'),
      );
      expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
    });

    it('should still submit without a warning when pre-submit compatibility validation fails', async () => {
      mockKueueAvailability = mockKueueEnabled;
      mockHardwareProfiles = [mockCompatibleHardwareProfile];
      mockValidateHardwareProfiles.mockReturnValue(() =>
        Promise.reject(new Error('Validation unavailable')),
      );
      const renderResult = renderForm();

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
        renderResult.result.current.setExperimentMode('new');
        renderResult.result.current.setNewExperimentName('EvalHub');
        renderResult.result.current.setHardwareProfile(mockCompatibleHardwareProfile.name);
      });
      await waitFor(() => expect(renderResult.result.current.isValid).toBe(true));

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(mockNotificationWarning).not.toHaveBeenCalled();
      expect(mockNotificationError).not.toHaveBeenCalled();
      expect(mockCreateEvaluationJob).toHaveBeenCalledTimes(1);
    });

    it('should notify the parent with the active collection after a non-aborted run failure', async () => {
      const runError = new Error('Evaluation service unavailable');
      const onRunFailure = jest.fn();
      mockCreateEvaluationJob.mockReturnValue(() => Promise.reject(runError));
      const renderResult = renderForm({
        collection: mockCollection,
        isCollectionFlow: true,
        onRunFailure,
      });

      act(() => {
        renderResult.result.current.handleModelDropdownSelect('model-a', mockInferenceServices);
      });

      await act(async () => {
        await renderResult.result.current.handleSubmit();
      });

      expect(onRunFailure).toHaveBeenCalledWith(runError, mockCollection);
    });
  });

  describe('No tracking on initial render', () => {
    it('should not fire any tracking events on initial render', () => {
      renderForm();

      expect(mockTrackEvent).not.toHaveBeenCalled();
    });
  });
});
