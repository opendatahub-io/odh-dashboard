import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Button,
  Content,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  MenuToggle,
  Select,
  SelectGroup,
  SelectList,
  SelectOption,
  Split,
  SplitItem,
} from '@patternfly/react-core';
import {
  Tearsheet,
  TearsheetBody,
  TearsheetFooter,
  TearsheetHeader,
} from '@patternfly/react-component-groups';
import React from 'react';
import { useFormContext } from 'react-hook-form';
import { EXPERIMENT_SETTINGS_FIELDS } from '~/app/schemas/configure.schema';
import type { ConfigureSchema } from '~/app/schemas/configure.schema';
import type {
  MaaSModel,
  MaaSModelAccessSource,
  MaaSSubscription,
  SecretListItem,
} from '~/app/types';
import { useRunTriggeredTracking } from '~/app/context/RunTriggeredTrackingContext';
import { fireAutoragModelsSelected, TrackingOutcome } from '~/app/utilities/tracking';
import MaaSConnectionModal from '~/app/components/common/MaaSConnectionModal';
import AutoragExperimentSettingsModelSelection from './AutoragExperimentSettingsModelSelection';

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
  manualSecrets?: SecretListItem[];
  refreshManualSecrets?: () => Promise<SecretListItem[] | undefined>;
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

