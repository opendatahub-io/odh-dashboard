/* eslint-disable camelcase */
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import React from 'react';
import {
  Alert,
  Button,
  FormGroup,
  FormHelperText,
  HelperText,
  HelperTextItem,
  Label,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalVariant,
  Switch,
} from '@patternfly/react-core';
import { ArrowLeftIcon } from '@patternfly/react-icons';
import { errorCategory } from '@odh-dashboard/internal/concepts/analyticsTracking/errorTrackingUtils';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { PLAYGROUND_TRACING_EVENTS } from '~/app/tracking/playgroundTracingTrackingConstants';
import { GenAiContext } from '~/app/context/GenAiContext';
import { useMaaSTenant } from '~/app/context/MaaSTenantContext';
import {
  AIModel,
  ExternalVectorStoreSummary,
  isApiError,
  LlamaModel,
  LlamaStackDistributionModel,
  VectorStore,
} from '~/app/types';
import {
  computeEmbeddingModelStatus,
  isASROnlyModel,
  splitLlamaModelId,
} from '~/app/utilities/utils';
import { useGenAiAPI } from '~/app/hooks/useGenAiAPI';
import useGuardrailsEnabled from '~/app/Chatbot/hooks/useGuardrailsEnabled';
import useTracingEnabled from '~/app/Chatbot/hooks/useTracingEnabled';
import useAiAssetVectorStoresEnabled from '~/app/hooks/useAiAssetVectorStoresEnabled';
import ChatbotConfigurationTable from './ChatbotConfigurationTable';
import ChatbotConfigurationCollectionsTable from './ChatbotConfigurationCollectionsTable';
import ChatbotConfigurationState from './ChatbotConfigurationState';

type ModalStepConfig = {
  id: string;
  /** Whether this step is included in the wizard. Steps with enabled=false are skipped. */
  enabled: boolean;
  component: React.ReactNode;
  /** Label for the primary button when this is NOT the last active step */
  nextCTA: string;
  /** Label suffix for the back button on this step (← Back to {backCTA} is auto-composed) */
  backCTA: string;
};

type ChatbotConfigurationModalProps = {
  onClose: () => void;
  lsdStatus: LlamaStackDistributionModel | null;
  /** All available AI assets models in the namespace (includes MaaS models when enabled) */
  aiModels: AIModel[];
  /** Models that are already available in the playground,
   * passing this means that the modal will be in update mode */
  existingModels?: LlamaModel[];
  /** Whether show the button in the modal to redirect to the playground after configuration */
  redirectToPlayground?: boolean;
  /** All available external vector store collections */
  allCollections: ExternalVectorStoreSummary[];
  /** Whether the collections fetch has completed */
  collectionsLoaded: boolean;
  /** Collections already registered in the playground — used to pre-select rows */
  existingCollections?: VectorStore[];
  /** Collections to pre-select in addition to existingCollections */
  extraSelectedCollections?: ExternalVectorStoreSummary[];
  /** Step id to open the modal on. Defaults to the first active step. */
  initialStepId?: string;
  /**
   * Called after an update to an existing playground has been submitted and the
   * service restart begins. Lets the host page reflect the restart in progress.
   */
  onUpdateInitiated?: () => void;
};

const SETUP_PLAYGROUND_EVENT_NAME = 'Playground Setup';
const UPDATE_PLAYGROUND_EVENT_NAME = 'Playground Config Update';

