import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  isConnectionType,
  isConnectionTypeDataField,
  S3ConnectionTypeKeys,
} from '@odh-dashboard/k8s-core';
import type { Connection } from '@odh-dashboard/k8s-core';
import { useWatchConnectionTypes } from '@odh-dashboard/internal/utilities/useWatchConnectionTypes';
import {
  Button,
  Card,
  CardBody,
  CardHeader,
  CardTitle,
  Content,
  Divider,
  Dropdown,
  DropdownItem,
  DropdownList,
  EmptyState,
  EmptyStateBody,
  Flex,
  FlexItem,
  FormHelperText,
  Grid,
  GridItem,
  HelperText,
  HelperTextItem,
  List,
  ListItem,
  MenuToggle,
  MultipleFileUpload,
  MultipleFileUploadMain,
  NumberInput,
  Popover,
  Radio,
  Select,
  SelectList,
  SelectOption,
  Skeleton,
  Spinner,
  Split,
  SplitItem,
  Stack,
  StackItem,
  ToggleGroup,
  ToggleGroupItem,
  Tooltip,
  Truncate,
} from '@patternfly/react-core';
import {
  CubesIcon,
  EllipsisVIcon,
  InfoCircleIcon,
  TimesIcon,
  UploadIcon,
} from '@patternfly/react-icons';
import { Table, Tbody, Td, Th, Thead, Tr } from '@patternfly/react-table';
import { findKey } from 'es-toolkit';
import { DashboardPopupIconButton } from 'mod-arch-shared';
import type { FileRejection } from 'react-dropzone';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Controller, useFormContext, useWatch, Watch } from 'react-hook-form';
import { Navigate, useParams } from 'react-router';
import S3FileExplorer from '@odh-dashboard/internal/concepts/fileExplorer/S3FileExplorer/S3FileExplorer';
import type { ExplorerFile } from '@odh-dashboard/internal/concepts/fileExplorer/types';
import {
  ConfigureFormGroup,
  useUIErrorHandler,
  isUIError,
} from '@odh-dashboard/autox-core/ui/components/primitive';
import { ConnectionModal } from '@odh-dashboard/autox-core/ui/components/feature';
import { useS3FileUploadMutation } from '@odh-dashboard/autox-core/ui/hooks';
import {
  SecretSelector,
  type SecretSelection,
} from '@odh-dashboard/autox-core/ui/components/feature';
import { getMissingRequiredKeys } from '@odh-dashboard/autox-core/ui/utils';
import useReconfigureSafeEffect from '~/app/hooks/useReconfigureSafeEffect';
import { useRunTriggeredTracking } from '~/app/context/RunTriggeredTrackingContext';
import {
  useMaaSModelsQuery,
  useMaaSSubscriptionsQuery,
  useSecretsQuery,
} from '~/app/hooks/queries';
import { useNotification } from '~/app/hooks/useNotification';
import { ConfigureSchema } from '~/app/schemas/configure.schema';
import {
  MAX_RAG_PATTERNS,
  MIN_RAG_PATTERNS,
  DEFAULT_OPTIMIZATION_METRIC,
  OPTIMIZATION_METRIC_LABELS,
  OPTIMIZATION_METRICS,
  getOptimizationMetricsForPreset,
  PRESET_BETTER_QUALITY,
  PRESET_FASTER,
  PRESET_LABELS,
  METRIC_DESCRIPTIONS,
  REQUIRED_CONNECTION_SECRET_KEYS,
} from '~/app/utilities/const';
import { metricDomId, parseMetricReference } from '~/app/utilities/metricUtils';
import type { MaaSModelAccessSource, SecretListItem } from '~/app/types';
import { autoragExperimentsPathname } from '~/app/utilities/routes';
import { getMetricDescription } from '~/app/utilities/metricDisplay';
import {
  getMaaSConnectionsErrorMessage,
  getMaaSModelsErrorMessage,
  getMaaSSubscriptionsErrorMessage,
} from '~/app/utilities/maasErrorMessages';
import {
  SupportedFileTypesHelpButton,
  SupportedFileTypesLink,
} from '~/app/components/common/SupportedFileTypesPopover';
import {
  AUTORAG_UPLOAD_MAX_BYTES,
  AUTORAG_UPLOAD_MAX_FILES,
  AUTORAG_UPLOAD_MAX_SIZE_MIB,
  AUTORAG_UPLOAD_TOO_LARGE_DETAIL,
  resolveSingleFileDropOutcome,
} from '~/app/utilities/dropzoneFileUpload';
import {
  AUTORAG_FAILURE_CATEGORY,
  fireAutoragS3ConnectionCreated,
  fireAutoragKnowledgeSourceConfigured,
  TrackingOutcome,
} from '~/app/utilities/tracking';
import {
  getInputDataDropRejectedNotification,
  INPUT_DATA_FILE_ACCEPT,
  INPUT_DATA_UPLOAD_NATIVE_ACCEPT,
  isAllowedInputDataUploadFile,
  SUPPORTED_FORMAT_EXTENSIONS,
  SUPPORTED_FORMAT_HINT,
  INPUT_DATA_INVALID_FILE_TYPE_DESCRIPTION,
} from '~/app/utilities/autoragInputDataFile';
import AutoragEvaluationSelect from './AutoragEvaluationSelect';
import AutoragExperimentSettings from './AutoragExperimentSettings';
import AutoragVectorStoreSelector from './AutoragVectorStoreSelector';
import EvaluationTemplateModal from './EvaluationTemplateModal';
import './AutoragConfigure.scss';

const OPTIMIZATION_METRIC_OPTIONS: {
  value: ConfigureSchema['optimization_metric'];
  label: string;
  description: string;
}[] = [
  ...OPTIMIZATION_METRICS.map((value) => ({
    value,
    label: OPTIMIZATION_METRIC_LABELS[value],
    description: METRIC_DESCRIPTIONS[value] ?? 'Metric used to evaluate RAG responses.',
  })),
];

const SYSTEM_FOLDER_DISABLED_REASON = 'This is a system folder and cannot be selected.';

const isGeneratedMaaSSecret = <T extends { name: string }>(
  secret: T,
): secret is T & { generatedBy?: string; maasSubscription?: string } => {
  const generatedBy = 'generatedBy' in secret ? secret.generatedBy : undefined;
  return generatedBy === 'autorag';
};

const maaSSourceIdentity = (source?: MaaSModelAccessSource): string | undefined =>
  source ? `${source.kind}:${source.name}` : undefined;

const getSelectedInputDataFile = (inputDataKey: string): ExplorerFile => {
  const lastSegment = inputDataKey.split('/').pop();
  const fileName = lastSegment || inputDataKey;
  const ext = fileName && fileName.includes('.') ? fileName.split('.').pop()! : '';
  return { name: fileName, path: `/${inputDataKey}`, type: ext };
};

type AutoragConfigureProps = {
  initialValues?: Partial<ConfigureSchema> & Record<string, unknown>;
  initialInputDataSecret?: SecretSelection;
  initialDatabaseSecret?: SecretSelection;
  preserveInitialDatabaseSecret?: boolean;
  isReconfigure?: boolean;
  selectedDatabaseSecret?: SecretSelection;
  onDatabaseSecretChange?: (secret: SecretSelection | undefined) => void;
  onMaaSModelsReady?: (ready: boolean) => void;
};

const MODEL_RESTORE_WARNING_TITLE = 'Some previously selected models are unavailable';
const MODEL_RESTORE_WARNING_MESSAGE =
  'One or more previously selected generation or embedding models are no longer available and have been removed from your selection.';

