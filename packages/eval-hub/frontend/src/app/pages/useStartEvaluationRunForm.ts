/* eslint-disable camelcase */
import * as React from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, useWatch } from 'react-hook-form';
import { useNavigate } from 'react-router-dom';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import type { MlflowExperiment } from '@odh-dashboard/internal/concepts/mlflow';
import { createEvaluationJob, getInfo, validateHardwareProfiles } from '~/app/api/k8s';
import {
  EVAL_HUB_EVENTS,
  type RunSourceSelectedProperties,
  type RunModelSelectedProperties,
  type RunThresholdChangedProperties,
  type RunMetricSelectedProperties,
  type RunParameterChangedProperties,
} from '~/app/tracking/evalhubTrackingConstants';
import { useEvalHubTracking } from '~/app/tracking/useEvalHubTracking';
import type { EvalHubTrackingContext } from '~/app/tracking/evalhubTracking';
import buildEvaluationRequest from '~/app/utils/buildEvaluationRequest';
import { normalizeInferenceServiceUrl } from '~/app/utils/modelCompatibility';
import type { ReconfigureFormData } from '~/app/utils/extractReconfigureData';
import { parseS3DatasetUrl } from '~/app/utils/s3DatasetUrl';
import { getUrlValidationError } from '~/app/utils/validationUtils';
import getErrorTitle from '~/app/utils/getErrorTitle';
import {
  getThresholdInputValue,
  getThresholdRequestValue,
  normalizeThreshold,
} from '~/app/utilities/evaluationUtils';
import { evaluationsBaseRoute } from '~/app/routes';
import { useNotification } from '~/app/hooks/useNotification';
import { useConnectionValidation } from '~/app/hooks/useConnectionValidation';
import { useHardwareProfiles } from '~/app/hooks/useHardwareProfiles';
import { useKueueAvailability } from '~/app/hooks/useKueueAvailability';
import {
  benchmarkParameterValuesSchema,
  startEvaluationRunDefaultValues,
  startEvaluationRunSchema,
  type StartEvaluationRunFormValues,
} from '~/app/schemas/startEvaluationRun.schema';
import {
  getTestDataRefFieldErrors,
  testDataRefDefaultValues,
  type TestDataRefFormField,
  type TestDataRefFormValues,
} from '~/app/schemas/testDataRef.schema';
import type {
  Collection,
  FlatBenchmark,
  InferenceServiceItem,
  JobPassCriteria,
  SourceMode,
} from '~/app/types';
import { benchmarkRequiresTestData } from '~/app/utilities/testDataRefRequirements';

type ExperimentMode = StartEvaluationRunFormValues['experimentMode'];

const DEFAULT_EXPERIMENT_NAME = 'EvalHub';
const DEFAULT_SUITE_THRESHOLD = 70;

export const EXTERNAL_ENDPOINT_VALUE = '__external__';

const getProviderIds = (
  benchmark: FlatBenchmark | undefined,
  collection: Collection | undefined,
): string[] =>
  Array.from(
    new Set(
      [
        benchmark?.providerId,
        ...(collection?.benchmarks ?? []).map((item) => item.provider_id),
      ].filter((providerId): providerId is string => Boolean(providerId?.trim())),
    ),
  );

const getTrackingContext = (
  benchmark: FlatBenchmark | undefined,
  collection: Collection | undefined,
): EvalHubTrackingContext => ({
  collectionType: collection ? (collection.resource.read_only ? 'system' : 'custom') : 'unknown',
  providerType: benchmark?.providerId ?? collection?.benchmarks?.[0]?.provider_id,
});

type UseStartEvaluationRunFormParams = {
  namespace: string | undefined;
  benchmark?: FlatBenchmark;
  collection: Collection | undefined;
  isCollectionFlow: boolean;
  benchmarkParameterValues?: Record<string, unknown>;
  benchmarkParameterKeys?: string[];
  allowDeferredCollection?: boolean;
  experiments: MlflowExperiment[];
  experimentsLoaded: boolean;
  initialValues?: ReconfigureFormData;
  initialRunValues?: Partial<StartEvaluationRunFormValues>;
  defaultEvaluationName?: string;
  defaultSourceMode?: SourceMode;
  trackingSource?: string;
  onSuccess?: () => void;
  onCancel?: () => void;
  onRunFailure?: (
    error: unknown,
    collection?: Collection,
    collectionWasCreated?: boolean,
  ) => unknown | void | Promise<unknown | void>;
};

const buildDefaultEvaluationName = (
  initialValues: ReconfigureFormData | undefined,
  defaultEvaluationName: string | undefined,
  benchmarkName: string | undefined,
): string => {
  if (initialValues) {
    return initialValues.evaluationName;
  }
  if (defaultEvaluationName?.trim()) {
    return defaultEvaluationName.trim();
  }
  const date = new Date().toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  return benchmarkName ? `${benchmarkName} - ${date}` : date;
};

