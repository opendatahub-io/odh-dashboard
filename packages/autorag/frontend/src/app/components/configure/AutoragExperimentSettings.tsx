import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Button,
  Content,
  Flex,
  FlexItem,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  Popover,
  Select,
  SelectGroup,
  SelectList,
  SelectOption,
  Spinner,
} from '@patternfly/react-core';
import { CubesIcon, ExclamationCircleIcon, ExclamationTriangleIcon } from '@patternfly/react-icons';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetFooter,
  TearsheetHeader,
} from '@patternfly/react-component-groups';
import React from 'react';
import { useFormContext } from 'react-hook-form';
import type { ConfigureSchema } from '~/app/schemas/configure.schema';
import type {
  MaaSModel,
  MaaSModelAccessSource,
  MaaSSubscription,
  SecretListItem,
} from '~/app/types';
import { useRunTriggeredTracking } from '~/app/context/RunTriggeredTrackingContext';
import { fireAutoragModelsSelected, TrackingOutcome } from '~/app/utilities/tracking';
import {
  getMaaSConnectionsErrorMessage,
  getMaaSModelsErrorDetails,
  getMaaSSubscriptionsErrorMessage,
} from '~/app/utilities/maasErrorMessages';
import MaaSConnectionModal from '~/app/components/common/MaaSConnectionModal';
import AutoragExperimentSettingsModelSelection, {
  ModelAccessHelpContent,
  type ModelSelectionEmptyState,
} from './AutoragExperimentSettingsModelSelection';

type AutoragExperimentSettingsProps = {
  isOpen: boolean;
  onClose: () => void;
  revertChanges: () => void;
  models: MaaSModel[];
  modelsLoaded: boolean;
  modelsLoading: boolean;
  /** True while the active source's model result is being refreshed. */
  modelsFetching?: boolean;
  modelsError?: Error | null;
  /** Optional for backwards-compatible isolated component tests. */
  namespace?: string;
  subscriptions?: MaaSSubscription[];
  subscriptionsLoading?: boolean;
  subscriptionsError?: Error | null;
  subscriptionsLoaded?: boolean;
  manualSecrets?: SecretListItem[];
  connectionsLoading?: boolean;
  connectionsError?: Error | null;
  connectionsLoaded?: boolean;
  refreshManualSecrets?: () => Promise<SecretListItem[] | undefined>;
  refetchModels?: () => Promise<unknown>;
  source?: MaaSModelAccessSource;
  onSourceChange?: (source: MaaSModelAccessSource | undefined) => void;
};

type ModelSelectionDraft = {
  generationModels: string[];
  embeddingModels: string[];
};

type MaaSSubscriptionSource = Extract<MaaSModelAccessSource, { kind: 'subscription' }>;

const MODEL_SELECTION_MODAL_TITLE_ID = 'autorag-model-selection-modal-title';
const MODEL_SELECTION_MODAL_DESCRIPTION_ID = 'autorag-model-selection-modal-description';
const MODEL_ACCESS_LABEL_ID = 'autorag-model-access-label';
const MODEL_ACCESS_VALUE_ID = 'autorag-model-access-value';

// Generation selections win when persisted values overlap before the user makes a choice.
const resolveModelSelectionOverlap = ({
  generationModels,
  embeddingModels,
}: ModelSelectionDraft): ModelSelectionDraft => {
  const generationModelIds = new Set(generationModels);
  return {
    generationModels,
    embeddingModels: embeddingModels.filter((modelId) => !generationModelIds.has(modelId)),
  };
};

const filterModelSelectionToAvailableModels = (
  draft: ModelSelectionDraft,
  availableModelIds: Set<string>,
): ModelSelectionDraft =>
  resolveModelSelectionOverlap({
    generationModels: draft.generationModels.filter((modelId) => availableModelIds.has(modelId)),
    embeddingModels: draft.embeddingModels.filter((modelId) => availableModelIds.has(modelId)),
  });