// Foundation selections win when persisted values overlap before the user makes a choice.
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
  manualSecrets = [],
  refreshManualSecrets,
  source,
  onSourceChange,
}) => {
  const trackEvent = useTrackEvent();
  const {
    getValues,
    setValue,
    formState: { errors },
  } = useFormContext<ConfigureSchema>();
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
  const manualSecretsForDropdown = React.useMemo(() => {
    const generatedSubscriptionSecrets = new Set(
      subscriptions.map((subscription) => subscription.secretName),
    );
    return manualSecrets.filter(
      (secret) =>
        !generatedSubscriptionSecrets.has(secret.name) &&
        secret.generatedBy !== 'autorag' &&
        !secret.maasSubscription,
    );
  }, [manualSecrets, subscriptions]);

  const unavailableGeneratedSources = React.useMemo<MaaSSubscriptionSource[]>(() => {
    const sources = new Map<string, MaaSSubscriptionSource>();
    for (const secret of manualSecrets) {
      if (
        (secret.generatedBy === 'autorag' || secret.maasSubscription) &&
        secret.maasSubscription
      ) {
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

  const sourceOptions = React.useMemo<MaaSModelAccessSource[]>(
    () => [
      ...subscriptions.map((subscription) => ({
        kind: 'subscription' as const,
        name: subscription.name,
        label: subscription.displayName || subscription.name,
      })),
      ...unavailableGeneratedSources,
      ...manualSecretsForDropdown.map((secret) => ({
        kind: 'secret' as const,
        name: secret.name,
        label: secret.displayName || secret.name,
      })),
    ],
    [manualSecretsForDropdown, subscriptions, unavailableGeneratedSources],
  );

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
    if (
      !isOpen ||
      !hasSourceRequirement ||
      sourceInitializedRef.current ||
      (subscriptionsLoading && !subscriptionsError)
    ) {
      return;
    }
    const values = getValues();
    const generatedSubscription = values.maas_secret_name
      ? subscriptions.find((subscription) => subscription.secretName === values.maas_secret_name)
      : undefined;
    const generatedSecret = values.maas_secret_name
      ? manualSecrets.find((secret) => secret.name === values.maas_secret_name)
      : undefined;
    const currentSource = values.maas_subscription
      ? sourceOptions.find(
          (option) => option.kind === 'subscription' && option.name === values.maas_subscription,
        )
      : generatedSubscription
        ? sourceOptions.find(
            (option) =>
              option.kind === 'subscription' && option.name === generatedSubscription.name,
          )
        : generatedSecret?.maasSubscription
          ? sourceOptions.find(
              (option) =>
                option.kind === 'subscription' && option.name === generatedSecret.maasSubscription,
            )
          : values.maas_secret_name
            ? sourceOptions.find(
                (option) => option.kind === 'secret' && option.name === values.maas_secret_name,
              )
            : undefined;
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
    sourceOptions,
    subscriptions,
    subscriptionsError,
    subscriptionsLoading,
  ]);

  const hasFieldErrors = EXPERIMENT_SETTINGS_FIELDS.some((field) => errors[field]);
  const hasIncompleteModelSelection =
    draftForSave.generationModels.length === 0 || draftForSave.embeddingModels.length === 0;
  const sourceIsRequiredAndMissing = hasSourceRequirement && !activeSource;
  const sourceIsUnavailable =
    activeSource?.kind === 'subscription' && activeSource.unavailable === true;
  const isSaveDisabled =
    hasFieldErrors ||
    hasIncompleteModelSelection ||
    sourceIsRequiredAndMissing ||
    sourceIsUnavailable ||
    (hasSourceRequirement && (!modelsLoaded || modelsFetching)) ||
    Boolean(modelsError);

  const fireModelsSelected = (outcome: TrackingOutcome) => {
    const { generation_models: foundationModels, embedding_models: embeddingModels } = getValues();
    fireAutoragModelsSelected(trackEvent, {
      countOfFoundationModels: foundationModels.length,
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
    // Product decision: an explicit source choice takes precedence over any persisted-source
    // restoration that may finish asynchronously after the user makes the choice.
    sourceInitializedRef.current = true;
    if (!activeSource || sourceValue(activeSource) !== sourceValue(option)) {
      setDraft({ generationModels: [], embeddingModels: [] });
    }
    updateSource(option);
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
      aria-labelledby={MODEL_SELECTION_MODAL_TITLE_ID}
      aria-describedby={MODEL_SELECTION_MODAL_DESCRIPTION_ID}
      data-testid="experiment-settings-modal"
    >
      {/* Product decision: keep the title specific to model selection rather than generic experiment settings. */}
      <TearsheetHeader
        labelId={MODEL_SELECTION_MODAL_TITLE_ID}
        descriptorId={MODEL_SELECTION_MODAL_DESCRIPTION_ID}
        title="Select foundation and embedding models."
        description="Choose at least one foundation model and one embedding model. Each model can be selected in only one category."
      />
      <TearsheetBody>
        {hasSourceRequirement ? (
          <>
            <FormGroup label="Model access" fieldId="autorag-model-access-source" isRequired>
              <Split hasGutter className="pf-v6-u-w-100">
                <SplitItem isFilled>
                  <Select
                    isOpen={isSourceSelectOpen}
                    selected={activeSource ? sourceValue(activeSource) : undefined}
                    onOpenChange={setIsSourceSelectOpen}
                    toggle={(toggleRef) => (
                      <MenuToggle
                        ref={toggleRef}
                        onClick={() => setIsSourceSelectOpen((open) => !open)}
                        isExpanded={isSourceSelectOpen}
                        data-testid="autorag-model-access-select"
                      >
                        {activeSource?.label ?? 'Select a subscription or connection'}
                      </MenuToggle>
                    )}
                    shouldFocusToggleOnSelect
                  >
                    <SelectList>
                      <SelectGroup label="Subscriptions">
                        {subscriptions.length === 0 && unavailableGeneratedSources.length === 0 ? (
                          <SelectOption
                            value="no-subscriptions"
                            isDisabled
                            aria-disabled="true"
                            data-testid="autorag-no-subscriptions-option"
                          >
                            No subscriptions available
                          </SelectOption>
                        ) : (
                          [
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
                              isDisabled={subscription.unavailable}
                              onClick={() => {
                                if (!subscription.unavailable) {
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
                          ))
                        )}
                      </SelectGroup>
                      {/* Product decision: manual Kubernetes Secrets are grouped as future-safe
                          model access rather than being presented as a connection-only type. */}
                      <SelectGroup label="Other model access">
                        {manualSecretsForDropdown.length === 0 ? (
                          <SelectOption
                            value="no-connections"
                            isDisabled
                            aria-disabled="true"
                            data-testid="autorag-no-connections-option"
                          >
                            No connections added
                          </SelectOption>
                        ) : (
                          manualSecretsForDropdown.map((secret) => (
                            <SelectOption
                              key={`secret:${secret.name}`}
                              value={`secret:${secret.name}`}
                              onClick={() =>
                                commitSource({
                                  kind: 'secret',
                                  name: secret.name,
                                  label: secret.displayName || secret.name,
                                })
                              }
                              data-testid={`autorag-secret-option-${secret.name}`}
                            >
                              {secret.displayName || secret.name}
                            </SelectOption>
                          ))
                        )}
                      </SelectGroup>
                    </SelectList>
                  </Select>
                </SplitItem>
                <SplitItem>
                  <Button
                    variant="link"
                    onClick={() => setIsConnectionModalOpen(true)}
                    data-testid="autorag-add-connection"
                  >
                    Add connection
                  </Button>
                </SplitItem>
              </Split>
              {/* Product decision: subscription failures keep manual fallback available without
                  exposing a retry control; explain the failure inline instead of using a warning
                  Alert. */}
              {subscriptionsError ? (
                <FormHelperText>
                  <HelperText>
                    <HelperTextItem variant="error" data-testid="autorag-subscriptions-error">
                      Couldn’t load subscriptions. Select or add a connection instead.
                    </HelperTextItem>
                  </HelperText>
                </FormHelperText>
              ) : null}
              <Content component="small">
                Choose the subscription or connection to use for this run.
              </Content>
            </FormGroup>
          </>
        ) : null}
        <AutoragExperimentSettingsModelSelection
          models={models}
          modelsLoaded={modelsLoaded}
          modelsLoading={modelsLoading}
          modelsError={modelsError}
          hasModelAccess={!hasSourceRequirement || Boolean(activeSource)}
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