const buildInitialFormValues = ({
  initialValues,
  defaultEvaluationName,
  defaultSourceMode,
  defaultThreshold,
  defaultPrimaryMetric,
  benchmarkName,
}: {
  initialValues?: ReconfigureFormData;
  defaultEvaluationName?: string;
  defaultSourceMode?: SourceMode;
  defaultThreshold: number;
  defaultPrimaryMetric?: string;
  benchmarkName?: string;
}): StartEvaluationRunFormValues => ({
  ...startEvaluationRunDefaultValues,
  evaluationName: buildDefaultEvaluationName(initialValues, defaultEvaluationName, benchmarkName),
  sourceMode: initialValues?.sourceMode ?? defaultSourceMode ?? 'model',
  modelSelection: initialValues?.modelSelection ?? 'cluster',
  selectedInferenceServiceName: initialValues?.selectedInferenceService?.name,
  modelName: initialValues?.modelName ?? '',
  agentName: initialValues?.modelName ?? '',
  endpointUrl: initialValues?.endpointUrl ?? '',
  apiKeySecretRef: initialValues?.apiKeySecretRef ?? '',
  sourceName: initialValues?.sourceName ?? '',
  datasetUrl: initialValues?.datasetUrl ?? '',
  accessToken: initialValues?.accessToken ?? '',
  testDataRef: initialValues?.testDataRef ?? { ...testDataRefDefaultValues },
  experimentMode: 'existing',
  selectedExperimentName: initialValues?.experimentName,
  newExperimentName: '',
  threshold: initialValues?.threshold ?? defaultThreshold,
  primaryMetric: initialValues?.primaryMetric ?? defaultPrimaryMetric,
  showAdditionalArgs: !!initialValues?.additionalArgs,
  additionalArgs: initialValues?.additionalArgs ?? '',
  hardwareProfile: initialValues?.hardwareProfile,
  queue: initialValues?.queue,
});

