import { useTrackEvent } from '@odh-dashboard/analytics/react';
import {
  Alert,
  Button,
  Content,
  FormGroup,
  MenuToggle,
  Select,
  SelectGroup,
  SelectList,
  SelectOption,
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
  /** Optional for backwards-compatible isolated component tests. */
  namespace?: string;
  subscriptions?: MaaSSubscription[];
  subscriptionsLoading?: boolean;
  subscriptionsError?: Error | null;
  manualSecrets?: SecretListItem[];
  refreshManualSecrets?: () => Promise<SecretListItem[] | undefined>;
  onSourcePreviewChange?: (source: MaaSModelAccessSource | undefined) => void;
};

type ModelSelectionDraft = {
  generationModels: string[];
  embeddingModels: string[];
};

const MODEL_SELECTION_MODAL_TITLE_ID = 'autorag-model-selection-modal-title';
const MODEL_SELECTION_MODAL_DESCRIPTION_ID = 'autorag-model-selection-modal-description';

// Foundation selections win when persisted values overlap before the user makes a choice.
const resolveModelSelectionOverlap = ({
  generationModels,
  embeddingModels,
}: ModelSelectionDraft): ModelSelectionDraft => ({
  generationModels,
  embeddingModels: embeddingModels.filter((modelId) => !generationModels.includes(modelId)),
});

const sourceValue = (source: MaaSModelAccessSource): string => `${source.kind}:${source.name}`;