function AutoragConfigure({
  initialValues,
  initialInputDataSecret,
  initialDatabaseSecret,
  preserveInitialDatabaseSecret,
  isReconfigure = false,
  selectedDatabaseSecret,
  onDatabaseSecretChange,
  onMaaSModelsReady,
}: AutoragConfigureProps): React.JSX.Element {
  const trackEvent = useTrackEvent();
  const { namespace } = useParams();
  const [allConnectionTypes] = useWatchConnectionTypes();
  const autoragConnectionTypes = React.useMemo(
    () =>
      allConnectionTypes.filter((ct) => {
        if (!isConnectionType(ct)) {
          return false;
        }
        const fieldEnvs = ct.data?.fields?.map((f) => isConnectionTypeDataField(f) && f.envVar);
        return S3ConnectionTypeKeys.every((envVar) => fieldEnvs?.includes(envVar));
      }),
    [allConnectionTypes],
  );
  const [isConnectionModalOpen, setIsConnectionModalOpen] = React.useState(false);

  const [fileExplorerMode, setFileExplorerMode] = useState<false | 'input_data' | 'test_data'>(
    false,
  );

  const [isExperimentSettingsOpen, setIsExperimentSettingsOpen] = useState<boolean>(false);
  const [maasPreviewSource, setMaaSPreviewSource] = useState<MaaSModelAccessSource>();
  const [isMetricSelectOpen, setIsMetricSelectOpen] = useState(false);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const initialInputDataKey = initialValues?.input_data_keys?.[0];

  const [selectedSecret, setSelectedSecret] = useState<SecretSelection | undefined>(
    initialInputDataSecret,
  );
  const preserveInitialStorageHydrationRef = useRef(false);
  const [inputDataSourceMode, setInputDataSourceMode] = useState<'select' | 'upload'>('select');
  const [selectedInputDataFile, setSelectedInputDataFile] = useState<ExplorerFile | undefined>(
    () => {
      if (!initialInputDataKey) {
        return undefined;
      }
      return getSelectedInputDataFile(initialInputDataKey);
    },
  );
  const [isInputDataFileUploading, setIsInputDataFileUploading] = useState(false);
  const [isInputDataDropdownOpen, setIsInputDataDropdownOpen] = useState(false);
  const inputDataUploadSeqRef = useRef(0);
  const inputDataNativeInputRef = useRef<HTMLInputElement>(null);
  // Tracks whether the S3 file browser's "Select" primary action already fired the Knowledge
  // Source Configured event for the current open/close cycle, so onClose doesn't also fire it
  // as a cancel (onClose is invoked right after onSelectFiles when the user selects a file).
  const inputDataS3SelectionCommittedRef = useRef(false);
  const secretsRefreshRef = useRef<(() => Promise<SecretListItem[] | undefined>) | null>(null);

  const notification = useNotification();
  const { showUIError } = useUIErrorHandler();
  const { onKnowledgeSourceConfigured } = useRunTriggeredTracking();

  const form = useFormContext<ConfigureSchema>();
  const { getValues, reset, setValue, formState } = form;
  const { isSubmitting } = formState;
  const maasSecretName = form.watch('maas_secret_name');
  const maasSubscription = form.watch('maas_subscription');
  const maasSubscriptionsQuery = useMaaSSubscriptionsQuery(
    namespace ?? '',
    isReconfigure ? 'always' : undefined,
  );
  const maasSecretsQuery = useSecretsQuery(namespace ?? '', 'maas');
  const subscriptionsLoading =
    Boolean(maasSubscriptionsQuery.isLoading) || Boolean(maasSubscriptionsQuery.isFetching);
  const connectionsLoading =
    Boolean(maasSecretsQuery.isLoading) || Boolean(maasSecretsQuery.isFetching);
  const manualAccessListReady =
    !maasSecretsQuery.isLoading && !maasSecretsQuery.isError && Boolean(maasSecretsQuery.data);
  const subscriptionAccessListReady =
    !maasSubscriptionsQuery.isLoading &&
    !maasSubscriptionsQuery.isError &&
    Boolean(maasSubscriptionsQuery.data) &&
    // Reconfigure must verify a persisted subscription against an access list
    // fetched after this mount; fresh cache data alone is not current authorization.
    (!isReconfigure || maasSubscriptionsQuery.isFetchedAfterMount !== false);
  // Reconfigure model discovery waits for the access list relevant to the persisted source so a
  // missing or failed source never triggers a model request with unverified credentials, while an
  // independently usable manual connection remains available.
  const committedMaaSSource = React.useMemo<MaaSModelAccessSource | undefined>(() => {
    if (maasSubscription) {
      if (isReconfigure && !subscriptionAccessListReady) {
        return undefined;
      }
      const subscription = maasSubscriptionsQuery.data?.subscriptions.find(
        (candidate) => candidate.name === maasSubscription,
      );
      if (subscription) {
        return {
          kind: 'subscription',
          name: subscription.name,
          label: subscription.displayName || subscription.name,
        };
      }
      if (!subscriptionAccessListReady) {
        return { kind: 'subscription', name: maasSubscription, label: maasSubscription };
      }
      return {
        kind: 'subscription',
        name: maasSubscription,
        label: `${maasSubscription} (temporarily unavailable)`,
        unavailable: true,
      };
    }
    if (maasSecretName) {
      if (isReconfigure && !manualAccessListReady) {
        return undefined;
      }
      const generatedSecret = maasSecretsQuery.data
        ?.filter(isGeneratedMaaSSecret)
        .find((secret) => secret.name === maasSecretName);
      if (generatedSecret?.maasSubscription) {
        // A persisted generated Secret is migrated to a subscription only after the
        // current subscription refresh settles. Cached metadata must not rewrite the
        // reconfigure form before the refreshed access list verifies that source.
        if (
          isReconfigure &&
          (connectionsLoading || subscriptionsLoading || !subscriptionAccessListReady)
        ) {
          return undefined;
        }
        const recoveredSubscription = maasSubscriptionsQuery.data?.subscriptions.find(
          (subscription) => subscription.name === generatedSecret.maasSubscription,
        );
        if (recoveredSubscription) {
          return {
            kind: 'subscription',
            name: recoveredSubscription.name,
            label: recoveredSubscription.displayName || recoveredSubscription.name,
          };
        }
        return {
          kind: 'subscription',
          name: generatedSecret.maasSubscription,
          label: `${generatedSecret.maasSubscription} (temporarily unavailable)`,
          unavailable: true,
        };
      }
      if (generatedSecret?.generatedBy === 'autorag') {
        return undefined;
      }
      if (
        isReconfigure &&
        !maasSecretsQuery.data?.some((secret) => secret.name === maasSecretName)
      ) {
        return undefined;
      }
      return { kind: 'secret', name: maasSecretName, label: maasSecretName };
    }
    return undefined;
  }, [
    maasSecretName,
    maasSecretsQuery.data,
    maasSubscription,
    maasSubscriptionsQuery.data,
    isReconfigure,
    manualAccessListReady,
    subscriptionAccessListReady,
    connectionsLoading,
    subscriptionsLoading,
  ]);
  const sourceForModels = isExperimentSettingsOpen ? maasPreviewSource : committedMaaSSource;
  const sourceForModelsUnavailable =
    sourceForModels?.kind === 'subscription' && sourceForModels.unavailable === true;
  const usableSourceForModels =
    sourceForModels && !sourceForModelsUnavailable ? sourceForModels : undefined;
  const maasSource = React.useMemo(
    () =>
      usableSourceForModels
        ? {
            secretName:
              usableSourceForModels.kind === 'secret' ? usableSourceForModels.name : undefined,
            subscription:
              usableSourceForModels.kind === 'subscription'
                ? usableSourceForModels.name
                : undefined,
          }
        : {},
    [usableSourceForModels],
  );
  React.useEffect(() => {
    // If the tear sheet opens while a persisted source lookup is pending, the
    // preview starts empty. Once that settled lookup identifies an unavailable
    // source, surface the same source state without overwriting an explicit
    // different choice made inside the tear sheet.
    if (!isExperimentSettingsOpen || !committedMaaSSource) {
      return;
    }
    setMaaSPreviewSource((current) => {
      if (!current || maaSSourceIdentity(current) === maaSSourceIdentity(committedMaaSSource)) {
        return committedMaaSSource;
      }
      return current;
    });
  }, [committedMaaSSource, isExperimentSettingsOpen]);
  const sourceMatchesCommitted =
    Boolean(usableSourceForModels && committedMaaSSource) &&
    usableSourceForModels?.kind === committedMaaSSource?.kind &&
    usableSourceForModels?.name === committedMaaSSource?.name;
  const maasModelsQuery = useMaaSModelsQuery(namespace ?? '', maasSource);
  const maasModels = React.useMemo(
    () => maasModelsQuery.data?.models ?? [],
    [maasModelsQuery.data],
  );
  const hasMaaSModelsData = !!maasModelsQuery.data;
  const maasModelsError = maasModelsQuery.isError;
  const maasModelsFetching = Boolean(maasModelsQuery.isFetching);
  const maasModelsLoading = Boolean(maasModelsQuery.isLoading) || maasModelsFetching;
  const maasModelsLoaded = hasMaaSModelsData && !maasModelsQuery.isError && !maasModelsFetching;
  const warnedMaaSResultRef = useRef<string>();
  const notifiedAccessErrorRef = useRef<{ subscriptions?: string; connections?: string }>({});
  const notifiedReconfigureModelErrorRef = useRef<string>();
  const reconfigureBackgroundRequestRef = useRef<{ sourceKey: string; active: boolean }>();
  const observedModelRequestRef = useRef<{ sourceKey?: string; isFetching: boolean }>();

  // Product decision: final background access-list failures use independent toasts after query
  // retries; successful empty lists remain neutral dropdown states.
  useEffect(() => {
    if (maasSubscriptionsQuery.isError && !maasSubscriptionsQuery.isFetching) {
      const errorMessage = getMaaSSubscriptionsErrorMessage(maasSubscriptionsQuery.error);
      const errorKey = `${maasSubscriptionsQuery.errorUpdatedAt}:${errorMessage}`;
      if (notifiedAccessErrorRef.current.subscriptions !== errorKey) {
        notifiedAccessErrorRef.current.subscriptions = errorKey;
        notification.error('Failed to load subscriptions', errorMessage);
      }
    } else if (!maasSubscriptionsQuery.isError) {
      notifiedAccessErrorRef.current.subscriptions = undefined;
    }
  }, [
    maasSubscriptionsQuery.error,
    maasSubscriptionsQuery.errorUpdatedAt,
    maasSubscriptionsQuery.isError,
    maasSubscriptionsQuery.isFetching,
    notification,
  ]);

  useEffect(() => {
    if (maasSecretsQuery.isError && !maasSecretsQuery.isFetching) {
      const errorMessage = getMaaSConnectionsErrorMessage(maasSecretsQuery.error);
      const errorKey = `${maasSecretsQuery.errorUpdatedAt}:${errorMessage}`;
      if (notifiedAccessErrorRef.current.connections !== errorKey) {
        notifiedAccessErrorRef.current.connections = errorKey;
        notification.error('Failed to load MaaS connections', errorMessage);
      }
    } else if (!maasSecretsQuery.isError) {
      notifiedAccessErrorRef.current.connections = undefined;
    }
  }, [
    maasSecretsQuery.error,
    maasSecretsQuery.errorUpdatedAt,
    maasSecretsQuery.isError,
    maasSecretsQuery.isFetching,
    notification,
  ]);

  useEffect(() => {
    if (!isReconfigure) {
      return;
    }
    const sourceKey = usableSourceForModels ? JSON.stringify(maasSource) : undefined;
    const previousRequest = observedModelRequestRef.current;
    const sourceChanged = previousRequest?.sourceKey !== sourceKey;
    const requestStarted =
      Boolean(sourceKey) &&
      maasModelsQuery.isFetching &&
      (!previousRequest?.isFetching || sourceChanged);
    const backgroundRequestPredatesObservation =
      !previousRequest && Boolean(sourceKey) && !isExperimentSettingsOpen;

    if (requestStarted || backgroundRequestPredatesObservation) {
      // Capture the request origin at the fetch transition. Closing the tear
      // sheet later must not reclassify an in-sheet retry as a background load.
      reconfigureBackgroundRequestRef.current = {
        sourceKey: sourceKey!,
        active: !isExperimentSettingsOpen,
      };
    } else if (sourceChanged && !maasModelsQuery.isFetching) {
      reconfigureBackgroundRequestRef.current = undefined;
    }
    observedModelRequestRef.current = {
      sourceKey,
      isFetching: maasModelsQuery.isFetching,
    };
  }, [
    isExperimentSettingsOpen,
    isReconfigure,
    maasModelsQuery.isFetching,
    maasSource,
    usableSourceForModels,
  ]);

  // Product decision: the background reconfigure request is toasted even if the tear sheet opens
  // before it finishes; model requests caused by changing the source inside the tear sheet stay
  // in the access HelperText.
  useEffect(() => {
    if (
      !isReconfigure ||
      !usableSourceForModels ||
      !maasModelsQuery.isError ||
      maasModelsQuery.isFetching
    ) {
      return;
    }

    const sourceKey = JSON.stringify(maasSource);
    const backgroundRequest = reconfigureBackgroundRequestRef.current;
    if (!backgroundRequest?.active || backgroundRequest.sourceKey !== sourceKey) {
      return;
    }

    const errorMessage = getMaaSModelsErrorMessage(maasModelsQuery.error);
    const errorKey = `${JSON.stringify(maasSource)}:${
      maasModelsQuery.errorUpdatedAt
    }:${errorMessage}`;
    if (notifiedReconfigureModelErrorRef.current !== errorKey) {
      notifiedReconfigureModelErrorRef.current = errorKey;
      notification.error('Failed to load models', errorMessage);
    }
    backgroundRequest.active = false;
  }, [
    isReconfigure,
    maasModelsQuery.error,
    maasModelsQuery.errorUpdatedAt,
    maasModelsQuery.isError,
    maasModelsQuery.isFetching,
    maasSource,
    notification,
    usableSourceForModels,
  ]);

  const [
    inputDataSecretName,
    inputDataBucketName,
    testDataSecretName,
    testDataBucketName,
    inputDataKeys,
    generationModels,
    embeddingModels,
    preset,
    optimizationMetric,
  ] = useWatch({
    control: form.control,
    name: [
      'input_data_secret_name',
      'input_data_bucket_name',
      'test_data_secret_name',
      'test_data_bucket_name',
      'input_data_keys',
      'generation_models',
      'embedding_models',
      'preset',
      'optimization_metric',
    ],
  });
  const inputDataSecretResolved = Boolean(
    inputDataSecretName && selectedSecret?.name === inputDataSecretName && !selectedSecret.invalid,
  );

  // Reconfigure loaders defer resolving the restored storage connection until this step is
  // mounted. Once the shared secret query resolves, hydrate the local selection so invalid
  // connection metadata still disables bucket access as it does for an already-resolved secret.
  useEffect(() => {
    if (
      !isReconfigure ||
      !initialInputDataSecret ||
      inputDataSecretName !== initialInputDataSecret.name ||
      selectedSecret?.name === initialInputDataSecret.name
    ) {
      return;
    }
    preserveInitialStorageHydrationRef.current = true;
    setSelectedSecret(initialInputDataSecret);
  }, [initialInputDataSecret, inputDataSecretName, isReconfigure, selectedSecret?.name]);

  const availableReadyModelIds = React.useMemo(
    () => new Set(maasModels.filter((model) => model.ready).map((model) => model.id)),
    [maasModels],
  );
  const persistedGeneratedSecret = maasSecretName
    ? maasSecretsQuery.data?.find(
        (secret) => secret.name === maasSecretName && isGeneratedMaaSSecret(secret),
      )
    : undefined;
  const committedSourceUnavailable =
    committedMaaSSource?.kind === 'subscription' && committedMaaSSource.unavailable === true;
  const reconfigureSourceAccessListsLoading =
    maasSubscription !== ''
      ? subscriptionsLoading
      : maasSecretName !== ''
        ? connectionsLoading ||
          Boolean(persistedGeneratedSecret?.maasSubscription && subscriptionsLoading)
        : false;
  const reconfigureSourceResolutionPending =
    isReconfigure && !committedMaaSSource && reconfigureSourceAccessListsLoading;
  const reconfigureSourceResolutionFailed =
    isReconfigure &&
    !reconfigureSourceResolutionPending &&
    (!committedMaaSSource || committedSourceUnavailable);
  const reconfigureModelsPending =
    isReconfigure &&
    !reconfigureSourceResolutionFailed &&
    (reconfigureSourceResolutionPending || (Boolean(usableSourceForModels) && maasModelsLoading));
  const hasValidSelectedModelPair =
    Boolean(maasSecretName || maasSubscription) &&
    !committedSourceUnavailable &&
    hasMaaSModelsData &&
    generationModels.some((modelId) => availableReadyModelIds.has(modelId)) &&
    embeddingModels.some((modelId) => availableReadyModelIds.has(modelId));
  const showSelectedModelsCard =
    hasValidSelectedModelPair && (!isReconfigure || (!maasModelsError && !maasModelsFetching));

  useEffect(() => {
    if (!maasModelsLoaded && (!isExperimentSettingsOpen || sourceMatchesCommitted)) {
      onMaaSModelsReady?.(false);
    }
  }, [isExperimentSettingsOpen, maasModelsLoaded, onMaaSModelsReady, sourceMatchesCommitted]);

  useEffect(() => {
    if (!maasModelsLoaded || (isExperimentSettingsOpen && !sourceMatchesCommitted)) {
      return;
    }

    const restoredGenerationModels = generationModels.filter((id) =>
      availableReadyModelIds.has(id),
    );
    const restoredEmbeddingModels = embeddingModels.filter((id) => availableReadyModelIds.has(id));
    onMaaSModelsReady?.(
      availableReadyModelIds.size > 0 &&
        restoredGenerationModels.length > 0 &&
        restoredEmbeddingModels.length > 0,
    );

    if (isExperimentSettingsOpen) {
      return;
    }

    const resultKey = `${JSON.stringify(maasSource)}:${maasModels
      .map((model) => `${model.id}:${model.ready}`)
      .toSorted()
      .join('|')}`;
    const modelsWereRemoved =
      restoredGenerationModels.length !== generationModels.length ||
      restoredEmbeddingModels.length !== embeddingModels.length;

    if (modelsWereRemoved) {
      setValue('generation_models', restoredGenerationModels, { shouldValidate: true });
      setValue('embedding_models', restoredEmbeddingModels, { shouldValidate: true });
      if (isReconfigure && warnedMaaSResultRef.current !== resultKey) {
        warnedMaaSResultRef.current = resultKey;
        notification.warning(MODEL_RESTORE_WARNING_TITLE, MODEL_RESTORE_WARNING_MESSAGE);
      }
    }
  }, [
    embeddingModels,
    generationModels,
    isExperimentSettingsOpen,
    isReconfigure,
    maasModels,
    maasModelsLoaded,
    maasSource,
    availableReadyModelIds,
    notification,
    onMaaSModelsReady,
    sourceMatchesCommitted,
    setValue,
  ]);

  useEffect(() => {
    if (
      !isReconfigure ||
      committedMaaSSource?.kind !== 'subscription' ||
      committedMaaSSource.unavailable ||
      maasSubscription
    ) {
      return;
    }
    setValue('maas_subscription', committedMaaSSource.name, {
      shouldDirty: false,
      shouldValidate: true,
    });
    setValue('maas_secret_name', '', { shouldDirty: false, shouldValidate: true });
  }, [committedMaaSSource, isReconfigure, maasSubscription, setValue]);

  const inputDataKey = inputDataKeys[0] ?? '';
  const showInputDataUploadDropzone = !isInputDataFileUploading && !inputDataKey.trim();

  // On Back → Next, RHF retains the selected key while this component's display state remounts.
  // Hydrate the display from RHF only when there is no local selection to preserve user edits.
  useEffect(() => {
    if (inputDataKey && !selectedInputDataFile) {
      setSelectedInputDataFile(getSelectedInputDataFile(inputDataKey));
    }
  }, [inputDataKey, selectedInputDataFile]);
  // Source-aware model discovery is owned by the query lifecycle above; this component only owns
  // the surrounding AutoRAG configuration form and its page-level model summary.
  const { mutateAsync: uploadFileToS3 } = useS3FileUploadMutation('');

  // Sync bucket from the resolved secret object (skips mount to preserve pre-populated values in reconfigure)
  useReconfigureSafeEffect(() => {
    if (preserveInitialStorageHydrationRef.current) {
      preserveInitialStorageHydrationRef.current = false;
      return;
    }
    // Clear bucket when the secret object is deselected
    if (!selectedSecret) {
      setValue('input_data_bucket_name', '', { shouldValidate: true });
      return;
    }

    const secretData = selectedSecret.data ?? {};
    const bucketKey = findKey(secretData, (value, key) => key === 'AWS_S3_BUCKET');
    setValue('input_data_bucket_name', bucketKey ? secretData[bucketKey] : '', {
      shouldValidate: true,
    });
  }, [selectedSecret, setValue]);

  // Clear bucket when the form-level secret name is reset (e.g. user clears the dropdown)
  useEffect(() => {
    if (inputDataSecretName === '') {
      setValue('input_data_bucket_name', '', { shouldValidate: true });
    }
  }, [inputDataSecretName, setValue]);

  // reset input data key if document input mode changes (skips mount to preserve reconfigure)
  useReconfigureSafeEffect(() => {
    inputDataUploadSeqRef.current += 1;
    setIsInputDataFileUploading(false);
    setValue('input_data_keys', [], { shouldValidate: true });
    setSelectedInputDataFile(undefined);
  }, [inputDataSourceMode, setValue]);

  // ensure input and test have the same secret and bucket (skips mount to preserve reconfigure)
  useReconfigureSafeEffect(() => {
    if (inputDataSecretName !== testDataSecretName) {
      setValue('test_data_secret_name', inputDataSecretName, { shouldValidate: true });
    }
    if (inputDataBucketName !== testDataBucketName) {
      setValue('test_data_bucket_name', inputDataBucketName, { shouldValidate: true });
    }
  }, [inputDataBucketName, inputDataSecretName, setValue, testDataBucketName, testDataSecretName]);

  // reset selected file values if input secret or bucket changes (skips mount to preserve reconfigure)
  useReconfigureSafeEffect(() => {
    inputDataUploadSeqRef.current += 1;
    setIsInputDataFileUploading(false);
    setValue('input_data_keys', [], { shouldValidate: true });
    setSelectedInputDataFile(undefined);
  }, [inputDataSecretName, inputDataBucketName, setValue]);

  // reset selected file values if test secret or bucket changes (skips mount to preserve reconfigure)
  useReconfigureSafeEffect(() => {
    setValue('test_data_key', '', { shouldValidate: true });
  }, [testDataSecretName, testDataBucketName, setValue]);

  const openExperimentSettings = () => {
    // Snapshot current form values as the "default" so reset() can revert to them
    reset({ ...getValues() });
    setMaaSPreviewSource(committedMaaSSource);
    setIsExperimentSettingsOpen(true);
  };

  const closeExperimentSettings = useCallback(() => {
    setMaaSPreviewSource(undefined);
    setIsExperimentSettingsOpen(false);
  }, []);

  const previewMaaSSource = useCallback((source: MaaSModelAccessSource | undefined) => {
    setMaaSPreviewSource(source);
  }, []);

  const clearInputDataUpload = useCallback(() => {
    setIsInputDataFileUploading(false);
    setIsInputDataDropdownOpen(false);
    setValue('input_data_keys', [], { shouldValidate: true });
  }, [setValue]);

  const uploadInputDataFile = useCallback(
    async (file?: File) => {
      if (!file || !namespace) {
        return;
      }
      if (!inputDataSecretResolved) {
        notification.error(
          'Select a valid S3 connection',
          'Resolve the selected S3 connection before uploading a file.',
        );
        return;
      }
      if (file.size > AUTORAG_UPLOAD_MAX_BYTES) {
        notification.error('File too large', AUTORAG_UPLOAD_TOO_LARGE_DETAIL);
        return;
      }
      if (!isAllowedInputDataUploadFile(file)) {
        notification.error('Invalid file type', INPUT_DATA_INVALID_FILE_TYPE_DESCRIPTION);
        return;
      }
      const uploadRequestId = ++inputDataUploadSeqRef.current;
      setValue('input_data_keys', [], { shouldValidate: true });
      setIsInputDataDropdownOpen(false);
      setIsInputDataFileUploading(true);
      try {
        const uploadResult = await uploadFileToS3({
          namespace,
          secretName: inputDataSecretName,
          bucket: inputDataBucketName,
          key: file.name,
          file,
        });
        if (uploadRequestId !== inputDataUploadSeqRef.current) {
          return;
        }
        setValue('input_data_keys', [uploadResult.key], { shouldValidate: true });
        fireAutoragKnowledgeSourceConfigured(trackEvent, {
          knowledgeSourceType: 'upload',
          countOfDocuments: 1,
          outcome: TrackingOutcome.submit,
          success: true,
        });
        onKnowledgeSourceConfigured('upload');
      } catch (err) {
        if (uploadRequestId === inputDataUploadSeqRef.current) {
          if (isUIError(err)) {
            showUIError(err);
          } else {
            const errorMessage = err instanceof Error ? err.message : String(err);
            const isConflict = errorMessage.toLowerCase().includes('unique filename');

            notification.error(
              'Failed to upload file',
              isConflict
                ? 'A file with this name already exists and no unique name could be generated. Please rename your file or delete existing files with similar names.'
                : errorMessage,
            );
          }
          fireAutoragKnowledgeSourceConfigured(trackEvent, {
            knowledgeSourceType: 'upload',
            countOfDocuments: 0,
            outcome: TrackingOutcome.submit,
            success: false,
            error: AUTORAG_FAILURE_CATEGORY,
          });
        }
      } finally {
        if (uploadRequestId === inputDataUploadSeqRef.current) {
          setIsInputDataFileUploading(false);
        }
      }
    },
    [
      trackEvent,
      inputDataBucketName,
      inputDataSecretName,
      inputDataSecretResolved,
      namespace,
      notification,
      onKnowledgeSourceConfigured,
      setValue,
      showUIError,
      uploadFileToS3,
    ],
  );

  const handleInputDataDropRejected = useCallback(
    (fileRejections: FileRejection[]) => {
      const payload = getInputDataDropRejectedNotification(fileRejections);
      if (payload) {
        notification.error(payload.title, payload.description);
      }
    },
    [notification],
  );

  const processInputDataDropOutcome = useCallback(
    (acceptedFiles: File[], fileRejections: FileRejection[]) => {
      const outcome = resolveSingleFileDropOutcome(acceptedFiles, fileRejections);
      if (outcome.kind === 'reject') {
        handleInputDataDropRejected(outcome.fileRejections);
      } else if (outcome.kind === 'upload') {
        void uploadInputDataFile(outcome.file);
      }
    },
    [handleInputDataDropRejected, uploadInputDataFile],
  );

  const openInputDataReplaceFileDialog = useCallback(() => {
    setIsInputDataDropdownOpen(false);
    inputDataNativeInputRef.current?.click();
  }, []);

  if (!namespace) {
    return <Navigate to={autoragExperimentsPathname} replace />;
  }

  return (
    <>
      <Grid className="pf-v6-u-h-100" hasGutter>
        <GridItem span={4}>
          <Card className="pf-v6-u-p-xs" isFullHeight>
            <div style={{ overflow: 'auto' }}>
              <CardHeader>
                <Content component="h3">Knowledge setup</Content>
                <Content component="p">
                  Select or upload documents to use as the knowledge for your experiment.
                </Content>
              </CardHeader>
              <CardBody>
                <Stack hasGutter>
                  <StackItem>
                    <ConfigureFormGroup
                      label="S3 connection"
                      description="Select the S3 connection that contains your desired documents, or add a new connection."
                    >
                      <Split hasGutter isWrappable>
                        <SplitItem style={{ width: '10rem' }} isFilled>
                          {Boolean(namespace) && (
                            <Controller
                              control={form.control}
                              name="input_data_secret_name"
                              render={({ field: { onChange, value } }) => (
                                <SecretSelector
                                  namespace={String(namespace)}
                                  type="storage"
                                  additionalRequiredKeys={REQUIRED_CONNECTION_SECRET_KEYS}
                                  isDisabled={isSubmitting}
                                  value={selectedSecret?.uuid}
                                  valueName={value}
                                  onChange={(secret) => {
                                    if (!secret) {
                                      setSelectedSecret(undefined);
                                      onChange('');
                                      return;
                                    }

                                    const requiredKeys =
                                      REQUIRED_CONNECTION_SECRET_KEYS[secret.type ?? ''];
                                    const invalid = requiredKeys
                                      ? getMissingRequiredKeys(
                                          requiredKeys,
                                          Object.keys(secret.data ?? {}),
                                        ).length > 0
                                      : true;
                                    setSelectedSecret({ ...secret, invalid });
                                    onChange(invalid ? '' : secret.name);
                                  }}
                                  onResolvedSelection={(secret) => {
                                    // React Hook Form retains the S3 name across Back → Next while
                                    // SecretSelector remounts; hydrate only the local selection so
                                    // the retained bucket and file choices remain untouched.
                                    const requiredKeys =
                                      REQUIRED_CONNECTION_SECRET_KEYS[secret.type ?? ''];
                                    const invalid = requiredKeys
                                      ? getMissingRequiredKeys(
                                          requiredKeys,
                                          Object.keys(secret.data ?? {}),
                                        ).length > 0
                                      : true;
                                    preserveInitialStorageHydrationRef.current = true;
                                    setSelectedSecret({ ...secret, invalid });
                                    // A retained Secret can resolve after the form remounts. Keep
                                    // invalid restored connections out of the submit gate even
                                    // when the Secret name was already retained by React Hook Form.
                                    setValue('input_data_secret_name', invalid ? '' : secret.name, {
                                      shouldValidate: true,
                                    });
                                  }}
                                  onRefreshReady={(refresh) => {
                                    secretsRefreshRef.current = refresh;
                                  }}
                                  placeholder="Select connection"
                                  toggleWidth="16rem"
                                  dataTestId="aws-secret-selector"
                                />
                              )}
                            />
                          )}
                        </SplitItem>
                        <SplitItem>
                          <Button
                            key="add-new-connection"
                            variant="tertiary"
                            isDisabled={isSubmitting}
                            onClick={() => setIsConnectionModalOpen(true)}
                          >
                            Add new connection
                          </Button>
                        </SplitItem>
                      </Split>
                    </ConfigureFormGroup>
                  </StackItem>
                  {Boolean(inputDataSecretName) && (
                    <>
                      <StackItem>
                        <Divider />
                      </StackItem>
                      <StackItem className="pf-v6-u-mt-sm">
                        <ToggleGroup
                          aria-label="Choose how to add documents"
                          className="autorag-configure__toggle-group-full-width pf-v6-u-mb-md"
                        >
                          <ToggleGroupItem
                            text="Select file or folder"
                            buttonId="document-input-select"
                            data-testid="input-data-source-select-toggle"
                            isSelected={inputDataSourceMode === 'select'}
                            isDisabled={isSubmitting}
                            onChange={() => setInputDataSourceMode('select')}
                          />
                          <ToggleGroupItem
                            text="Upload file"
                            buttonId="document-input-upload"
                            data-testid="input-data-source-upload-toggle"
                            isSelected={inputDataSourceMode === 'upload'}
                            isDisabled={isSubmitting || !inputDataSecretResolved}
                            onChange={() => setInputDataSourceMode('upload')}
                          />
                        </ToggleGroup>
                      </StackItem>

                      {inputDataSourceMode === 'select' && (
                        <>
                          <StackItem>
                            <Flex gap={{ default: 'gapXs' }}>
                              <FlexItem>
                                <Content component="h4">Select file or folder</Content>
                              </FlexItem>
                              <FlexItem>
                                <SupportedFileTypesHelpButton />
                              </FlexItem>
                            </Flex>
                          </StackItem>
                          <StackItem>
                            <Content component="small">
                              Audio upload and automatic transcription are supported. Select a file
                              or folder from this bucket to use as the knowledge for your
                              experiment.
                            </Content>
                          </StackItem>
                          <StackItem>
                            <Button
                              key="select-files"
                              variant="secondary"
                              data-testid="browse-bucket-button"
                              onClick={() => setFileExplorerMode('input_data')}
                              isDisabled={!inputDataSecretResolved || isSubmitting}
                            >
                              Browse bucket
                            </Button>
                          </StackItem>
                          {selectedInputDataFile && (
                            <StackItem>
                              <Table aria-label="Selected input data file" variant="compact">
                                <Thead>
                                  <Tr>
                                    <Th>Name</Th>
                                    <Th>Type</Th>
                                    <Th />
                                  </Tr>
                                </Thead>
                                <Tbody>
                                  <Tr>
                                    <Td dataLabel="Name">
                                      <span title={selectedInputDataFile.path}>
                                        <Truncate content={selectedInputDataFile.name} />
                                      </span>
                                    </Td>
                                    <Td dataLabel="Type">{selectedInputDataFile.type}</Td>
                                    <Td isActionCell>
                                      <Tooltip content="Remove selection">
                                        <Button
                                          size="sm"
                                          variant="plain"
                                          aria-label="Remove selection"
                                          icon={<TimesIcon />}
                                          isDisabled={isSubmitting}
                                          onClick={() => {
                                            setSelectedInputDataFile(undefined);
                                            setValue('input_data_keys', [], {
                                              shouldValidate: true,
                                            });
                                          }}
                                        />
                                      </Tooltip>
                                    </Td>
                                  </Tr>
                                </Tbody>
                              </Table>
                            </StackItem>
                          )}
                        </>
                      )}

                      {inputDataSourceMode === 'upload' && (
                        <>
                          <StackItem>
                            <Flex gap={{ default: 'gapXs' }}>
                              <FlexItem>
                                <Content component="h4">Upload file</Content>
                              </FlexItem>
                              <FlexItem>
                                <SupportedFileTypesHelpButton />
                              </FlexItem>
                            </Flex>
                          </StackItem>
                          <StackItem>
                            <Content component="small" id="input-data-upload-description">
                              Audio upload and automatic transcription are supported. Drop a file
                              here or browse to select a file to use as the knowledge for your
                              experiment.
                            </Content>
                          </StackItem>
                          <StackItem>
                            <input
                              ref={inputDataNativeInputRef}
                              type="file"
                              hidden
                              data-testid="autorag-upload-file-input"
                              accept={INPUT_DATA_UPLOAD_NATIVE_ACCEPT}
                              aria-hidden
                              tabIndex={-1}
                              onChange={(event: React.ChangeEvent<HTMLInputElement>) => {
                                const input = event.currentTarget;
                                const file = input.files?.[0];
                                input.value = '';
                                if (!file) {
                                  return;
                                }
                                void uploadInputDataFile(file);
                              }}
                            />
                            {showInputDataUploadDropzone && (
                              <MultipleFileUpload
                                aria-describedby="input-data-upload-description"
                                data-testid="knowledge-upload-zone"
                                dropzoneProps={{
                                  accept: INPUT_DATA_FILE_ACCEPT,
                                  disabled: isSubmitting || !inputDataSecretResolved,
                                  maxFiles: AUTORAG_UPLOAD_MAX_FILES,
                                  maxSize: AUTORAG_UPLOAD_MAX_BYTES,
                                  multiple: false,
                                  onDrop: processInputDataDropOutcome,
                                }}
                              >
                                <MultipleFileUploadMain
                                  titleIcon={<UploadIcon />}
                                  titleText="Drag and drop files here"
                                  titleTextSeparator="or"
                                  infoText={`Maximum file size: ${AUTORAG_UPLOAD_MAX_SIZE_MIB} MiB`}
                                  browseButtonText="Upload"
                                />
                              </MultipleFileUpload>
                            )}
                            {!showInputDataUploadDropzone && (
                              <Table
                                aria-label="Knowledge document upload"
                                borders
                                variant="compact"
                                className="pf-v6-u-w-100"
                              >
                                <Thead>
                                  <Tr>
                                    <Th>File</Th>
                                    <Th aria-label="Actions" />
                                  </Tr>
                                </Thead>
                                <Tbody>
                                  <Tr>
                                    <Td dataLabel="File" data-testid="uploaded-file-cell">
                                      <Split hasGutter>
                                        {isInputDataFileUploading && (
                                          <SplitItem>
                                            <Spinner
                                              size="md"
                                              aria-label="Uploading file"
                                              data-testid="input-data-upload-spinner"
                                            />
                                          </SplitItem>
                                        )}
                                        <SplitItem isFilled>
                                          {isInputDataFileUploading ? (
                                            'Uploading…'
                                          ) : (
                                            <Truncate content={inputDataKey} />
                                          )}
                                        </SplitItem>
                                      </Split>
                                    </Td>
                                    <Td isActionCell modifier="fitContent">
                                      <Dropdown
                                        isOpen={isInputDataDropdownOpen}
                                        onOpenChange={setIsInputDataDropdownOpen}
                                        shouldFocusToggleOnSelect
                                        toggle={(toggleRef) => (
                                          <MenuToggle
                                            ref={toggleRef}
                                            variant="plain"
                                            aria-label="Uploaded file actions"
                                            icon={<EllipsisVIcon />}
                                            onClick={() =>
                                              setIsInputDataDropdownOpen(!isInputDataDropdownOpen)
                                            }
                                            isExpanded={isInputDataDropdownOpen}
                                            isDisabled={isSubmitting || isInputDataFileUploading}
                                          />
                                        )}
                                        popperProps={{ position: 'end', preventOverflow: true }}
                                      >
                                        <DropdownList>
                                          <DropdownItem
                                            key="remove"
                                            isDisabled={isSubmitting}
                                            onClick={clearInputDataUpload}
                                          >
                                            Remove
                                          </DropdownItem>
                                          <DropdownItem
                                            key="replace"
                                            isDisabled={isSubmitting}
                                            onClick={openInputDataReplaceFileDialog}
                                          >
                                            Replace
                                          </DropdownItem>
                                        </DropdownList>
                                      </Dropdown>
                                    </Td>
                                  </Tr>
                                </Tbody>
                              </Table>
                            )}
                          </StackItem>
                        </>
                      )}
                    </>
                  )}
                </Stack>
              </CardBody>
            </div>
          </Card>
        </GridItem>
        <GridItem span={8}>
          <Card className="pf-v6-u-p-xs" isFullHeight>
            <div style={{ overflow: 'auto' }}>
              <CardHeader>
                <Content component="h3">Configure details</Content>
              </CardHeader>
              <CardBody>
                {!inputDataKey ? (
                  <EmptyState
                    variant="xs"
                    titleText="Select a file from your S3 connection or upload a file to get started"
                    headingLevel="h4"
                    icon={CubesIcon}
                  >
                    <EmptyStateBody>
                      In order to configure details and run an experiment, select a file or upload
                      one in the Knowledge setup panel.
                    </EmptyStateBody>
                  </EmptyState>
                ) : (
                  <Flex direction={{ default: 'column' }} gap={{ default: 'gapXl' }}>
                    <FlexItem>
                      <ConfigureFormGroup
                        label="Database connection"
                        description="Provide connection details for the selected RAG template."
                        isRequired
                      >
                        <AutoragVectorStoreSelector
                          initialSecret={initialDatabaseSecret}
                          preserveInitialSelection={preserveInitialDatabaseSecret}
                          selectedSecret={selectedDatabaseSecret}
                          onSelectedSecretChange={onDatabaseSecretChange}
                        />
                      </ConfigureFormGroup>
                    </FlexItem>

                    <FlexItem>
                      <ConfigureFormGroup
                        label="Evaluation dataset"
                        description={
                          <>
                            <span>
                              Select the evaluation dataset that will be used to measure the quality
                              of the generated responses. Must adhere to the{' '}
                            </span>
                            <Button
                              variant="link"
                              isInline
                              onClick={() => setIsTemplateModalOpen(true)}
                            >
                              evaluation dataset template
                            </Button>
                            <span>.</span>
                          </>
                        }
                        isRequired
                      >
                        <AutoragEvaluationSelect />
                      </ConfigureFormGroup>
                    </FlexItem>

                    <FlexItem>
                      <ConfigureFormGroup
                        label="Run preset"
                        description="Choose a predefined resource allocation and optimization strategy for this run."
                        labelHelp={{
                          header: 'Run preset',
                          body: (
                            <Stack hasGutter>
                              <StackItem>
                                <Content component="p">
                                  Select how to balance ingestion speed and retrieval quality.
                                </Content>
                              </StackItem>
                              <StackItem>
                                <Content component="p">
                                  <strong>Faster:</strong> Recursive chunking only on exported text,
                                  no table-structure parsing, no LLM contextual enrichment.
                                </Content>
                              </StackItem>
                              <StackItem>
                                <Content component="p">
                                  <strong>Better quality:</strong> Explores recursive and hybrid
                                  chunking with Docling contextualization, table layout parsing, and
                                  LLM contextual enrichment.
                                </Content>
                              </StackItem>
                            </Stack>
                          ),
                        }}
                      >
                        <Controller
                          control={form.control}
                          name="preset"
                          render={({ field }) => (
                            <Flex direction={{ default: 'column' }}>
                              {[PRESET_FASTER, PRESET_BETTER_QUALITY].map((presetValue) => (
                                <Radio
                                  key={presetValue}
                                  id={`preset-${presetValue}`}
                                  name="preset"
                                  label={PRESET_LABELS[presetValue]}
                                  description={
                                    presetValue === PRESET_FASTER ? (
                                      <>
                                        4 vCPU, 16 GiB
                                        <br />
                                        Recursive chunking only. A good default for most datasets.
                                      </>
                                    ) : (
                                      <>
                                        8 vCPU, 32 GiB
                                        <br />
                                        Explores recursive and hybrid chunking with table parsing
                                        and contextual enrichment.
                                      </>
                                    )
                                  }
                                  isChecked={field.value === presetValue}
                                  isDisabled={isSubmitting}
                                  onChange={() => {
                                    field.onChange(presetValue);
                                    if (
                                      !getOptimizationMetricsForPreset(presetValue).includes(
                                        optimizationMetric,
                                      )
                                    ) {
                                      setValue('optimization_metric', DEFAULT_OPTIMIZATION_METRIC, {
                                        shouldValidate: true,
                                      });
                                    }
                                  }}
                                  data-testid={`preset-radio-${presetValue}`}
                                />
                              ))}
                            </Flex>
                          )}
                        />
                      </ConfigureFormGroup>
                    </FlexItem>

                    <FlexItem>
                      <ConfigureFormGroup
                        label="Optimization metric"
                        labelHelp={{
                          header: 'Optimization metric',
                          position: 'bottom',
                          body: (
                            <Stack hasGutter>
                              {OPTIMIZATION_METRIC_OPTIONS.filter((metric) =>
                                getOptimizationMetricsForPreset(preset).includes(metric.value),
                              ).map((metric) => (
                                <StackItem key={metric.value}>
                                  <Content component="p">
                                    <strong>{metric.label}:</strong>
                                    <br />
                                    {metric.description}
                                  </Content>
                                </StackItem>
                              ))}
                            </Stack>
                          ),
                        }}
                        description="The metric used to compare configurations and identify the best result."
                      >
                        <Controller
                          control={form.control}
                          name="optimization_metric"
                          render={({ field }) => {
                            const selected = OPTIMIZATION_METRIC_OPTIONS.find(
                              (m) => m.value === field.value,
                            );
                            const metricDescription = getMetricDescription(field.value);
                            return (
                              <>
                                <Select
                                  isOpen={isMetricSelectOpen}
                                  selected={field.value}
                                  onSelect={(_e, val) => {
                                    if (typeof val === 'string') {
                                      field.onChange(val);
                                    }
                                    setIsMetricSelectOpen(false);
                                  }}
                                  onOpenChange={setIsMetricSelectOpen}
                                  toggle={(toggleRef) => (
                                    <MenuToggle
                                      ref={toggleRef}
                                      onClick={() => setIsMetricSelectOpen((prev) => !prev)}
                                      isExpanded={isMetricSelectOpen}
                                      isDisabled={isSubmitting}
                                      data-testid="optimization-metric-select"
                                    >
                                      {selected?.label ?? ''}
                                    </MenuToggle>
                                  )}
                                  shouldFocusToggleOnSelect
                                  data-testid="optimization-metric-select-list"
                                >
                                  <SelectList>
                                    {OPTIMIZATION_METRIC_OPTIONS.filter((metric) =>
                                      getOptimizationMetricsForPreset(preset).includes(
                                        metric.value,
                                      ),
                                    ).map((metric) => (
                                      <SelectOption
                                        key={metric.value}
                                        value={metric.value}
                                        data-testid={metricDomId(
                                          'metric-option',
                                          parseMetricReference(metric.value),
                                        )}
                                      >
                                        {metric.label}
                                      </SelectOption>
                                    ))}
                                  </SelectList>
                                </Select>
                                {metricDescription && (
                                  <FormHelperText>
                                    <HelperText>
                                      <HelperTextItem>{metricDescription}</HelperTextItem>
                                    </HelperText>
                                  </FormHelperText>
                                )}
                              </>
                            );
                          }}
                        />
                      </ConfigureFormGroup>
                    </FlexItem>

                    <FlexItem>
                      <ConfigureFormGroup
                        label="Maximum RAG patterns"
                        description="Specify the maximum number of RAG patterns to evaluate."
                      >
                        <Controller
                          control={form.control}
                          name="optimization_max_rag_patterns"
                          render={({ field, fieldState }) => (
                            <>
                              <NumberInput
                                id="max-rag-patterns"
                                aria-label="Maximum RAG patterns"
                                value={field.value}
                                min={MIN_RAG_PATTERNS}
                                max={MAX_RAG_PATTERNS}
                                isDisabled={isSubmitting}
                                validated={fieldState.error ? 'error' : 'default'}
                                onMinus={() => field.onChange(field.value - 1)}
                                onPlus={() => field.onChange(field.value + 1)}
                                onChange={(event: React.FormEvent<HTMLInputElement>) => {
                                  const val = parseInt(event.currentTarget.value, 10);
                                  if (!Number.isNaN(val)) {
                                    field.onChange(val);
                                  }
                                }}
                                data-testid="max-rag-patterns-input"
                              />
                              {fieldState.error && (
                                <FormHelperText>
                                  <HelperText>
                                    <HelperTextItem variant="error">
                                      {fieldState.error.message}
                                    </HelperTextItem>
                                  </HelperText>
                                </FormHelperText>
                              )}
                            </>
                          )}
                        />
                      </ConfigureFormGroup>
                    </FlexItem>

                    <FlexItem>
                      <ConfigureFormGroup
                        label="Candidate models"
                        description="Choose generation and embedding models for the optimization engine to consider."
                      >
                        {/* Reconfigure model discovery owns the page-level loading state, but
                             model settings remain reachable so users can switch to another source. */}
                        {reconfigureModelsPending ? (
                          <Stack hasGutter>
                            <StackItem>
                              <Skeleton
                                data-testid="maas-models-loading"
                                width="100%"
                                screenreaderText="Loading available models"
                              />
                            </StackItem>
                            <StackItem>
                              <Button
                                variant="secondary"
                                isBlock={false}
                                className="pf-v6-u-align-self-flex-start"
                                onClick={openExperimentSettings}
                                data-testid="select-models-button"
                                isDisabled={
                                  !inputDataBucketName ||
                                  inputDataKeys.length === 0 ||
                                  form.formState.isSubmitting
                                }
                              >
                                {generationModels.length > 0 || embeddingModels.length > 0
                                  ? 'Edit'
                                  : 'Select models'}
                              </Button>
                            </StackItem>
                          </Stack>
                        ) : showSelectedModelsCard ? (
                          <Card>
                            <CardHeader>
                              <Split hasGutter className="pf-v6-u-w-100">
                                <SplitItem isFilled>
                                  <CardTitle>Selected models</CardTitle>
                                </SplitItem>
                                <SplitItem>
                                  <Watch
                                    key="edit-experiment-settings"
                                    control={form.control}
                                    name="input_data_keys"
                                    render={(inputDataKeyValue) => (
                                      <Button
                                        variant="secondary"
                                        isBlock={false}
                                        className="pf-v6-u-align-self-flex-start"
                                        onClick={openExperimentSettings}
                                        data-testid="select-models-button"
                                        isDisabled={
                                          !inputDataBucketName ||
                                          inputDataKeyValue.length === 0 ||
                                          form.formState.isSubmitting
                                        }
                                      >
                                        Edit
                                      </Button>
                                    )}
                                  />
                                </SplitItem>
                              </Split>
                            </CardHeader>
                            <CardBody>
                              <Stack hasGutter>
                                <StackItem>
                                  <Watch
                                    control={form.control}
                                    name="generation_models"
                                    render={(selectedGenerationModels) => (
                                      <Flex
                                        alignItems={{ default: 'alignItemsCenter' }}
                                        spacer={{ default: 'spacerNone' }}
                                        gap={{ default: 'gapSm' }}
                                      >
                                        <Content>
                                          {selectedGenerationModels.length
                                            ? `${selectedGenerationModels.length} generation model${
                                                selectedGenerationModels.length === 1 ? '' : 's'
                                              }`
                                            : 'No generation models selected'}
                                        </Content>
                                        {!!selectedGenerationModels.length && (
                                          <Popover
                                            bodyContent={
                                              <List>
                                                {selectedGenerationModels.map((model) => (
                                                  <ListItem key={`generation-${model}`}>
                                                    {model}
                                                  </ListItem>
                                                ))}
                                              </List>
                                            }
                                          >
                                            <DashboardPopupIconButton
                                              icon={<InfoCircleIcon />}
                                              hasNoPadding
                                            />
                                          </Popover>
                                        )}
                                      </Flex>
                                    )}
                                  />
                                </StackItem>
                                <StackItem>
                                  <Watch
                                    control={form.control}
                                    name="embedding_models"
                                    render={(selectedEmbeddingModels) => (
                                      <Flex
                                        alignItems={{ default: 'alignItemsCenter' }}
                                        spacer={{ default: 'spacerNone' }}
                                        gap={{ default: 'gapSm' }}
                                      >
                                        <Content>
                                          {selectedEmbeddingModels.length
                                            ? `${selectedEmbeddingModels.length} embedding models`
                                            : 'No embedding models selected'}
                                        </Content>
                                        {!!selectedEmbeddingModels.length && (
                                          <Popover
                                            bodyContent={
                                              <List>
                                                {selectedEmbeddingModels.map((model) => (
                                                  <ListItem key={`embedding-${model}`}>
                                                    {model}
                                                  </ListItem>
                                                ))}
                                              </List>
                                            }
                                          >
                                            <DashboardPopupIconButton
                                              icon={<InfoCircleIcon />}
                                              hasNoPadding
                                            />
                                          </Popover>
                                        )}
                                      </Flex>
                                    )}
                                  />
                                </StackItem>
                              </Stack>
                            </CardBody>
                          </Card>
                        ) : (
                          <Watch
                            key="select-experiment-settings"
                            control={form.control}
                            name="input_data_keys"
                            render={(inputDataKeyValue) => (
                              <Button
                                variant="secondary"
                                isBlock={false}
                                className="pf-v6-u-align-self-flex-start"
                                onClick={openExperimentSettings}
                                data-testid="select-models-button"
                                isDisabled={
                                  !inputDataBucketName ||
                                  inputDataKeyValue.length === 0 ||
                                  form.formState.isSubmitting
                                }
                              >
                                Select models
                              </Button>
                            )}
                          />
                        )}
                      </ConfigureFormGroup>
                    </FlexItem>
                  </Flex>
                )}
              </CardBody>
            </div>
          </Card>
        </GridItem>
      </Grid>

      {isConnectionModalOpen && (
        <ConnectionModal
          connectionTypes={autoragConnectionTypes}
          project={namespace}
          onClose={() => {
            setIsConnectionModalOpen(false);
          }}
          onSubmit={async (connection: Connection) => {
            const refresh = secretsRefreshRef.current;
            if (!refresh) {
              return;
            }
            const list = await refresh();
            const secret = list?.find((s) => s.name === connection.metadata.name);
            if (secret) {
              const requiredKeys = REQUIRED_CONNECTION_SECRET_KEYS[secret.type ?? ''];
              const invalid = requiredKeys
                ? getMissingRequiredKeys(requiredKeys, Object.keys(secret.data ?? {})).length > 0
                : true;
              setSelectedSecret({ ...secret, invalid });
              setValue('input_data_secret_name', invalid ? '' : secret.name, {
                shouldValidate: true,
              });
            }
          }}
          onOutcome={(outcome) =>
            fireAutoragS3ConnectionCreated(trackEvent, {
              outcome:
                outcome.outcome === 'submit' ? TrackingOutcome.submit : TrackingOutcome.cancel,
              ...(outcome.success === false && { error: 'actionFailed' }),
              ...(outcome.success !== undefined && { success: outcome.success }),
            })
          }
          getCreateError={() =>
            new Error(
              'Failed to create the S3 connection. Please check your connection details and try again.',
            )
          }
          getSubmitError={() =>
            new Error(
              'The connection was created, but AutoRAG could not select it. Retry saving it.',
            )
          }
          retryAlertTitle="This connection was created. Retry saving it, or cancel to discard it."
        />
      )}
      <S3FileExplorer
        id="AutoRagConfigure-S3FileExplorer"
        apiPath="/autorag/api/v1/s3"
        namespace={namespace}
        s3SecretName={inputDataSecretName}
        bucket={inputDataBucketName}
        isOpen={Boolean(fileExplorerMode)}
        onClose={() => {
          if (fileExplorerMode === 'input_data' && !inputDataS3SelectionCommittedRef.current) {
            fireAutoragKnowledgeSourceConfigured(trackEvent, {
              knowledgeSourceType: 's3',
              countOfDocuments: 0,
              outcome: TrackingOutcome.cancel,
              // No file was ever selected/committed, so nothing was actually configured —
              // `success: true` would misleadingly imply the milestone was completed.
              success: false,
            });
          }
          inputDataS3SelectionCommittedRef.current = false;
          setFileExplorerMode(false);
        }}
        onSelectFiles={(files) => {
          if (files.length > 0) {
            const file = files[0];
            const filePath = file.path.replace(/^\//, '');
            if (fileExplorerMode === 'input_data') {
              setValue('input_data_keys', [filePath], { shouldValidate: true });
              setSelectedInputDataFile(file);
              inputDataS3SelectionCommittedRef.current = true;
              fireAutoragKnowledgeSourceConfigured(trackEvent, {
                knowledgeSourceType: 's3',
                // Only files[0] is ever committed to input_data_keys, so report 1 committed
                // document regardless of how many files the picker returned (e.g. a folder).
                countOfDocuments: 1,
                outcome: TrackingOutcome.submit,
                success: true,
              });
              onKnowledgeSourceConfigured('s3');
            }
            if (fileExplorerMode === 'test_data') {
              setValue('test_data_key', filePath, { shouldValidate: true });
            }
          }
        }}
        selectableExtensions={SUPPORTED_FORMAT_EXTENSIONS}
        unselectableReason={SUPPORTED_FORMAT_HINT}
        modalDescription={
          <>
            Select a file or folder from this bucket to use as a knowledge source. When you select a
            folder, only supported files directly inside that folder are processed. Nested folders
            are not scanned. Unsupported file types are skipped. <SupportedFileTypesLink />
          </>
        }
        disabledPaths={{
          '/autogluon-tabular-training-pipeline': SYSTEM_FOLDER_DISABLED_REASON,
          '/autogluon-timeseries-training-pipeline': SYSTEM_FOLDER_DISABLED_REASON,
        }}
      />
      {isTemplateModalOpen && (
        <EvaluationTemplateModal onClose={() => setIsTemplateModalOpen(false)} />
      )}
      <AutoragExperimentSettings
        isOpen={isExperimentSettingsOpen}
        namespace={namespace}
        subscriptions={maasSubscriptionsQuery.data?.subscriptions ?? []}
        subscriptionsLoading={subscriptionsLoading}
        subscriptionsError={maasSubscriptionsQuery.error}
        subscriptionsLoaded={Boolean(maasSubscriptionsQuery.data)}
        manualSecrets={maasSecretsQuery.data ?? []}
        connectionsLoading={connectionsLoading}
        connectionsError={maasSecretsQuery.error}
        connectionsLoaded={Boolean(maasSecretsQuery.data)}
        refreshManualSecrets={async () => {
          const result = await maasSecretsQuery.refetch();
          if (result.isError) {
            throw result.error;
          }
          return result.data;
        }}
        refetchModels={() => maasModelsQuery.refetch()}
        source={maasPreviewSource}
        models={maasModels}
        modelsLoaded={maasModelsLoaded}
        modelsLoading={maasModelsQuery.isLoading}
        modelsFetching={maasModelsFetching}
        modelsError={maasModelsError ? maasModelsQuery.error : null}
        onClose={closeExperimentSettings}
        revertChanges={() => {
          reset();
          setMaaSPreviewSource(undefined);
        }}
        onSourceChange={previewMaaSSource}
      />
    </>
  );
}

export default AutoragConfigure;