// eslint-disable-next-line @typescript-eslint/explicit-module-boundary-types
export function useStartEvaluationRunForm({
  namespace,
  benchmark,
  collection,
  isCollectionFlow,
  benchmarkParameterValues,
  benchmarkParameterKeys,
  allowDeferredCollection = false,
  experiments,
  experimentsLoaded,
  initialValues,
  initialRunValues,
  defaultEvaluationName,
  defaultSourceMode,
  trackingSource = 'evaluations_page',
  onSuccess,
  onCancel,
  onRunFailure,
}: UseStartEvaluationRunFormParams) {
  const { trackEvalHubEvent } = useEvalHubTracking();

  const navigate = useNavigate();
  const notification = useNotification();
  const isReconfigure = !!initialValues;

  const availableMetrics = React.useMemo(() => benchmark?.metrics ?? [], [benchmark]);
  const defaultPrimaryMetric = benchmark?.primary_score?.metric ?? availableMetrics[0];

  const getDefaultThresholdForMetric = React.useCallback(
    (metric?: string) => {
      if (collection?.pass_criteria) {
        return normalizeThreshold(collection.pass_criteria.threshold);
      }
      if (collection) {
        return DEFAULT_SUITE_THRESHOLD;
      }
      if (benchmark?.pass_criteria) {
        return getThresholdInputValue(benchmark.pass_criteria.threshold, metric);
      }
      return 0;
    },
    [benchmark, collection],
  );

  const defaultThreshold = React.useMemo(
    () => getDefaultThresholdForMetric(defaultPrimaryMetric),
    [defaultPrimaryMetric, getDefaultThresholdForMetric],
  );

  const trackingContext = React.useMemo(
    () => getTrackingContext(benchmark, collection),
    [benchmark, collection],
  );

  const benchmarkDisplayNameRef = React.useRef('');

  const form = useForm<StartEvaluationRunFormValues>({
    mode: 'onChange',
    resolver: zodResolver(startEvaluationRunSchema),
    defaultValues: {
      ...buildInitialFormValues({
        initialValues,
        defaultEvaluationName,
        defaultSourceMode,
        defaultThreshold,
        defaultPrimaryMetric,
        benchmarkName: benchmark?.name,
      }),
      ...initialRunValues,
    },
  });

  const {
    availability: kueueAvailability,
    loaded: kueueAvailabilityLoaded,
    error: kueueAvailabilityError,
  } = useKueueAvailability(namespace);
  const providerIds = React.useMemo(
    () => getProviderIds(benchmark, collection),
    [benchmark, collection],
  );
  const {
    profiles: hardwareProfiles,
    loaded: hardwareProfilesQueryLoaded,
    error: hardwareProfilesQueryError,
    compatibilityError: hardwareProfileCompatibilityError,
  } = useHardwareProfiles(namespace, providerIds);
  const hardwareProfilesLoaded = kueueAvailabilityLoaded && hardwareProfilesQueryLoaded;
  const hardwareProfilesError = kueueAvailabilityError ?? hardwareProfilesQueryError;

  const [
    evaluationName,
    sourceMode,
    modelSelection,
    selectedInferenceServiceName,
    modelName,
    agentName,
    endpointUrl,
    apiKeySecretRef,
    sourceName,
    datasetUrl,
    accessToken,
    testDataRef,
    experimentMode,
    selectedExperimentName,
    newExperimentName,
    threshold,
    primaryMetric,
    showAdditionalArgs,
    additionalArgs,
    hardwareProfile,
    queue,
  ] = useWatch({
    control: form.control,
    name: [
      'evaluationName',
      'sourceMode',
      'modelSelection',
      'selectedInferenceServiceName',
      'modelName',
      'agentName',
      'endpointUrl',
      'apiKeySecretRef',
      'sourceName',
      'datasetUrl',
      'accessToken',
      'testDataRef',
      'experimentMode',
      'selectedExperimentName',
      'newExperimentName',
      'threshold',
      'primaryMetric',
      'showAdditionalArgs',
      'additionalArgs',
      'hardwareProfile',
      'queue',
    ],
  });

  const thresholdTouched =
    !!form.formState.dirtyFields.threshold ||
    isReconfigure ||
    initialRunValues?.threshold !== undefined;
  const primaryMetricTouched =
    !!form.formState.dirtyFields.primaryMetric ||
    isReconfigure ||
    initialRunValues?.primaryMetric !== undefined;

  React.useEffect(() => {
    if (!thresholdTouched) {
      form.register('threshold');
      form.resetField('threshold', { defaultValue: defaultThreshold });
    }
  }, [defaultThreshold, thresholdTouched, form]);

  React.useEffect(() => {
    if (!primaryMetricTouched) {
      form.register('primaryMetric');
      form.resetField('primaryMetric', { defaultValue: defaultPrimaryMetric });
    }
  }, [defaultPrimaryMetric, primaryMetricTouched, form]);

  const handleThresholdChange = React.useCallback(
    (value: number) => {
      form.setValue('threshold', value, { shouldDirty: true, shouldValidate: true });

      const props: RunThresholdChangedProperties = {
        thresholdValue: value,
        benchmarkName: benchmarkDisplayNameRef.current,
      };
      trackEvalHubEvent(EVAL_HUB_EVENTS.RUN_THRESHOLD_CHANGED, props, trackingContext);
    },
    [trackEvalHubEvent, form, trackingContext],
  );

  const handlePrimaryMetricChange = React.useCallback(
    (metric: string) => {
      form.setValue('primaryMetric', metric, { shouldDirty: true, shouldValidate: true });
      if (metric !== primaryMetric) {
        form.setValue('threshold', getDefaultThresholdForMetric(metric), {
          shouldDirty: true,
          shouldValidate: true,
        });
      }

      const props: RunMetricSelectedProperties = {
        metricName: metric,
        isDefault: metric === defaultPrimaryMetric,
        benchmarkName: benchmarkDisplayNameRef.current,
      };
      trackEvalHubEvent(EVAL_HUB_EVENTS.RUN_METRIC_SELECTED, props, trackingContext);
    },
    [
      trackEvalHubEvent,
      defaultPrimaryMetric,
      form,
      getDefaultThresholdForMetric,
      primaryMetric,
      trackingContext,
    ],
  );

  const setEvaluationName = React.useCallback(
    (value: string) =>
      form.setValue('evaluationName', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );

  const { connectionValidation, setConnectionValidation, handleVerifyConnection } =
    useConnectionValidation({
      namespace,
      sourceMode,
      endpointUrl,
      apiKeySecretRef,
      modelName,
      agentName,
    });

  const requiresConnectionValidation =
    sourceMode === 'agent' || (sourceMode === 'model' && modelSelection === 'external');

  const selectedInferenceServiceRef = React.useRef<InferenceServiceItem | undefined>(
    initialValues?.selectedInferenceService,
  );

  const handleModelDropdownSelect = React.useCallback(
    (value: string | undefined, inferenceServices: InferenceServiceItem[]) => {
      const isExternal = value === EXTERNAL_ENDPOINT_VALUE;
      if (isExternal) {
        form.setValue('modelSelection', 'external', { shouldDirty: true, shouldValidate: true });
        form.setValue('selectedInferenceServiceName', undefined, {
          shouldDirty: true,
          shouldValidate: true,
        });
        selectedInferenceServiceRef.current = undefined;
      } else {
        form.setValue('modelSelection', 'cluster', { shouldDirty: true, shouldValidate: true });
        const is = inferenceServices.find((s) => s.name === value);
        form.setValue('selectedInferenceServiceName', is?.name, {
          shouldDirty: true,
          shouldValidate: true,
        });
        selectedInferenceServiceRef.current = is;
      }
      setConnectionValidation({ status: 'idle' });

      if (value) {
        const props: RunModelSelectedProperties = {
          selectedModel: isExternal ? 'Other (External endpoint)' : value,
          isExternal,
        };
        trackEvalHubEvent(EVAL_HUB_EVENTS.RUN_MODEL_SELECTED, props, trackingContext);
      }
    },
    [trackEvalHubEvent, form, setConnectionValidation, trackingContext],
  );

  const handleSourceModeChange = React.useCallback(
    (mode: SourceMode) => {
      form.setValue('sourceMode', mode, { shouldDirty: true, shouldValidate: true });
      setConnectionValidation({ status: 'idle' });

      const props: RunSourceSelectedProperties = { sourceType: mode };
      trackEvalHubEvent(EVAL_HUB_EVENTS.RUN_SOURCE_SELECTED, props, trackingContext);
    },
    [trackEvalHubEvent, form, setConnectionValidation, trackingContext],
  );

  const selectedExperiment = React.useMemo(
    () => experiments.find((experiment) => experiment.name === selectedExperimentName),
    [experiments, selectedExperimentName],
  );

  const selectedInferenceService = selectedInferenceServiceRef.current;

  const [experimentAutoSelected, setExperimentAutoSelected] = React.useState(false);
  const experimentManuallyChangedRef = React.useRef(false);

  React.useEffect(() => {
    if (!experimentsLoaded || !namespace || experimentAutoSelected) {
      return;
    }
    setExperimentAutoSelected(true);

    if (experimentManuallyChangedRef.current) {
      return;
    }

    // Async defaults become the pristine baseline, rather than appearing as user edits
    // when React Hook Form next recomputes dirty fields.
    form.register('experimentMode');
    form.register('selectedExperimentName');
    form.register('newExperimentName');

    if (initialValues?.experimentName) {
      const match = experiments.find((e) => e.name === initialValues.experimentName);
      if (match) {
        form.resetField('experimentMode', { defaultValue: 'existing' });
        form.resetField('selectedExperimentName', { defaultValue: match.name });
      } else {
        form.resetField('experimentMode', { defaultValue: 'new' });
        form.resetField('newExperimentName', { defaultValue: initialValues.experimentName });
      }
      return;
    }

    if (experiments.length === 0) {
      form.resetField('experimentMode', { defaultValue: 'new' });
      form.resetField('newExperimentName', { defaultValue: DEFAULT_EXPERIMENT_NAME });
    } else {
      const defaultExp = experiments.find((e) => e.name === DEFAULT_EXPERIMENT_NAME);
      form.resetField('experimentMode', { defaultValue: 'existing' });
      form.resetField('selectedExperimentName', {
        defaultValue: (defaultExp ?? experiments[0]).name,
      });
    }
  }, [experimentsLoaded, experiments, namespace, experimentAutoSelected, initialValues, form]);

  React.useEffect(() => {
    if (
      !experimentAutoSelected ||
      experimentMode !== 'existing' ||
      selectedExperimentName ||
      !experimentsLoaded ||
      experiments.length === 0
    ) {
      return;
    }
    const defaultExp = experiments.find((e) => e.name === DEFAULT_EXPERIMENT_NAME);
    form.resetField('selectedExperimentName', {
      defaultValue: (defaultExp ?? experiments[0]).name,
    });
  }, [
    experimentAutoSelected,
    experimentMode,
    selectedExperimentName,
    experimentsLoaded,
    experiments,
    form,
  ]);

  const [additionalArgsFilename, setAdditionalArgsFilename] = React.useState('');
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const abortControllerRef = React.useRef<AbortController | null>(null);

  React.useEffect(
    () => () => {
      abortControllerRef.current?.abort();
    },
    [],
  );

  const benchmarkDisplayName = React.useMemo(() => {
    if (collection) {
      return collection.name;
    }
    if (benchmark) {
      return benchmark.name;
    }
    return '';
  }, [benchmark, collection]);
  benchmarkDisplayNameRef.current = benchmarkDisplayName;

  const hasBenchmarks =
    allowDeferredCollection ||
    !!benchmark ||
    (!!collection && !!collection.benchmarks && collection.benchmarks.length > 0);

  const [touched, setTouched] = React.useState<Record<string, boolean>>({});

  const markTouched = React.useCallback((field: string) => {
    setTouched((prev) => (prev[field] ? prev : { ...prev, [field]: true }));
  }, []);

  const endpointUrlError = React.useMemo((): string | undefined => {
    if (sourceMode === 'prerecorded') {
      return undefined;
    }
    if (sourceMode === 'model' && modelSelection === 'cluster') {
      return undefined;
    }
    return getUrlValidationError(endpointUrl);
  }, [sourceMode, modelSelection, endpointUrl]);

  const datasetUrlError = React.useMemo((): string | undefined => {
    if (sourceMode !== 'prerecorded') {
      return undefined;
    }
    if (datasetUrl.trim() === '') {
      return 'Dataset URL is required.';
    }
    if (!parseS3DatasetUrl(datasetUrl)) {
      return 'Dataset URL must be an S3 URL in the format s3://bucket-name/path.';
    }
    return undefined;
  }, [sourceMode, datasetUrl]);

  const accessTokenError = React.useMemo((): string | undefined => {
    if (sourceMode !== 'prerecorded') {
      return undefined;
    }
    if (accessToken.trim() === '') {
      return 'Secret name is required.';
    }
    return undefined;
  }, [sourceMode, accessToken]);

  // Computed from values (not formState.errors): the onChange resolver only applies
  // the error for the field that changed, so nested superRefine issues never land
  // in formState for this form.
  const testDataRefRequired = React.useMemo(
    () => benchmarkRequiresTestData(benchmark?.providerId, benchmark?.id),
    [benchmark?.providerId, benchmark?.id],
  );
  // Collection flows hide the test-data fields and keep each benchmark's wire
  // reference, so a hydrated ref that fails single-benchmark validation must
  // not block submission with no visible field to correct.
  const testDataRefErrors = React.useMemo(
    (): Partial<Record<TestDataRefFormField, string>> | undefined =>
      sourceMode === 'model' && !isCollectionFlow
        ? getTestDataRefFieldErrors(testDataRef, testDataRefRequired)
        : undefined,
    [sourceMode, isCollectionFlow, testDataRef, testDataRefRequired],
  );
  const hasTestDataRefErrors = !!testDataRefErrors && Object.keys(testDataRefErrors).length > 0;

  const hasExperiment =
    (experimentMode === 'existing' && !!selectedExperimentName?.trim()) ||
    (experimentMode === 'new' && newExperimentName.trim() !== '');
  // Hardware profile selection is never a blocker: with no profile selected, the job
  // is submitted without hardware_config and runs on the regular K8s path outside Kueue.
  // Reconfigured jobs can reference profiles or queues that no longer exist. Derive the
  // current selection from the available profiles so hidden, stale form values are never sent.
  // The service only returns queue-backed profiles while their LocalQueue exists in
  // the tenant namespace, so membership in the list is the availability check. Queue
  // activity is advisory: an inactive or unknown LocalQueue still accepts the submission,
  // which then waits for admission.
  // A stale initial reconfigure value is tolerated (submission falls back to the
  // default scheduling path), but a profile the user explicitly selected that a
  // later /info refresh removed must be reselected or explicitly cleared before
  // submission. dirtyFields cannot distinguish this: it tracks deviation from
  // defaultValues, so selecting a different profile and returning to the initial
  // one clears the flag. The manual-selection ref records the interaction itself.
  const hardwareProfileManuallySelectedRef = React.useRef(false);
  // An explicit selection is also bound to the queue it was made with: a background
  // /info refresh that remaps the profile to a different queue must force reselection
  // or clearing rather than silently redirecting the submission. Stale initial
  // (reconfigure) values keep the tolerant name-only match so they still fall back to
  // the default scheduling path.
  const selectedHardwareProfile = hardwareProfiles.find(
    (profile) =>
      profile.name === hardwareProfile &&
      (!hardwareProfileManuallySelectedRef.current || profile.queue_name === queue),
  );
  const hardwareProfileSelectionLost =
    !!hardwareProfile && hardwareProfileManuallySelectedRef.current && !selectedHardwareProfile;

  const benchmarkParameterErrors = React.useMemo(() => {
    const result = benchmarkParameterValuesSchema.safeParse(benchmarkParameterValues ?? {});
    if (result.success) {
      return {};
    }

    return Object.fromEntries(
      result.error.issues.map((issue): [string, string] => [String(issue.path[0]), issue.message]),
    );
  }, [benchmarkParameterValues]);

  const isValid = React.useMemo(() => {
    if (
      !hardwareProfilesLoaded ||
      evaluationName.trim() === '' ||
      !hasBenchmarks ||
      !hasExperiment ||
      Object.keys(benchmarkParameterErrors).length > 0
    ) {
      return false;
    }

    if (hardwareProfileSelectionLost) {
      return false;
    }

    if (sourceMode === 'model') {
      if (hasTestDataRefErrors) {
        return false;
      }
      if (modelSelection === 'cluster') {
        return !!selectedInferenceServiceName?.trim();
      }
      return modelName.trim() !== '' && !endpointUrlError;
    }

    if (sourceMode === 'agent') {
      return agentName.trim() !== '' && !endpointUrlError;
    }

    return sourceName.trim() !== '' && !datasetUrlError && !accessTokenError;
  }, [
    evaluationName,
    hasBenchmarks,
    hasExperiment,
    sourceMode,
    modelSelection,
    modelName,
    agentName,
    endpointUrlError,
    datasetUrlError,
    accessTokenError,
    hasTestDataRefErrors,
    sourceName,
    selectedInferenceServiceName,
    hardwareProfilesLoaded,
    benchmarkParameterErrors,
    hardwareProfileSelectionLost,
  ]);

  const canVerifyConnection = React.useMemo(() => {
    if (!requiresConnectionValidation) {
      return false;
    }
    if (connectionValidation.status === 'validating') {
      return false;
    }
    return !endpointUrlError && endpointUrl.trim() !== '';
  }, [requiresConnectionValidation, connectionValidation.status, endpointUrlError, endpointUrl]);

  const setModelName = React.useCallback(
    (value: string) =>
      form.setValue('modelName', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setAgentName = React.useCallback(
    (value: string) =>
      form.setValue('agentName', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setEndpointUrl = React.useCallback(
    (value: string) =>
      form.setValue('endpointUrl', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setApiKeySecretRef = React.useCallback(
    (value: string) =>
      form.setValue('apiKeySecretRef', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setSourceName = React.useCallback(
    (value: string) =>
      form.setValue('sourceName', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setDatasetUrl = React.useCallback(
    (value: string) =>
      form.setValue('datasetUrl', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setAccessToken = React.useCallback(
    (value: string) =>
      form.setValue('accessToken', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setTestDataRef = React.useCallback(
    (value: TestDataRefFormValues) =>
      form.setValue('testDataRef', value, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setExperimentMode = React.useCallback(
    (mode: ExperimentMode) =>
      form.setValue('experimentMode', mode, { shouldDirty: true, shouldValidate: true }),
    [form],
  );
  const setSelectedExperiment = React.useCallback(
    (experiment: MlflowExperiment | undefined) =>
      form.setValue('selectedExperimentName', experiment?.name, {
        shouldDirty: true,
        shouldValidate: true,
      }),
    [form],
  );
  const setNewExperimentName = React.useCallback(
    (value: string | ((prev: string) => string)) => {
      const nextValue =
        typeof value === 'function' ? value(form.getValues('newExperimentName')) : value;
      form.setValue('newExperimentName', nextValue, { shouldDirty: true, shouldValidate: true });
    },
    [form],
  );
  const setShowAdditionalArgs = React.useCallback(
    (checked: boolean) =>
      form.setValue('showAdditionalArgs', checked, { shouldDirty: true, shouldValidate: true }),
    [form],
  );

  const setHardwareProfile = React.useCallback(
    (profileName: string | undefined) => {
      const profile = hardwareProfiles.find((candidate) => candidate.name === profileName);
      // Any explicit selection (including clearing) marks the field as
      // user-touched so a later list refresh losing the selection blocks
      // submission; see hardwareProfileManuallySelectedRef above.
      hardwareProfileManuallySelectedRef.current = true;
      form.setValue('hardwareProfile', profile?.name, { shouldDirty: true, shouldValidate: true });
      form.setValue('queue', profile?.queue_name, { shouldDirty: true, shouldValidate: true });
    },
    [form, hardwareProfiles],
  );

  const handleAdditionalArgsFileChange = React.useCallback(
    (
      _event: React.DragEvent<HTMLElement> | React.ChangeEvent<HTMLInputElement> | Event,
      file: File,
    ) => {
      setAdditionalArgsFilename(file.name);
      const reader = new FileReader();
      reader.onload = () => {
        const text = typeof reader.result === 'string' ? reader.result : '';
        form.setValue('additionalArgs', text, { shouldDirty: true, shouldValidate: true });
      };
      reader.onerror = () => {
        notification.error('File read failed', `Unable to read file "${file.name}".`);
        setAdditionalArgsFilename('');
      };
      reader.readAsText(file);
    },
    [form, notification],
  );

  const handleAdditionalArgsTextChange = React.useCallback(
    (_event: React.ChangeEvent<HTMLTextAreaElement>, value: string) => {
      form.setValue('additionalArgs', value, { shouldDirty: true, shouldValidate: true });
    },
    [form],
  );

  const handleAdditionalArgsClear = React.useCallback(() => {
    setAdditionalArgsFilename('');
    form.setValue('additionalArgs', '', { shouldDirty: true, shouldValidate: true });
  }, [form]);

  const handleCancel = React.useCallback(() => {
    abortControllerRef.current?.abort();

    const sourceTypeLabel =
      sourceMode === 'model'
        ? ('model' as const)
        : sourceMode === 'agent'
          ? ('agent' as const)
          : ('pre_recorded_responses' as const);

    trackEvalHubEvent(
      EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
      {
        source: trackingSource,
        evaluationName: evaluationName.trim(),
        sourceType: sourceTypeLabel,
        hasAPIKey:
          sourceMode === 'model' || sourceMode === 'agent' ? apiKeySecretRef.trim() !== '' : false,
        hasAdditionalArguments: showAdditionalArgs && additionalArgs.trim() !== '',
        outcome: TrackingOutcome.cancel,
      },
      trackingContext,
    );
    if (onCancel) {
      onCancel();
      return;
    }
    navigate(evaluationsBaseRoute(namespace));
  }, [
    trackEvalHubEvent,
    additionalArgs,
    apiKeySecretRef,
    evaluationName,
    navigate,
    namespace,
    onCancel,
    showAdditionalArgs,
    sourceMode,
    trackingContext,
    trackingSource,
  ]);

  const handleSubmit = async (submitOverrides?: {
    collection?: Collection;
    collectionWasCreated?: boolean;
  }) => {
    const activeCollection = submitOverrides?.collection ?? collection;
    const activeCollectionWasCreated = submitOverrides?.collectionWasCreated;
    // Submission events report the collection actually sent in the request, which may
    // be a modal-resolved copy that differs from the collection shown before submit.
    const submissionTrackingContext = getTrackingContext(benchmark, activeCollection);

    if (!isValid || isSubmitting) {
      return;
    }

    const values = form.getValues();

    setIsSubmitting(true);

    const parsedArgs: Record<string, unknown> = {};
    if (values.showAdditionalArgs && values.additionalArgs.trim()) {
      try {
        const parsed: unknown = JSON.parse(values.additionalArgs);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          notification.error(
            'Invalid benchmark parameters',
            'Benchmark parameters must be a JSON object (e.g. {"key": "value"}).',
          );
          trackEvalHubEvent(
            EVAL_HUB_EVENTS.JOB_CREATE_VALIDATION_FAILED,
            { validation_error_category: 'parameters_not_object' },
            submissionTrackingContext,
          );
          setIsSubmitting(false);
          return;
        }

        const conflictingParameterKeys = Object.keys(parsed).filter((key) =>
          benchmarkParameterKeys?.includes(key),
        );
        if (conflictingParameterKeys.length > 0) {
          notification.error(
            'Conflicting benchmark parameters',
            `Use the dedicated fields for ${conflictingParameterKeys.join(
              ', ',
            )}. Remove them from the advanced JSON.`,
          );
          trackEvalHubEvent(
            EVAL_HUB_EVENTS.JOB_CREATE_VALIDATION_FAILED,
            { validation_error_category: 'duplicate_benchmark_parameter_keys' },
            submissionTrackingContext,
          );
          setIsSubmitting(false);
          return;
        }

        Object.assign(parsedArgs, parsed);

        for (const [key, val] of Object.entries(parsedArgs)) {
          const paramProps: RunParameterChangedProperties = {
            parameterName: key,
            parameterValueShape:
              typeof val === 'string' ? `string(${val.length})` : String(typeof val),
            benchmarkName: benchmarkDisplayName,
            isDefault: false,
          };
          trackEvalHubEvent(
            EVAL_HUB_EVENTS.RUN_PARAMETER_CHANGED,
            paramProps,
            submissionTrackingContext,
          );
        }
      } catch {
        notification.error(
          'Invalid benchmark parameters',
          'Benchmark parameters must be valid JSON.',
        );
        trackEvalHubEvent(
          EVAL_HUB_EVENTS.JOB_CREATE_VALIDATION_FAILED,
          { validation_error_category: 'parameters_invalid_json' },
          submissionTrackingContext,
        );
        setIsSubmitting(false);
        return;
      }
    }

    // Benchmark-declared fields take precedence over advanced JSON values with the same key.
    Object.assign(parsedArgs, benchmarkParameterValues);

    const isNewExperiment = values.experimentMode === 'new';
    const experimentName = isNewExperiment
      ? values.newExperimentName.trim()
      : values.selectedExperimentName;

    const shouldIncludeThreshold = thresholdTouched || defaultThreshold > 0;
    let passCriteriaOverride: JobPassCriteria | undefined;
    if (isCollectionFlow) {
      // The collection threshold is not editable here; keep saved values in their API scale.
      passCriteriaOverride = activeCollection?.pass_criteria;
      if (!passCriteriaOverride && !isReconfigure && shouldIncludeThreshold) {
        passCriteriaOverride = { threshold: getThresholdRequestValue(values.threshold) };
      }
    } else if (shouldIncludeThreshold) {
      passCriteriaOverride = {
        threshold: getThresholdRequestValue(values.threshold, values.primaryMetric),
      };
    }

    const primaryScoreOverride = values.primaryMetric
      ? {
          metric: values.primaryMetric,
          // eslint-disable-next-line camelcase
          lower_is_better: benchmark?.primary_score?.lower_is_better ?? false,
        }
      : undefined;

    const resolvedModelName = (() => {
      if (values.sourceMode === 'model') {
        return values.modelSelection === 'cluster'
          ? (values.selectedInferenceServiceName ?? '')
          : values.modelName.trim();
      }
      if (values.sourceMode === 'agent') {
        return values.agentName.trim();
      }
      return values.sourceName.trim();
    })();

    let clusterUrlParseError: Error | undefined;
    const resolvedEndpointUrl = (() => {
      if (values.sourceMode === 'model' && values.modelSelection === 'cluster') {
        const serviceUrl = selectedInferenceServiceRef.current?.url ?? '';
        if (!serviceUrl) {
          return '';
        }
        try {
          return normalizeInferenceServiceUrl(serviceUrl);
        } catch {
          clusterUrlParseError = new Error('The selected model endpoint URL is invalid.');
          return '';
        }
      }
      // Endpoint and auth pass through in every other mode: prerecorded-mode clearing
      // is owned by buildEvaluationRequest, which preserves them for mixed
      // collections whose non-prerecorded benchmarks still need inference.
      return values.endpointUrl.trim();
    })();

    const resolvedAuth = values.apiKeySecretRef.trim();

    const request = buildEvaluationRequest({
      evaluationName: values.evaluationName,
      sourceMode: values.sourceMode,
      benchmark,
      collection: activeCollection,
      modelName: resolvedModelName,
      endpointUrl: resolvedEndpointUrl,
      apiKeySecretRef: resolvedAuth,
      sourceName: values.sourceName.trim(),
      datasetUrl: values.datasetUrl.trim(),
      accessToken: values.accessToken.trim(),
      testDataRef: values.testDataRef,
      additionalArgs: parsedArgs,
      experimentName: experimentName || undefined,
      experimentTags: undefined,
      passCriteriaOverride,
      primaryScoreOverride,
      hardwareProfile: selectedHardwareProfile?.name,
      queue: selectedHardwareProfile?.queue_name,
    });

    trackEvalHubEvent(
      EVAL_HUB_EVENTS.MLFLOW_EXPERIMENT_SELECTED,
      {
        experimentSelection: isNewExperiment
          ? 'new'
          : !experimentManuallyChangedRef.current &&
              selectedExperimentName === DEFAULT_EXPERIMENT_NAME
            ? 'default'
            : 'existing',
        experimentName,
      },
      submissionTrackingContext,
    );

    const sourceTypeLabel =
      values.sourceMode === 'model'
        ? ('model' as const)
        : values.sourceMode === 'agent'
          ? ('agent' as const)
          : ('pre_recorded_responses' as const);

    const runTrackingProps = {
      source: trackingSource,
      evaluationName: values.evaluationName.trim(),
      sourceType: sourceTypeLabel,
      modelName: values.sourceMode !== 'prerecorded' ? resolvedModelName : undefined,
      endpointOrigin: (() => {
        if (values.sourceMode === 'prerecorded') {
          return undefined;
        }
        try {
          return new URL(resolvedEndpointUrl).origin;
        } catch {
          return undefined;
        }
      })(),
      hasAPIKey:
        values.sourceMode === 'model' || values.sourceMode === 'agent'
          ? values.apiKeySecretRef.trim() !== ''
          : false,
      sourceName: values.sourceMode === 'prerecorded' ? values.sourceName.trim() : undefined,
      hasDatasetURL: values.sourceMode === 'prerecorded' ? values.datasetUrl.trim() !== '' : false,
      hasAccessToken:
        values.sourceMode === 'prerecorded' ? values.accessToken.trim() !== '' : false,
      hasAdditionalArguments: values.showAdditionalArgs && values.additionalArgs.trim() !== '',
      countOfAdditionalArguments: Object.keys(parsedArgs).length,
    };

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      if (clusterUrlParseError) {
        throw clusterUrlParseError;
      }
      if (selectedHardwareProfile) {
        // Structural revalidation — blocking. The service re-filters queue-backed
        // profiles per call, so a deleted LocalQueue drops its profile from the
        // response.
        const currentInfo = await getInfo(
          '',
          namespace ?? '',
        )({
          signal: controller.signal,
        });
        if (
          !currentInfo.hardware_profiles.some(
            (profile) =>
              profile.name === selectedHardwareProfile.name &&
              profile.queue_name === selectedHardwareProfile.queue_name,
          )
        ) {
          throw new Error(
            'The selected HardwareProfile or LocalQueue is no longer available. Refresh the page and select another hardware profile.',
          );
        }
        // Compatibility revalidation — advisory. The selector's "Insufficient
        // resources" label comes from a cached query keyed by profile and provider
        // names, so server-side resource changes since the form loaded can leave it
        // stale. Re-run the validation against the submitted providers and warn;
        // submission stays allowed. Validation is skipped when the submission has no
        // provider IDs or the call fails, matching the selector's nonblocking behavior.
        const submissionProviderIds = Array.from(
          new Set(
            getProviderIds(benchmark, activeCollection)
              .map((providerId) => providerId.trim())
              .filter(Boolean),
          ),
        );
        if (submissionProviderIds.length > 0) {
          try {
            const validation = await validateHardwareProfiles('', namespace ?? '', {
              hardware_profiles: [selectedHardwareProfile.name],
              provider_ids: submissionProviderIds,
            })({ signal: controller.signal });
            const compatibility = validation.items.find(
              (item) => item.hardware_profile === selectedHardwareProfile.name,
            );
            if (compatibility?.compatible === false) {
              notification.warning(
                'Hardware profile may be undersized',
                `"${
                  selectedHardwareProfile.display_name ?? selectedHardwareProfile.name
                }" may not meet the benchmark provider's minimum resource requirements. The evaluation is still submitted and may wait for resources or fail to schedule.`,
              );
            }
          } catch {
            // Advisory only — proceed with the submission.
          }
        }
      }
      await createEvaluationJob('', namespace ?? '', request)({ signal: controller.signal });
      if (controller.signal.aborted) {
        return;
      }
      trackEvalHubEvent(
        EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
        {
          ...runTrackingProps,
          outcome: TrackingOutcome.submit,
          success: true,
        },
        submissionTrackingContext,
      );
      notification.success(
        'Evaluation started',
        `Evaluation "${values.evaluationName}" has been started.`,
      );
      if (onSuccess) {
        onSuccess();
      } else {
        navigate({
          pathname: evaluationsBaseRoute(namespace),
          search: '?tab=runs',
        });
      }
    } catch (e) {
      if (controller.signal.aborted) {
        // Cancellation must not strand a curated-suite copy created for this
        // submission — clean it up exactly like a failed run. Reused collections
        // and copies belonging to an already-created job are never deleted: the
        // success path returns above once the job exists.
        if (activeCollectionWasCreated) {
          try {
            await onRunFailure?.(e, activeCollection, activeCollectionWasCreated);
          } catch {
            // Best-effort cleanup on cancel.
          }
        }
        return;
      }
      const message = e instanceof Error ? e.message : 'An unknown error occurred.';
      trackEvalHubEvent(
        EVAL_HUB_EVENTS.EVALUATION_RUN_STARTED,
        {
          ...runTrackingProps,
          outcome: TrackingOutcome.submit,
          success: false,
          errorName: e instanceof Error ? e.name : 'UnknownError',
        },
        submissionTrackingContext,
      );
      let cleanupError: unknown;
      try {
        cleanupError =
          activeCollectionWasCreated === undefined
            ? await onRunFailure?.(e, activeCollection)
            : await onRunFailure?.(e, activeCollection, activeCollectionWasCreated);
      } catch (failureCleanupError) {
        cleanupError = failureCleanupError;
      }
      if (cleanupError) {
        const cleanupMessage =
          cleanupError instanceof Error
            ? cleanupError.message
            : 'Unable to remove the copied collection.';
        notification.error(
          'Failed to start evaluation and remove copied collection',
          `${message} Cleanup error: ${cleanupMessage}`,
        );
      } else {
        notification.error(getErrorTitle(e, 'Failed to start evaluation'), message);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  return {
    form,
    // Automatic defaults do not mark fields dirty; only user edits require confirmation.
    isDirty: Object.keys(form.formState.dirtyFields).length > 0,
    evaluationName,
    setEvaluationName,
    sourceMode,
    handleSourceModeChange,
    modelSelection,
    selectedInferenceService,
    handleModelDropdownSelect,
    modelName,
    setModelName,
    agentName,
    setAgentName,
    endpointUrl,
    setEndpointUrl,
    apiKeySecretRef,
    setApiKeySecretRef,
    sourceName,
    setSourceName,
    datasetUrl,
    setDatasetUrl,
    accessToken,
    setAccessToken,
    testDataRef,
    setTestDataRef,
    testDataRefRequired,
    testDataRefErrors,
    experimentMode,
    setExperimentMode,
    selectedExperiment,
    setSelectedExperiment,
    newExperimentName,
    setNewExperimentName,
    experimentManuallyChangedRef,
    showAdditionalArgs,
    setShowAdditionalArgs,
    additionalArgs,
    additionalArgsFilename,
    handleAdditionalArgsFileChange,
    handleAdditionalArgsTextChange,
    handleAdditionalArgsClear,
    isSubmitting,
    isValid,
    benchmarkParameterErrors,
    handleSubmit,
    handleCancel,
    benchmarkDisplayName,
    isCollectionFlow,
    threshold,
    handleThresholdChange,
    availableMetrics,
    primaryMetric,
    handlePrimaryMetricChange,
    touched,
    markTouched,
    endpointUrlError,
    datasetUrlError,
    accessTokenError,
    connectionValidation,
    handleVerifyConnection,
    canVerifyConnection,
    requiresConnectionValidation,
    hardwareProfiles,
    hardwareProfilesLoaded,
    hardwareProfilesError,
    hardwareProfileCompatibilityError,
    kueueAvailability,
    hardwareProfile: selectedHardwareProfile?.name,
    hardwareProfileSelectionLost,
    setHardwareProfile,
  };
}

export { DEFAULT_EXPERIMENT_NAME };