const areModelSelectionsEqual = (
  first: ModelSelectionDraft,
  second: ModelSelectionDraft,
): boolean =>
  first.generationModels.length === second.generationModels.length &&
  first.embeddingModels.length === second.embeddingModels.length &&
  first.generationModels.every((modelId, index) => modelId === second.generationModels[index]) &&
  first.embeddingModels.every((modelId, index) => modelId === second.embeddingModels[index]);

const sourceValue = (source: MaaSModelAccessSource): string => `${source.kind}:${source.name}`;

type AccessListError = {
  title: string;
  message: string;
};

type ModelSelectionEmptyStateInput = {
  activeSource?: MaaSModelAccessSource;
  models: MaaSModel[];
  modelsLoaded: boolean;
  modelsLoading: boolean;
  modelsFetching: boolean;
  modelsError?: Error | null;
  subscriptionsLoading: boolean;
  subscriptionsError?: Error | null;
  connectionsLoading: boolean;
  connectionsError?: Error | null;
  sourceIsUnavailable: boolean;
};

const getAccessListErrors = ({
  activeSource,
  subscriptionsError,
  connectionsError,
}: Pick<
  ModelSelectionEmptyStateInput,
  'activeSource' | 'subscriptionsError' | 'connectionsError'
>): AccessListError[] => {
  if (activeSource?.kind === 'subscription') {
    return subscriptionsError
      ? [
          {
            title: 'Unable to load subscriptions',
            message: getMaaSSubscriptionsErrorMessage(subscriptionsError),
          },
        ]
      : [];
  }
  if (activeSource?.kind === 'secret') {
    return connectionsError
      ? [
          {
            title: 'Unable to load MaaS connections',
            message: getMaaSConnectionsErrorMessage(connectionsError),
          },
        ]
      : [];
  }

  return [
    subscriptionsError
      ? {
          title: 'Unable to load subscriptions',
          message: getMaaSSubscriptionsErrorMessage(subscriptionsError),
        }
      : undefined,
    connectionsError
      ? {
          title: 'Unable to load MaaS connections',
          message: getMaaSConnectionsErrorMessage(connectionsError),
        }
      : undefined,
  ].filter((error): error is AccessListError => Boolean(error));
};

const getAccessListDescription = (errors: AccessListError[]): React.ReactNode => {
  if (errors.length < 2) {
    return errors[0]?.message;
  }
  return (
    <>
      {errors.map((error) => (
        <Content component="p" key={error.title}>
          {error.message}
        </Content>
      ))}
    </>
  );
};