const ChatbotConfigurationModal: React.FC<ChatbotConfigurationModalProps> = ({
  onClose,
  lsdStatus,
  aiModels,
  existingModels = [],
  redirectToPlayground,
  allCollections,
  collectionsLoaded,
  existingCollections = [],
  extraSelectedCollections,
  initialStepId,
  onUpdateInitiated,
}) => {
  const trackEvent = useTrackEvent();
  const { namespace } = React.useContext(GenAiContext);
  const { api, apiAvailable } = useGenAiAPI();
  const { requestOptions: tenantOptions } = useMaaSTenant();
  const guardrailsEnabled = useGuardrailsEnabled();
  const tracingEnabled = useTracingEnabled();
  const vectorStoresEnabled = useAiAssetVectorStoresEnabled();

  // Exclude ASR-only models (not usable in the playground)
  const allModels = React.useMemo(
    () => aiModels.filter((model) => !isASROnlyModel(model)),
    [aiModels],
  );

  const [embeddingDimensionMap, setEmbeddingDimensionMap] = React.useState<
    Map<string, number | undefined>
  >(new Map());

  const availableCollections = React.useMemo(
    () =>
      allCollections.filter(
        (c) =>
          computeEmbeddingModelStatus(c.embedding_model, allModels, existingModels) !==
          'not_available',
      ),
    [allCollections, allModels, existingModels],
  );

  const existingCollectionIds = React.useMemo(
    () => new Set(existingCollections.map((vs) => vs.id)),
    [existingCollections],
  );

  // Registered vector stores that are selectable in this modal. The LSD vector
  // store list can contain stores managed outside this modal (e.g., the
  // auto-provisioned document-upload store), which are never part of the
  // selection and must not count as pending changes.
  const registeredSelectableCollectionIds = React.useMemo(
    () =>
      new Set(
        availableCollections
          .filter((c) => existingCollectionIds.has(c.vector_store_id))
          .map((c) => c.vector_store_id),
      ),
    [availableCollections, existingCollectionIds],
  );

  const preSelectedCollections = React.useMemo(() => {
    const fromExisting = availableCollections.filter((c) =>
      registeredSelectableCollectionIds.has(c.vector_store_id),
    );

    if (!extraSelectedCollections || extraSelectedCollections.length === 0) {
      return fromExisting;
    }

    const extraIds = new Set(extraSelectedCollections.map((c) => c.vector_store_id));
    const filteredExtras = extraSelectedCollections.filter((c) =>
      availableCollections.some((ac) => ac.vector_store_id === c.vector_store_id),
    );
    return [...filteredExtras, ...fromExisting.filter((c) => !extraIds.has(c.vector_store_id))];
  }, [availableCollections, registeredSelectableCollectionIds, extraSelectedCollections]);

  const [selectedModels, setSelectedModels] = React.useState<AIModel[]>(() => {
    // All non-embedding models are auto-selected (they're locked and auto-available
    // via passthrough). Embedding models are added when a vector store requires them.
    const result = allModels.filter((m) => m.model_type !== 'embedding');
    const existingNames = new Set(result.map((m) => m.model_name));
    preSelectedCollections.forEach((c) => {
      const { id: normEmbedId } = splitLlamaModelId(c.embedding_model);
      const found = allModels.find((m) => {
        const { id: normModelId } = splitLlamaModelId(m.model_id);
        return m.model_id === c.embedding_model || normModelId === normEmbedId;
      });
      if (found && !existingNames.has(found.model_name)) {
        result.push(found);
        existingNames.add(found.model_name);
      }
    });
    return result;
  });

  const [modelTypeMap, setModelTypeMap] = React.useState<Map<string, string>>(() => {
    // Pre-mark embedding models required by pre-selected collections as "Embedding"
    const map = new Map<string, string>();
    preSelectedCollections.forEach((c) => {
      const { id: normEmbedId } = splitLlamaModelId(c.embedding_model);
      const found = allModels.find((m) => {
        const { id: normModelId } = splitLlamaModelId(m.model_id);
        return m.model_id === c.embedding_model || normModelId === normEmbedId;
      });
      if (found) {
        map.set(found.model_name, 'Embedding');
      }
    });
    return map;
  });

  const [selectedCollections, setSelectedCollections] =
    React.useState<ExternalVectorStoreSummary[]>(preSelectedCollections);

  // An existing playground is being reconfigured rather than created — the LSD
  // must be deleted (preserving vector stores) and reinstalled on submit
  const isExistingPlayground = !!lsdStatus;

  const lockedModelNames = React.useMemo(() => {
    // All models are locked — inference models are auto-available via passthrough
    // and embedding models are managed implicitly by vector store selection.
    // The user's only actionable choice is which vector stores to enable.
    const names = new Set<string>();
    allModels.forEach((m) => {
      names.add(m.model_name);
    });
    return names;
  }, [allModels]);

  const handleSetSelectedCollections = React.useCallback<
    React.Dispatch<React.SetStateAction<ExternalVectorStoreSummary[]>>
  >(
    (updater) => {
      setSelectedCollections((prev) => {
        const next = typeof updater === 'function' ? updater(prev) : updater;

        const findEmbeddingModel = (embedModelId: string) => {
          const { id: normEmbedId } = splitLlamaModelId(embedModelId);
          return allModels.find((m) => {
            const { id: normModelId } = splitLlamaModelId(m.model_id);
            return m.model_id === embedModelId || normModelId === normEmbedId;
          });
        };

        // Only act on newly selected collections — never remove models when deselecting.
        // Use composite key (model_source_type + model_id) so a MaaS and a namespace model
        // sharing the same model_name are not collapsed into one entry.
        const modelKey = (m: AIModel) => `${m.model_source_type}-${m.model_id}`;
        const nextRequired = new Map<string, AIModel>();
        next.forEach((c) => {
          const m = findEmbeddingModel(c.embedding_model);
          if (m) {
            nextRequired.set(modelKey(m), m);
          }
        });

        setSelectedModels((prevModels) => {
          const byKey = new Map(prevModels.map((m) => [modelKey(m), m]));
          nextRequired.forEach((model, key) => byKey.set(key, model));
          return Array.from(byKey.values());
        });

        setModelTypeMap((prevMap) => {
          const newMap = new Map(prevMap);
          // modelTypeMap is keyed by model_name everywhere else — keep that convention here.
          nextRequired.forEach((model) => newMap.set(model.model_name, 'Embedding'));
          return newMap;
        });

        return next;
      });
    },
    [allModels],
  );

  const initialIndex = React.useMemo(() => {
    if (!initialStepId) {
      return 0;
    }
    // Mirror the same enabled logic used in the steps array so the index is
    // clamped to the actual active steps rather than a hardcoded order.
    const collectionsEnabled =
      vectorStoresEnabled && collectionsLoaded && availableCollections.length > 0;
    const activeStepIds = collectionsEnabled ? ['models', 'collections'] : ['models'];
    const idx = activeStepIds.indexOf(initialStepId);
    return Math.max(0, Math.min(idx >= 0 ? idx : 0, activeStepIds.length - 1));
  }, [initialStepId, vectorStoresEnabled, collectionsLoaded, availableCollections]);

  const [currentStepIndex, setCurrentStepIndex] = React.useState(initialIndex);
  const [submitting, setSubmitting] = React.useState(false);
  const [configuringPlayground, setConfiguringPlayground] = React.useState(false);
  const [error, setError] = React.useState<Error>();
  const [alertTitle, setAlertTitle] = React.useState<string>();
  const [enableTracing, setEnableTracing] = React.useState(
    () => lsdStatus?.tracingEnabled ?? false,
  );

  const handleModelTypeChange = React.useCallback((modelName: string, value: string) => {
    setModelTypeMap((prev) => new Map(prev).set(modelName, value));
  }, []);

  const handleEmbeddingDimensionChange = React.useCallback(
    (modelName: string, value: number | undefined) => {
      setEmbeddingDimensionMap((prev) => {
        const newMap = new Map(prev);
        if (value === undefined) {
          newMap.delete(modelName);
        } else {
          newMap.set(modelName, value);
        }
        return newMap;
      });
    },
    [],
  );

  const steps: ModalStepConfig[] = React.useMemo(
    () => [
      {
        id: 'models',
        enabled: true,
        component: (
          <ChatbotConfigurationTable
            allModels={allModels}
            selectedModels={selectedModels}
            setSelectedModels={setSelectedModels}
            modelTypeMap={modelTypeMap}
            onModelTypeChange={handleModelTypeChange}
            embeddingDimensionMap={embeddingDimensionMap}
            onEmbeddingDimensionChange={handleEmbeddingDimensionChange}
            lockedModelNames={lockedModelNames}
          />
        ),
        nextCTA: 'Next: select collections',
        backCTA: '',
      },
      {
        id: 'collections',
        enabled: vectorStoresEnabled && collectionsLoaded && availableCollections.length > 0,
        component: (
          <ChatbotConfigurationCollectionsTable
            allCollections={availableCollections}
            selectedCollections={selectedCollections}
            setSelectedCollections={handleSetSelectedCollections}
          />
        ),
        nextCTA: '',
        backCTA: 'Inference models',
      },
    ],
    [
      allModels,
      selectedModels,
      modelTypeMap,
      handleModelTypeChange,
      embeddingDimensionMap,
      handleEmbeddingDimensionChange,
      vectorStoresEnabled,
      collectionsLoaded,
      availableCollections,
      selectedCollections,
      lockedModelNames,
      handleSetSelectedCollections,
    ],
  );

  const activeSteps = React.useMemo(() => steps.filter((s) => s.enabled), [steps]);
  const currentStep = activeSteps[currentStepIndex] ?? activeSteps[0];
  const isFirstStep = currentStepIndex === 0;
  const isLastStep = currentStepIndex === activeSteps.length - 1;
  // True while we don't yet know if the collections step will be present
  const isStepsLoading = vectorStoresEnabled && !collectionsLoaded;
  const existingTracingEnabled = lsdStatus?.tracingEnabled ?? false;

  // True when updating a playground and the pending changes (tracing enablement
  // or vector store selection) require the playground service to restart.
  // The selection is compared against the registered stores that are selectable
  // in this modal — stores managed outside the modal (e.g., the auto-provisioned
  // document-upload store) are excluded so they don't count as pending changes.
  const isRestartRequired = React.useMemo(() => {
    if (!isExistingPlayground) {
      return false;
    }
    const selectedCollectionIds = new Set(selectedCollections.map((c) => c.vector_store_id));
    return (
      (tracingEnabled && enableTracing !== existingTracingEnabled) ||
      registeredSelectableCollectionIds.size !== selectedCollectionIds.size ||
      [...registeredSelectableCollectionIds].some((id) => !selectedCollectionIds.has(id))
    );
  }, [
    isExistingPlayground,
    registeredSelectableCollectionIds,
    selectedCollections,
    tracingEnabled,
    enableTracing,
    existingTracingEnabled,
  ]);

  // The submit button is only enabled when there are actual changes to apply:
  // a tracing enablement change or a vector store selection change when updating
  // a playground (models are locked and auto-selected, so they are not
  // user-changeable). All models are resolved per-request, so only vector store
  // and tracing changes require an OGX restart (embedding models are implicitly
  // managed by vector store selection).
  const hasChangesRequiringOgxRestart = !isExistingPlayground || isRestartRequired;

  // The restart notice is shown alongside the submit button on the final step
  const showRestartAlert = isRestartRequired && !isStepsLoading && isLastStep;

  const goNext = () => setCurrentStepIndex((i) => Math.min(i + 1, activeSteps.length - 1));
  const goBack = () => setCurrentStepIndex((i) => Math.max(i - 1, 0));

  const fireErrorEvents = (e: Error) => {
    trackEvent(isExistingPlayground ? UPDATE_PLAYGROUND_EVENT_NAME : SETUP_PLAYGROUND_EVENT_NAME, {
      outcome: TrackingOutcome.submit,
      success: false,
      error: errorCategory(e),
      namespace: namespace?.name,
    });
  };

  const isNemoGuardrailsConflict = (e: unknown): boolean =>
    isApiError(e) && e.error.code === 'conflict';

  const onSubmit = () => {
    if (submitting) {
      return;
    }

    if (selectedModels.length === 0) {
      setAlertTitle('Select at least one model');
      const e = new Error(
        'To set up a playground, you must add at least one model. Select a model above to proceed.',
      );
      setError(e);
      fireErrorEvents(e);
      return;
    }
    if (!apiAvailable) {
      setError(new Error('API is not available'));
      return;
    }

    setSubmitting(true);

    const install = () => {
      setConfiguringPlayground(true);
      const installLSDPromise = api.installLSD(
        {
          models: selectedModels.map((model) => {
            const isMaaS = model.model_source_type === 'maas';
            const resolvedType =
              modelTypeMap.get(model.model_name) ??
              (model.model_type === 'embedding'
                ? 'Embedding'
                : model.model_type === 'transcription'
                  ? 'Transcription'
                  : 'Inference');
            const apiModelType =
              resolvedType === 'Embedding'
                ? 'embedding'
                : resolvedType === 'Transcription'
                  ? 'transcription'
                  : 'llm';
            const embeddingDimension = embeddingDimensionMap.get(model.model_name);
            return {
              model_name: isMaaS ? model.model_id : model.model_name,
              model_source_type: model.model_source_type,
              model_type: apiModelType,
              ...(apiModelType === 'embedding' &&
                embeddingDimension !== undefined && { embedding_dimension: embeddingDimension }),
            };
          }),
          enable_guardrails: guardrailsEnabled,
          ...(tracingEnabled && { enable_tracing: enableTracing }),
          ...(selectedCollections.length > 0 && {
            vector_stores: selectedCollections.map((c) => ({ vector_store_id: c.vector_store_id })),
          }),
        },
        tenantOptions,
      );

      // If guardrails are enabled, init NemoGuardrails. A conflict (already initialised) is swallowed —
      // the status poller in ChatbotConfigurationState handles waiting for ready.
      // Any other error (network fault, server error) is rethrown to surface in the wizard.
      const nemoPromise: Promise<void> = guardrailsEnabled
        ? api
            .initNemoGuardrails({})
            .then(() => undefined)
            .catch((e: unknown) => {
              if (isNemoGuardrailsConflict(e)) {
                return undefined;
              }
              throw e;
            })
        : Promise.resolve();

      Promise.all([installLSDPromise, nemoPromise])
        .then(() => {
          trackEvent(
            isExistingPlayground ? UPDATE_PLAYGROUND_EVENT_NAME : SETUP_PLAYGROUND_EVENT_NAME,
            {
              outcome: TrackingOutcome.submit,
              success: true,
              namespace: namespace?.name,
              countModelsSelected: selectedModels.length,
              countCollectionsSelected: selectedCollections.length,
              countEmbeddingModels: selectedModels.filter((model) => {
                const resolvedType =
                  modelTypeMap.get(model.model_name) ??
                  (model.model_type === 'embedding'
                    ? 'Embedding'
                    : model.model_type === 'transcription'
                      ? 'Transcription'
                      : 'Inference');
                return resolvedType === 'Embedding';
              }).length,
              ...(isExistingPlayground && { countPreviousModelsSelected: existingModels.length }),
            },
          );
          if (isExistingPlayground) {
            onUpdateInitiated?.();
          }
        })
        .catch((e) => {
          setError(e);
          fireErrorEvents(e);
          setSubmitting(false);
          setConfiguringPlayground(false);
        });
    };

    // If LSD status is provided, delete the existing LSD and install the new models.
    // Preserve the vector store so uploaded document embeddings survive the model switch.
    if (isExistingPlayground) {
      api
        .deleteLSD({
          name: lsdStatus.name,
          preserve_vector_store: true,
        })
        .then(install)
        .catch((e) => {
          setError(e);
          fireErrorEvents(e);
          setSubmitting(false);
          setConfiguringPlayground(false);
        });
    } else {
      install();
    }
  };

  const onBeforeClose = () => {
    setSubmitting(false);
    setConfiguringPlayground(false);
    setCurrentStepIndex(0);
    setError(undefined);
    setAlertTitle(undefined);
    setModelTypeMap(new Map());
    setEmbeddingDimensionMap(new Map());
    trackEvent(isExistingPlayground ? UPDATE_PLAYGROUND_EVENT_NAME : SETUP_PLAYGROUND_EVENT_NAME, {
      outcome: TrackingOutcome.cancel,
      namespace: namespace?.name,
    });
    onClose();
  };

  const onSuccessClose = () => {
    setConfiguringPlayground(false);
    setError(undefined);
    setAlertTitle(undefined);
    // No cancel tracking event here – success was already tracked
    onClose();
  };

  return (
    <Modal
      isOpen
      onClose={onBeforeClose}
      variant={ModalVariant.large}
      data-testid="configure-playground-modal"
    >
      {!configuringPlayground && (
        <ModalHeader
          title="Configure playground"
          description={
            <>
              Select the endpoints of deployed models to try in the {namespace?.name} project
              playground.
              {error && (
                <Alert
                  variant="danger"
                  title={alertTitle || 'Error configuring playground'}
                  isInline
                  className="pf-v6-u-mt-md"
                >
                  {error.message}
                </Alert>
              )}
            </>
          }
        />
      )}
      <ModalBody>
        {configuringPlayground ? (
          <ChatbotConfigurationState
            isExistingPlayground={isExistingPlayground}
            redirectToPlayground={redirectToPlayground}
            onClose={onSuccessClose}
          />
        ) : (
          currentStep.component
        )}
      </ModalBody>
      {!configuringPlayground && (
        <ModalFooter
          className={
            (tracingEnabled && isFirstStep) || showRestartAlert ? 'pf-v6-u-flex-wrap' : undefined
          }
        >
          {tracingEnabled && isFirstStep && (
            <FormGroup fieldId="enable-tracing" className="pf-v6-u-w-100 pf-v6-u-mb-md">
              <Switch
                id="enable-tracing-switch"
                label={
                  <>
                    Enable tracing <Label isCompact>Tech Preview</Label>
                  </>
                }
                isChecked={enableTracing}
                onChange={(_event, checked) => {
                  setEnableTracing(checked);
                  trackEvent(PLAYGROUND_TRACING_EVENTS.CONFIGURE_TRACING_TOGGLED, {
                    isEnabled: checked,
                    source: 'configure_playground_modal',
                  });
                }}
                aria-label="Toggle tracing for this playground"
                data-testid="enable-tracing-switch"
              />
              <FormHelperText>
                <HelperText>
                  <HelperTextItem>
                    When enabled, execution traces are collected for debugging and observability.
                  </HelperTextItem>
                </HelperText>
              </FormHelperText>
            </FormGroup>
          )}
          {showRestartAlert && (
            <Alert
              variant="info"
              isInline
              title="Playground restart required"
              data-testid="playground-restart-required-alert"
              className="pf-v6-u-w-100 pf-v6-u-mb-md"
            >
              To make this change the playground service will need to restart.
            </Alert>
          )}
          {!isStepsLoading && isLastStep ? (
            <Button
              variant="primary"
              onClick={onSubmit}
              isDisabled={submitting || !hasChangesRequiringOgxRestart}
              data-testid="modal-submit-button"
            >
              {!isExistingPlayground
                ? 'Create'
                : isRestartRequired
                  ? 'Update and restart playground'
                  : 'Configure'}
            </Button>
          ) : (
            <Button variant="primary" onClick={goNext} isDisabled={isStepsLoading || submitting}>
              {currentStep.nextCTA}
            </Button>
          )}
          {!isFirstStep && (
            <Button variant="secondary" onClick={goBack} isDisabled={submitting}>
              <ArrowLeftIcon /> Back to {currentStep.backCTA}
            </Button>
          )}
          <Button variant="link" onClick={onBeforeClose} isDisabled={submitting}>
            Cancel
          </Button>
        </ModalFooter>
      )}
    </Modal>
  );
};

export default ChatbotConfigurationModal;