const AutoragExperimentSettings: React.FC<AutoragExperimentSettingsProps> = ({
  isOpen,
  onClose,
  revertChanges,
  models,
  modelsLoaded,
  modelsLoading,
  namespace,
  subscriptions = [],
  subscriptionsLoading = false,
  subscriptionsError,
  manualSecrets = [],
  refreshManualSecrets,
  onSourcePreviewChange,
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
  const [source, setSource] = React.useState<MaaSModelAccessSource>();
  const [isSourceSelectOpen, setIsSourceSelectOpen] = React.useState(false);
  const [isConnectionModalOpen, setIsConnectionModalOpen] = React.useState(false);
  const hasOpenedRef = React.useRef(false);
  const sourceInitializedRef = React.useRef(false);
  const hasSourceRequirement = namespace !== undefined;
  const manualSecretsForDropdown = React.useMemo(() => {
    const generatedSubscriptionSecrets = new Set(
      subscriptions.map((subscription) => subscription.secret_name),
    );
    return manualSecrets.filter((secret) => !generatedSubscriptionSecrets.has(secret.name));
  }, [manualSecrets, subscriptions]);

  const sourceOptions = React.useMemo<MaaSModelAccessSource[]>(
    () => [
      ...subscriptions.map((subscription) => ({
        kind: 'subscription' as const,
        name: subscription.name,
        label: subscription.display_name || subscription.name,
      })),
      ...manualSecretsForDropdown.map((secret) => ({
        kind: 'secret' as const,
        name: secret.name,
        label: secret.displayName || secret.name,
      })),
    ],
    [manualSecretsForDropdown, subscriptions],
  );

  React.useEffect(() => {
    if (!isOpen) {
      hasOpenedRef.current = false;
      sourceInitializedRef.current = false;
      setSource(undefined);
      onSourcePreviewChange?.(undefined);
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
  }, [getValues, isOpen, onSourcePreviewChange]);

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
      ? subscriptions.find((subscription) => subscription.secret_name === values.maas_secret_name)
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
        : values.maas_secret_name
          ? sourceOptions.find(
              (option) => option.kind === 'secret' && option.name === values.maas_secret_name,
            )
          : undefined;
    if (currentSource) {
      sourceInitializedRef.current = true;
      setSource(currentSource);
      onSourcePreviewChange?.(currentSource);
      return;
    }
    if (values.maas_subscription || values.maas_secret_name || sourceOptions.length === 0) {
      return;
    }
    const defaultSource = sourceOptions[0];
    sourceInitializedRef.current = true;
    setSource(defaultSource);
    onSourcePreviewChange?.(defaultSource);
  }, [
    getValues,
    hasSourceRequirement,
    isOpen,
    onSourcePreviewChange,
    sourceOptions,
    subscriptions,
    subscriptionsError,
    subscriptionsLoading,
  ]);

  const hasFieldErrors = EXPERIMENT_SETTINGS_FIELDS.some((field) => errors[field]);
  const hasIncompleteModelSelection =
    draft.generationModels.length === 0 || draft.embeddingModels.length === 0;
  const sourceIsRequiredAndMissing = hasSourceRequirement && !source;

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
    if (!source || sourceValue(source) !== sourceValue(option)) {
      setDraft({ generationModels: [], embeddingModels: [] });
    }
    setSource(option);
    onSourcePreviewChange?.(option);
    setIsSourceSelectOpen(false);
  };

  const handleSaveClick = () => {
    const { generationModels, embeddingModels } = draft;
    // The Save button's disabled state is derived from RHF errors, which updates asynchronously
    // relative to field values. Re-check the draft at click time before committing the tear sheet.
    if (
      generationModels.length === 0 ||
      embeddingModels.length === 0 ||
      sourceIsRequiredAndMissing
    ) {
      return;
    }
    if (source && hasSourceRequirement) {
      if (source.kind === 'subscription') {
        setValue('maas_subscription', source.name, {
          shouldDirty: true,
          shouldValidate: true,
        });
        setValue('maas_secret_name', '', { shouldDirty: true, shouldValidate: true });
      } else {
        setValue('maas_subscription', '', { shouldDirty: true, shouldValidate: true });
        setValue('maas_secret_name', source.name, { shouldDirty: true, shouldValidate: true });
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
      throw new Error('The new MaaS Secret was not found after refreshing the Secret list.');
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
        title="Select foundation and embedding models"
        description="Choose at least 1 foundation model and 1 embedding model. A single model cannot act as both a foundation and embedding model in the same run."
      />
      <TearsheetBody>
        {hasSourceRequirement ? (
          <>
            <FormGroup label="Model access" fieldId="autorag-model-access-source" isRequired>
              <Select
                isOpen={isSourceSelectOpen}
                selected={source ? sourceValue(source) : undefined}
                onOpenChange={setIsSourceSelectOpen}
                toggle={(toggleRef) => (
                  <MenuToggle
                    ref={toggleRef}
                    onClick={() => setIsSourceSelectOpen((open) => !open)}
                    isExpanded={isSourceSelectOpen}
                    isDisabled={subscriptionsLoading && manualSecretsForDropdown.length === 0}
                    data-testid="autorag-model-access-select"
                  >
                    {source?.label ?? 'Select model access'}
                  </MenuToggle>
                )}
                shouldFocusToggleOnSelect
              >
                <SelectList>
                  <SelectGroup label="Subscriptions">
                    {subscriptions.map((subscription) => (
                      <SelectOption
                        key={`subscription:${subscription.name}`}
                        value={`subscription:${subscription.name}`}
                        onClick={() =>
                          commitSource({
                            kind: 'subscription',
                            name: subscription.name,
                            label: subscription.display_name || subscription.name,
                          })
                        }
                        data-testid={`autorag-subscription-option-${subscription.name}`}
                      >
                        {subscription.display_name || subscription.name}
                      </SelectOption>
                    ))}
                  </SelectGroup>
                  <SelectGroup label="Other model access">
                    {manualSecretsForDropdown.map((secret) => (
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
                    ))}
                  </SelectGroup>
                </SelectList>
              </Select>
              <Content component="small">Choose one source for this run.</Content>
            </FormGroup>
            {subscriptionsError ? (
              <Alert
                variant="warning"
                isInline
                title="Subscriptions are unavailable"
                data-testid="autorag-subscriptions-error"
              >
                Add other model access to use a manually created MaaS Secret.
              </Alert>
            ) : null}
            <Button
              variant="link"
              onClick={() => setIsConnectionModalOpen(true)}
              data-testid="autorag-add-other-model-access"
            >
              Add other model access
            </Button>
          </>
        ) : null}
        <AutoragExperimentSettingsModelSelection
          models={models}
          modelsLoaded={modelsLoaded}
          modelsLoading={modelsLoading}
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
          isDisabled={hasFieldErrors || hasIncompleteModelSelection || sourceIsRequiredAndMissing}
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