const getModelSelectionEmptyState = ({
  activeSource,
  models,
  modelsLoaded,
  modelsLoading,
  modelsFetching,
  modelsError,
  subscriptionsLoading,
  subscriptionsError,
  connectionsLoading,
  connectionsError,
  sourceIsUnavailable,
}: ModelSelectionEmptyStateInput): ModelSelectionEmptyState | undefined => {
  const accessListErrors = getAccessListErrors({
    activeSource,
    subscriptionsError,
    connectionsError,
  });
  const accessListLoading = activeSource
    ? activeSource.kind === 'subscription'
      ? subscriptionsLoading
      : connectionsLoading
    : subscriptionsLoading || connectionsLoading;

  if (accessListLoading) {
    return {
      kind: 'access-loading',
      title: 'Loading model access',
      icon: Spinner,
      testId: 'model-access-loading',
    };
  }

  const modelRequestLoading =
    Boolean(activeSource) &&
    (modelsLoading ||
      modelsFetching ||
      (!modelsLoaded && !modelsError && !sourceIsUnavailable && accessListErrors.length === 0));
  if (modelRequestLoading) {
    return {
      kind: 'model-loading',
      title: 'Loading models',
      icon: Spinner,
      testId: 'model-selection-empty-state',
    };
  }

  if (activeSource && !sourceIsUnavailable && modelsError) {
    const { title, message } = getMaaSModelsErrorDetails(modelsError);
    return {
      kind: 'model-error',
      title,
      description: message,
      icon: ExclamationCircleIcon,
      status: 'danger',
      testId: 'model-selection-empty-state',
    };
  }

  if (accessListErrors.length > 0) {
    return {
      kind: 'access-error',
      title:
        accessListErrors.length > 1 ? 'Unable to load model access' : accessListErrors[0].title,
      description: getAccessListDescription(accessListErrors),
      icon: ExclamationCircleIcon,
      status: 'danger',
      testId: 'model-access-error',
    };
  }

  if (sourceIsUnavailable) {
    return {
      kind: 'source-unavailable',
      title: 'Model access unavailable',
      description:
        'The selected source is no longer available. Choose another subscription or connection.',
      icon: ExclamationCircleIcon,
      status: 'danger',
      testId: 'model-selection-empty-state',
    };
  }

  if (!activeSource) {
    return {
      kind: 'no-source',
      title: 'Select a model access source to view available models',
      description: 'Select a subscription or connection above to view available models.',
      icon: CubesIcon,
      testId: 'model-access-required',
    };
  }

  if (modelsLoaded && !modelsError) {
    const readyModelCount = models.filter((model) => model.ready).length;
    if (readyModelCount === 0) {
      return {
        kind: 'no-models',
        title: 'No models available',
        description: 'The selected source does not currently have any models available.',
        icon: ExclamationTriangleIcon,
        status: 'warning',
        testId: 'model-selection-empty-state',
      };
    }
    if (readyModelCount === 1) {
      return {
        kind: 'insufficient-models',
        title: 'Not enough models available',
        description:
          'This source has only one ready model. Choose another source with at least two ready models.',
        icon: ExclamationTriangleIcon,
        status: 'warning',
        testId: 'model-selection-empty-state',
      };
    }
  }

  return undefined;
};

const AutoragExperimentSettings: React.FC<AutoragExperimentSettingsProps> = ({
  isOpen,
  onClose,
  revertChanges,
  models,
  modelsLoaded,
  modelsLoading,
  modelsFetching = false,
  modelsError,
  namespace,
  subscriptions = [],
  subscriptionsLoading = false,
  subscriptionsError,
  subscriptionsLoaded = false,
  manualSecrets = [],
  connectionsLoading = false,
  connectionsError,
  connectionsLoaded = false,
  refreshManualSecrets,
  refetchModels,
  source,
  onSourceChange,
}) => {
  const trackEvent = useTrackEvent();
  const { getValues, setValue } = useFormContext<ConfigureSchema>();
  const { onModelsConfigured } = useRunTriggeredTracking();
  const [draft, setDraft] = React.useState<ModelSelectionDraft>(() => {
    const values = getValues();
    return resolveModelSelectionOverlap({
      generationModels: values.generation_models,
      embeddingModels: values.embedding_models,
    });
  });
  const activeSource = source;
  const updateSource = React.useCallback(
    (nextSource: MaaSModelAccessSource | undefined) => {
      onSourceChange?.(nextSource);
    },
    [onSourceChange],
  );
  const [isSourceSelectOpen, setIsSourceSelectOpen] = React.useState(false);
  const [isConnectionModalOpen, setIsConnectionModalOpen] = React.useState(false);
  const [isModelRequirementsOpen, setIsModelRequirementsOpen] = React.useState(false);
  const hasOpenedRef = React.useRef(false);
  const sourceInitializedRef = React.useRef(false);
  const hasSourceRequirement = namespace !== undefined;
  const availableModelIds = React.useMemo(
    () => new Set(models.filter((model) => model.ready).map((model) => model.id)),
    [models],
  );
  const shouldReconcileDraftAgainstModels =
    modelsLoaded && (models.length > 0 || hasSourceRequirement);
  const draftForSave = React.useMemo(
    () =>
      shouldReconcileDraftAgainstModels
        ? filterModelSelectionToAvailableModels(draft, availableModelIds)
        : draft,
    [availableModelIds, draft, shouldReconcileDraftAgainstModels],
  );
  const manualSecretsForDropdown = React.useMemo(
    () => manualSecrets.filter((secret) => secret.generatedBy !== 'autorag'),
    [manualSecrets],
  );

  React.useEffect(() => {
    if (!isModelRequirementsOpen) {
      return undefined;
    }
    const handleDocumentKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      setIsModelRequirementsOpen(false);
    };
    document.addEventListener('keydown', handleDocumentKeyDown, true);
    return () => document.removeEventListener('keydown', handleDocumentKeyDown, true);
  }, [isModelRequirementsOpen]);
  const subscriptionsReady =
    !subscriptionsLoading &&
    !subscriptionsError &&
    (subscriptionsLoaded || subscriptions.length > 0);
  const manualAccessListReady =
    !connectionsLoading && !connectionsError && (connectionsLoaded || manualSecrets.length > 0);

  const unavailableGeneratedSources = React.useMemo<MaaSSubscriptionSource[]>(() => {
    const sources = new Map<string, MaaSSubscriptionSource>();
    for (const secret of manualSecrets) {
      if (secret.generatedBy === 'autorag' && secret.maasSubscription) {
        sources.set(secret.maasSubscription, {
          kind: 'subscription',
          name: secret.maasSubscription,
          label: `${secret.maasSubscription} (temporarily unavailable)`,
          unavailable: true,
        });
      }
    }
    const currentSubscription = getValues().maas_subscription;
    if (
      currentSubscription &&
      !sources.has(currentSubscription) &&
      !subscriptions.some((subscription) => subscription.name === currentSubscription)
    ) {
      sources.set(currentSubscription, {
        kind: 'subscription',
        name: currentSubscription,
        label: `${currentSubscription} (temporarily unavailable)`,
        unavailable: true,
      });
    }
    return [...sources.values()].filter(
      (candidate) => !subscriptions.some((subscription) => subscription.name === candidate.name),
    );
  }, [getValues, manualSecrets, subscriptions]);

  React.useEffect(() => {
    if (!isOpen) {
      hasOpenedRef.current = false;
      sourceInitializedRef.current = false;
      updateSource(undefined);
      return;
    }
    if (!hasOpenedRef.current) {
      hasOpenedRef.current = true;
      const values = getValues();
      setDraft(
        resolveModelSelectionOverlap({
          generationModels: values.generation_models,
          embeddingModels: values.embedding_models,
        }),
      );
    }
  }, [getValues, isOpen, updateSource]);

  React.useEffect(() => {
    if (!isOpen || !shouldReconcileDraftAgainstModels) {
      return;
    }

    setDraft((currentDraft) => {
      const reconciledDraft = filterModelSelectionToAvailableModels(
        currentDraft,
        availableModelIds,
      );
      return areModelSelectionsEqual(currentDraft, reconciledDraft)
        ? currentDraft
        : reconciledDraft;
    });
  }, [availableModelIds, isOpen, shouldReconcileDraftAgainstModels]);

  React.useEffect(() => {
    if (!isOpen || !hasSourceRequirement || sourceInitializedRef.current) {
      return;
    }
    const values = getValues();
    const persistedSubscriptionName = values.maas_subscription.trim();
    const persistedSecretName = values.maas_secret_name.trim();
    let currentSource: MaaSModelAccessSource | undefined;

    if (persistedSubscriptionName) {
      // A subscription source is restored only from a settled, successful
      // access-list response; cached data from a failed refresh is not trusted.
      if (!subscriptionsReady) {
        return;
      }
      const subscription = subscriptions.find(
        (candidate) => candidate.name === persistedSubscriptionName,
      );
      if (subscription) {
        currentSource = {
          kind: 'subscription',
          name: subscription.name,
          label: subscription.displayName || subscription.name,
        };
      } else {
        currentSource = {
          kind: 'subscription',
          name: persistedSubscriptionName,
          label: `${persistedSubscriptionName} (temporarily unavailable)`,
          unavailable: true,
        };
      }
    } else if (persistedSecretName) {
      // Manual connections do not depend on subscription discovery. Restore
      // them as soon as their own list is available.
      if (!manualAccessListReady) {
        return;
      }
      const persistedSecret = manualSecrets.find((secret) => secret.name === persistedSecretName);
      if (persistedSecret?.generatedBy === 'autorag') {
        if (!persistedSecret.maasSubscription || !subscriptionsReady) {
          return;
        }
        const subscription = subscriptions.find(
          (candidate) => candidate.name === persistedSecret.maasSubscription,
        );
        currentSource = subscription
          ? {
              kind: 'subscription',
              name: subscription.name,
              label: subscription.displayName || subscription.name,
            }
          : {
              kind: 'subscription',
              name: persistedSecret.maasSubscription,
              label: `${persistedSecret.maasSubscription} (temporarily unavailable)`,
              unavailable: true,
            };
      } else if (persistedSecret) {
        currentSource = {
          kind: 'secret',
          name: persistedSecret.name,
          label: persistedSecret.displayName || persistedSecret.name,
        };
      }
    }

    if (currentSource) {
      sourceInitializedRef.current = true;
      updateSource(currentSource);
    }
    // Product decision: new runs require an explicit model-access choice. Only a source already
    // persisted in the form may be restored automatically during reconfigure. Reaching the end
    // without a current source intentionally leaves the draft unselected.
  }, [
    getValues,
    hasSourceRequirement,
    isOpen,
    manualSecrets,
    updateSource,
    subscriptions,
    subscriptionsLoaded,
    subscriptionsError,
    subscriptionsLoading,
    subscriptionsReady,
    connectionsLoaded,
    connectionsError,
    connectionsLoading,
    manualAccessListReady,
  ]);

  React.useEffect(() => {
    if (!isOpen || activeSource?.kind !== 'subscription' || !activeSource.unavailable) {
      return;
    }
    const recoveredSubscription = subscriptions.find(
      (subscription) => subscription.name === activeSource.name,
    );
    if (recoveredSubscription) {
      updateSource({
        kind: 'subscription',
        name: recoveredSubscription.name,
        label: recoveredSubscription.displayName || recoveredSubscription.name,
      });
    }
  }, [activeSource, isOpen, subscriptions, updateSource]);

  const hasIncompleteModelSelection =
    draftForSave.generationModels.length === 0 || draftForSave.embeddingModels.length === 0;
  const sourceIsRequiredAndMissing = hasSourceRequirement && !activeSource;
  // A selected subscription may remain visible from settled query data during a background
  // refetch, but it cannot be saved until the current access list is settled successfully.
  const hasSubscriptionAccessListState =
    subscriptionsLoaded ||
    subscriptionsLoading ||
    Boolean(subscriptionsError) ||
    subscriptions.length > 0;
  const subscriptionAccessListNotReady =
    activeSource?.kind === 'subscription' && hasSubscriptionAccessListState && !subscriptionsReady;
  const hasManualAccessListState =
    connectionsLoaded ||
    connectionsLoading ||
    Boolean(connectionsError) ||
    manualSecrets.length > 0;
  // Manual fallback remains independent of subscription discovery, but a selected manual
  // connection cannot be saved against a stale or failed connection list.
  const manualAccessListNotReady =
    activeSource?.kind === 'secret' && hasManualAccessListState && !manualAccessListReady;
  const sourceIsMissingFromAccessList =
    Boolean(activeSource) &&
    ((activeSource?.kind === 'subscription' &&
      subscriptionsReady &&
      !subscriptions.some((subscription) => subscription.name === activeSource.name)) ||
      (activeSource?.kind === 'secret' &&
        manualAccessListReady &&
        !manualSecretsForDropdown.some((secret) => secret.name === activeSource.name)));
  const sourceIsUnavailable =
    (activeSource?.kind === 'subscription' && activeSource.unavailable === true) ||
    sourceIsMissingFromAccessList;
  const modelSelectionEmptyState = hasSourceRequirement
    ? getModelSelectionEmptyState({
        activeSource,
        models,
        modelsLoaded,
        modelsLoading,
        modelsFetching,
        modelsError,
        subscriptionsLoading,
        subscriptionsError,
        connectionsLoading,
        connectionsError,
        sourceIsUnavailable,
      })
    : undefined;
  const hasInsufficientReadyModels =
    modelSelectionEmptyState?.kind === 'no-models' ||
    modelSelectionEmptyState?.kind === 'insufficient-models';
  const isSaveDisabled =
    hasIncompleteModelSelection ||
    sourceIsRequiredAndMissing ||
    sourceIsUnavailable ||
    subscriptionAccessListNotReady ||
    manualAccessListNotReady ||
    (hasSourceRequirement && (!modelsLoaded || modelsFetching)) ||
    hasInsufficientReadyModels ||
    Boolean(modelsError);

  const fireModelsSelected = (outcome: TrackingOutcome) => {
    const { generation_models: generationModels, embedding_models: embeddingModels } = getValues();
    fireAutoragModelsSelected(trackEvent, {
      countOfFoundationModels: generationModels.length,
      countOfEmbeddingModels: embeddingModels.length,
      outcome,
      success: true,
    });
    // Only a completed (submit) selection counts toward "AutoRAG Flow Exited" funnel progress —
    // a cancelled tear sheet reverts to the prior selection, so it isn't a real milestone.
    if (outcome === TrackingOutcome.submit) {
      onModelsConfigured();
    }
  };

  const closeWithoutSaving = () => {
    fireModelsSelected(TrackingOutcome.cancel);
    revertChanges();
    onClose();
  };

  const commitSource = (option: MaaSModelAccessSource) => {
    // Cached subscription options remain visible during a failed refresh, but
    // cannot be selected until the current access list succeeds.
    if (option.kind === 'subscription' && !subscriptionsReady) {
      return;
    }
    // Product decision: an explicit source choice takes precedence over any persisted-source
    // restoration that may finish asynchronously after the user makes the choice.
    sourceInitializedRef.current = true;
    if (!activeSource || sourceValue(activeSource) !== sourceValue(option)) {
      setDraft({ generationModels: [], embeddingModels: [] });
    }
    updateSource(option);
    if (modelsError && activeSource && sourceValue(activeSource) === sourceValue(option)) {
      void refetchModels?.();
    }
    setIsSourceSelectOpen(false);
  };

  const handleSaveClick = () => {
    const { generationModels, embeddingModels } = draftForSave;
    // The Save button's disabled state is derived from RHF errors, which updates asynchronously
    // relative to field values. Re-check the draft at click time before committing the tear sheet.
    if (isSaveDisabled) {
      return;
    }
    if (hasSourceRequirement) {
      // sourceIsRequiredAndMissing returned above when a required source is absent.
      const sourceToCommit = activeSource!;
      if (sourceToCommit.kind === 'subscription') {
        setValue('maas_subscription', sourceToCommit.name, {
          shouldDirty: true,
          shouldValidate: true,
        });
        setValue('maas_secret_name', '', { shouldDirty: true, shouldValidate: true });
      } else {
        setValue('maas_subscription', '', { shouldDirty: true, shouldValidate: true });
        setValue('maas_secret_name', sourceToCommit.name, {
          shouldDirty: true,
          shouldValidate: true,
        });
      }
    }
    setValue('generation_models', generationModels, { shouldDirty: true, shouldValidate: true });
    setValue('embedding_models', embeddingModels, { shouldDirty: true, shouldValidate: true });
    fireModelsSelected(TrackingOutcome.submit);
    onClose();
  };

  const handleManualConnectionSubmit = async (secretName: string) => {
    const refreshed = refreshManualSecrets ? await refreshManualSecrets() : manualSecrets;
    const secret = refreshed?.find((item) => item.name === secretName);
    if (!secret) {
      throw new Error('The new connection was not found after refreshing the connection list.');
    }
    commitSource({
      kind: 'secret',
      name: secret.name,
      label: secret.displayName || secret.name,
    });
  };

  return (
    <Tearsheet
      isOpen={isOpen}
      onClose={closeWithoutSaving}
      onEscapePress={(event) => {
        if (isModelRequirementsOpen) {
          event.preventDefault();
          event.stopPropagation();
          setIsModelRequirementsOpen(false);
          return;
        }
        if (isConnectionModalOpen) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
        if (isSourceSelectOpen) {
          // Let PatternFly Select handle Escape so it closes the menu and restores
          // focus to the model-access toggle. The tear sheet owns Escape only when
          // no nested control is open.
          return;
        }
        closeWithoutSaving();
      }}
      aria-labelledby={MODEL_SELECTION_MODAL_TITLE_ID}
      aria-describedby={MODEL_SELECTION_MODAL_DESCRIPTION_ID}
      data-testid="experiment-settings-modal"
    >
      {/* Product decision: keep the title specific to model selection rather than generic experiment settings. */}
      <TearsheetHeader
        labelId={MODEL_SELECTION_MODAL_TITLE_ID}
        descriptorId={MODEL_SELECTION_MODAL_DESCRIPTION_ID}
        title="Select generation and embedding models"
        description={
          <>
            <span>
              Choose at least one generation model and one embedding model. Each model can be
              selected in only one category.{' '}
            </span>
            <Popover
              bodyContent={<ModelAccessHelpContent />}
              aria-label="Model requirements"
              maxWidth="30rem"
              isVisible={isModelRequirementsOpen}
              shouldOpen={() => setIsModelRequirementsOpen(true)}
              shouldClose={() => setIsModelRequirementsOpen(false)}
            >
              <Button variant="link" isInline data-testid="model-requirements-help">
                Learn about model requirements
              </Button>
            </Popover>
            <span>.</span>
          </>
        }
      />
      <TearsheetBody className="pf-v6-u-display-flex pf-v6-u-flex-direction-column pf-v6-u-flex-fill pf-v6-u-h-100 pf-v6-u-min-height">
        {hasSourceRequirement ? (
          <Flex
            direction={{ default: 'column' }}
            gap={{ default: 'gapSm' }}
            data-testid="autorag-model-access-section"
          >
            <Content
              id={MODEL_ACCESS_LABEL_ID}
              component="h4"
              className="autorag-model-selection__label"
            >
              Model access
            </Content>
            <FormGroup fieldId="autorag-model-access-source">
              <Flex
                direction={{ default: 'column', md: 'row' }}
                gap={{ default: 'gapSm' }}
                alignItems={{ default: 'alignItemsStretch', md: 'alignItemsFlexStart' }}
                data-testid="autorag-model-access-controls"
              >
                <FlexItem flex={{ default: 'flex_1' }}>
                  <Select
                    isOpen={isSourceSelectOpen}
                    selected={activeSource ? sourceValue(activeSource) : undefined}
                    onOpenChange={setIsSourceSelectOpen}
                    toggle={(toggleRef) => (
                      <MenuToggle
                        ref={toggleRef}
                        className="pf-v6-u-w-100"
                        onClick={() => setIsSourceSelectOpen((open) => !open)}
                        isExpanded={isSourceSelectOpen}
                        status={modelSelectionEmptyState?.status}
                        aria-labelledby={`${MODEL_ACCESS_LABEL_ID} ${MODEL_ACCESS_VALUE_ID}`}
                        data-testid="autorag-model-access-select"
                      >
                        <span id={MODEL_ACCESS_VALUE_ID}>
                          {activeSource?.label ?? 'Select a subscription or connection'}
                        </span>
                      </MenuToggle>
                    )}
                    shouldFocusToggleOnSelect
                  >
                    <SelectList>
                      <SelectGroup label="Subscriptions">
                        {subscriptions.length === 0 ? (
                          <SelectOption
                            value="no-subscriptions"
                            isDisabled
                            aria-disabled="true"
                            data-testid="autorag-no-subscriptions-option"
                          >
                            No subscriptions available
                          </SelectOption>
                        ) : null}
                        {[
                          ...subscriptions.map((subscription) => ({
                            name: subscription.name,
                            label: subscription.displayName || subscription.name,
                            unavailable: false,
                          })),
                          ...unavailableGeneratedSources,
                        ].map((subscription) => (
                          <SelectOption
                            key={`subscription:${subscription.name}`}
                            value={`subscription:${subscription.name}`}
                            isDisabled={subscription.unavailable || !subscriptionsReady}
                            onClick={() => {
                              if (!subscription.unavailable && subscriptionsReady) {
                                commitSource({
                                  kind: 'subscription',
                                  name: subscription.name,
                                  label: subscription.label,
                                });
                              }
                            }}
                            data-testid={`autorag-subscription-option-${subscription.name}`}
                          >
                            {subscription.label}
                          </SelectOption>
                        ))}
                      </SelectGroup>
                      <SelectGroup label="Connections">
                        {manualSecretsForDropdown.length === 0 ? (
                          <SelectOption
                            value="no-connections"
                            isDisabled
                            aria-disabled="true"
                            data-testid="autorag-no-connections-option"
                          >
                            No connections available
                          </SelectOption>
                        ) : null}
                        {manualSecretsForDropdown.map((secret) => (
                          <SelectOption
                            key={`secret:${secret.name}`}
                            value={`secret:${secret.name}`}
                            isDisabled={!manualAccessListReady}
                            onClick={() => {
                              if (!manualAccessListReady) {
                                return;
                              }
                              commitSource({
                                kind: 'secret',
                                name: secret.name,
                                label: secret.displayName || secret.name,
                              });
                            }}
                            data-testid={`autorag-secret-option-${secret.name}`}
                          >
                            {secret.displayName || secret.name}
                          </SelectOption>
                        ))}
                      </SelectGroup>
                    </SelectList>
                  </Select>
                </FlexItem>
                <FlexItem>
                  <Button
                    variant="secondary"
                    onClick={() => setIsConnectionModalOpen(true)}
                    data-testid="autorag-add-connection"
                  >
                    Add other model access
                  </Button>
                </FlexItem>
              </Flex>
              {/* Product decision: keep this instructional helper visible in every model-access
                  state; state-specific feedback is represented by the model-area EmptyState. */}
              <FormHelperText className="pf-v6-u-mt-sm">
                <HelperText>
                  <HelperTextItem data-testid="autorag-model-access-helper">
                    Choose a subscription or connection to load available models.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>
          </Flex>
        ) : null}
        <AutoragExperimentSettingsModelSelection
          models={models}
          modelsLoaded={modelsLoaded}
          modelsLoading={modelsLoading || modelsFetching}
          modelsError={modelsError}
          hasModelAccess={!hasSourceRequirement || Boolean(activeSource && !sourceIsUnavailable)}
          emptyState={modelSelectionEmptyState}
          generationModels={draft.generationModels}
          embeddingModels={draft.embeddingModels}
          onGenerationModelsChange={(generationModels) =>
            setDraft((current) => ({ ...current, generationModels }))
          }
          onEmbeddingModelsChange={(embeddingModels) =>
            setDraft((current) => ({ ...current, embeddingModels }))
          }
        />
      </TearsheetBody>
      <TearsheetFooter>
        <Button
          variant="primary"
          onClick={handleSaveClick}
          isDisabled={isSaveDisabled}
          data-testid="experiment-settings-save"
        >
          Save
        </Button>
        <Button
          variant="link"
          onClick={closeWithoutSaving}
          data-testid="experiment-settings-cancel"
        >
          Cancel
        </Button>
      </TearsheetFooter>
      {isConnectionModalOpen ? (
        <MaaSConnectionModal
          namespace={namespace ?? ''}
          onClose={() => setIsConnectionModalOpen(false)}
          onSubmit={handleManualConnectionSubmit}
        />
      ) : null}
    </Tearsheet>
  );
};

export default AutoragExperimentSettings;
