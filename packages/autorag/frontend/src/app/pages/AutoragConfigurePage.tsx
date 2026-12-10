import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  ActionList,
  ActionListGroup,
  ActionListItem,
  BreadcrumbItem,
  Button,
  Content,
  PageSection,
  Stack,
  StackItem,
  Truncate,
} from '@patternfly/react-core';
import classNames from 'classnames';
import { ApplicationsPage } from 'mod-arch-shared';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FieldPath, FormProvider, useForm, useWatch } from 'react-hook-form';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import {
  ContextBreadcrumb,
  useCatchUIError,
} from '@odh-dashboard/autox-core/ui/components/primitive';
import type { SecretSelection } from '@odh-dashboard/autox-core/ui/components/feature';
import AutoragConfigure from '~/app/components/configure/AutoragConfigure';
import AutoragConfigureProjectChangeGuard from '~/app/components/AutoragConfigureProjectChangeGuard';
import AutoragHeader from '~/app/components/common/AutoragHeader/AutoragHeader';
import AutoragCreate from '~/app/components/create/AutoragCreate';
import InvalidProject from '~/app/components/empty-states/InvalidProject';
import { useNamespaceSelectorWithPersistence } from '~/app/hooks/useNamespaceSelectorWithPersistence';
import { useCreatePipelineRunMutation } from '~/app/hooks/useCreatePipelineRunMutation';
import { useNotification } from '~/app/hooks/useNotification';
import { ConfigureSchema, createConfigureSchema } from '~/app/schemas/configure.schema';
import { autoragExperimentsPathname, autoragResultsPathname } from '~/app/utilities/routes';
import {
  AUTORAG_FAILURE_CATEGORY,
  buildRunReconfiguredChangedFields,
  fireAutoragExperimentCreated,
  fireAutoragFlowExited,
  fireAutoragRunReconfigured,
  fireAutoragRunTriggered,
  mapOptimizationMetric,
  mapOptimizationMetricEvaluator,
  TrackingOutcome,
  type AutoragExitDestination,
  type AutoragFunnelStep,
  type EvaluationSourceType,
  type KnowledgeSourceType,
  type VectorStoreProviderType,
} from '~/app/utilities/tracking';
import {
  RunTriggeredTrackingContext,
  type RunTriggeredTrackingContextProps,
} from '~/app/context/RunTriggeredTrackingContext';

const configureSchema = createConfigureSchema();
type ConfigureInitialValues = Partial<ConfigureSchema> & Record<string, unknown>;
const createFields = ['display_name', 'description'] as const satisfies Array<
  FieldPath<ConfigureSchema>
>;

/** Order-independent equality, used to diff model selections for "AutoRAG Run Reconfigured" without treating a same-set reordering as a change. */
const arraysEqualUnordered = (a: string[], b: string[]): boolean => {
  if (a.length !== b.length) {
    return false;
  }
  const sortedA = a.toSorted();
  const sortedB = b.toSorted();
  return sortedA.every((value, index) => value === sortedB[index]);
};

type AutoragConfigurePageProps = {
  initialValues?: ConfigureInitialValues;
  /** Pre-resolved S3 connection secret for reconfigure flows. */
  initialInputDataSecret?: SecretSelection;
  initialDatabaseSecret?: SecretSelection;
  preserveInitialDatabaseSecret?: boolean;
  /** Keeps reconfigure submission disabled while deferred connection lists are unresolved. */
  deferredSecretsReady?: boolean;
  /** Per-resource readiness for restored connection values during reconfigure. */
  deferredSecretReadiness?: DeferredSecretReadiness;
  /** Starts deferred reconfigure connection lookups when the configure step is entered. */
  onConfigureStepChange?: (isConfigureStep: boolean) => void;
  /** When reconfiguring, the run ID of the source run (used for cancel navigation). */
  sourceRunId?: string;
  /** When reconfiguring, the display name of the source run (used in the page title and breadcrumb). */
  sourceRunName?: string;
};

export type DeferredSecretReadiness = {
  storage: boolean;
  maas: boolean;
  database: boolean;
};

function AutoragConfigurePage({
  initialValues,
  initialInputDataSecret,
  initialDatabaseSecret,
  preserveInitialDatabaseSecret,
  deferredSecretsReady,
  deferredSecretReadiness,
  onConfigureStepChange,
  sourceRunId,
  sourceRunName,
}: AutoragConfigurePageProps): React.JSX.Element {
  const trackEvent = useTrackEvent();
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  const navigate = useNavigate();
  const notification = useNotification();
  const location = useLocation();
  const fromResultsPage =
    location.state != null &&
    typeof location.state === 'object' &&
    location.state.from === 'results';

  const { namespace } = useParams();
  const { namespaces, namespacesLoaded, namespacesLoadError } =
    useNamespaceSelectorWithPersistence();
  const catchUIError = useCatchUIError();

  const noNamespaces = namespacesLoaded && namespaces.length === 0;
  const invalidNamespace =
    namespacesLoaded && !!namespace && !namespaces.map((ns) => ns.name).includes(namespace);

  const getRedirectPath = (ns: string) => `${autoragExperimentsPathname}/${ns}`;
  const projectDisplayName = useMemo(
    () => namespaces.find((ns) => ns.name === namespace)?.displayName ?? namespace ?? '',
    [namespaces, namespace],
  );

  const pipelineRunsMutation = useCreatePipelineRunMutation(namespace ?? '');
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The actual baseline the form starts from — not just `initialValues`, which the reconfigure
  // loader may leave partially populated (e.g. a field it couldn't parse from the source run's
  // pipeline parameters). Diffing "AutoRAG Run Reconfigured"'s `changedFields` against raw
  // `initialValues` would treat every such omitted field as "changed" the instant the schema
  // default resolves to anything other than `undefined`, even with no user action at all.
  const initialFormValues = useMemo(
    () => ({ ...configureSchema.defaults, ...initialValues }),
    [initialValues],
  );

  const form = useForm({
    mode: 'onChange',
    resolver: zodResolver(configureSchema.full),
    defaultValues: initialFormValues,
  });

  // RHF does not validate defaultValues automatically in onChange mode. Reconfigure values are
  // loaded before this page mounts, so validate them once after the form and its dependent fields
  // are registered instead of requiring the user to reselect an unchanged connection. A new run
  // must remain pristine until the user interacts with or submits the form.
  useEffect(() => {
    if (sourceRunId && initialValues) {
      void form.trigger();
    }
  }, [form, initialFormValues, initialValues, sourceRunId]);

  const [displayName, description] = useWatch({
    control: form.control,
    name: createFields,
  });
  const [inputDataSecretName, maasSecretName, maasSubscription, databaseSecretName] = useWatch({
    control: form.control,
    name: ['input_data_secret_name', 'maas_secret_name', 'maas_subscription', 'db_secret_name'],
  });

  const [step, setStep] = useState<'create' | 'configure'>('create');
  const [maasModelsReady, setMaaSModelsReady] = useState(false);
  const [databaseSecret, setDatabaseSecret] = useState<SecretSelection | undefined>(
    initialDatabaseSecret,
  );
  const readiness = deferredSecretReadiness ?? {
    storage: deferredSecretsReady !== false,
    maas: deferredSecretsReady !== false,
    database: deferredSecretsReady !== false,
  };
  const storageSelectionChanged = inputDataSecretName !== initialFormValues.input_data_secret_name;
  const maasSelectionChanged =
    maasSecretName !== initialFormValues.maas_secret_name ||
    maasSubscription !== initialFormValues.maas_subscription;
  const databaseSelectionChanged = databaseSecretName !== initialFormValues.db_secret_name;
  const deferredSecretsBlocked =
    Boolean(sourceRunId) &&
    ((!readiness.storage && !storageSelectionChanged) ||
      (!readiness.maas && !maasSelectionChanged) ||
      (!readiness.database && !databaseSelectionChanged));
  useEffect(() => {
    if (!sourceRunId || !initialDatabaseSecret) {
      return;
    }
    setDatabaseSecret((current) => {
      if (
        !current ||
        (current.name === initialDatabaseSecret.name &&
          (current.uuid.startsWith('unavailable-') || initialDatabaseSecret.invalid))
      ) {
        return initialDatabaseSecret;
      }
      return current;
    });
  }, [initialDatabaseSecret, sourceRunId]);
  // Populated by the Knowledge/Evaluation/Vector-store selectors via RunTriggeredTrackingContext
  // when the user actually (re)selects a source/provider in this session — see the context's
  // doc comment for why this can't be safely derived from form data alone. Read at submit time
  // to build the "AutoRAG Run Triggered" event; not reset between submits since a failed
  // pipeline-run creation should still report the last known selection on retry.
  const knowledgeSourceTypeRef = useRef<KnowledgeSourceType>();
  const evaluationSourceTypeRef = useRef<EvaluationSourceType>();
  const vectorDatabaseRef = useRef<VectorStoreProviderType>();

  // Builds the shared config summary + `changedFields` diff for "AutoRAG Run Reconfigured",
  // from either `form.handleSubmit`'s `data` (submit) or `form.getValues()` (cancel) — both are
  // the same `ConfigureSchema` shape. `knowledgeSourceType`/`evaluationSourceType`/
  // `vectorDatabase` are flagged as changed the same way their value is populated at all: the
  // user actually (re)selected that source/provider this session (see the refs' doc comment
  // above for why this can't be a value comparison). `optimizationMetric` and `models` are
  // diffed directly against `initialFormValues`.
  const computeReconfigureTracking = useCallback(
    (
      values: Pick<
        ConfigureSchema,
        'optimization_metric' | 'generation_models' | 'embedding_models'
      >,
    ) => {
      const runConfigSummary = {
        knowledgeSourceType: knowledgeSourceTypeRef.current,
        evaluationSourceType: evaluationSourceTypeRef.current,
        optimizationMetric: mapOptimizationMetric(values.optimization_metric),
        optimizationMetricEvaluator: mapOptimizationMetricEvaluator(values.optimization_metric),
        vectorDatabase: vectorDatabaseRef.current,
        countOfFoundationModels: values.generation_models.length,
        countOfEmbeddingModels: values.embedding_models.length,
      };
      const changedFields = buildRunReconfiguredChangedFields({
        knowledgeSourceTypeChanged: knowledgeSourceTypeRef.current !== undefined,
        evaluationSourceTypeChanged: evaluationSourceTypeRef.current !== undefined,
        optimizationMetricChanged:
          values.optimization_metric !== initialFormValues.optimization_metric,
        vectorDatabaseChanged: vectorDatabaseRef.current !== undefined,
        modelsChanged:
          !arraysEqualUnordered(values.generation_models, initialFormValues.generation_models) ||
          !arraysEqualUnordered(values.embedding_models, initialFormValues.embedding_models),
      });
      return { runConfigSummary, changedFields };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- knowledgeSourceTypeRef/evaluationSourceTypeRef/vectorDatabaseRef only ever touch refs, so they're safe to omit.
    [initialFormValues],
  );

  // How far the user has actually gotten in the configure flow, for "AutoRAG Flow Exited".
  // Advances monotonically (never regresses) as knowledge/evaluation/models milestones complete
  // — see `AutoragFunnelStep`'s doc comment for why these can complete in any order here, unlike
  // automl's strictly-gated sections.
  const funnelStepRef = useRef<AutoragFunnelStep>('defineDetails');
  const completedMilestonesRef = useRef({ knowledge: false, evaluation: false, models: false });
  const FUNNEL_STEP_RANK: Record<AutoragFunnelStep, number> = {
    defineDetails: 0,
    knowledge: 1,
    evaluation: 2,
    models: 3,
    run: 4,
  };
  const advanceFunnelStep = (nextStep: AutoragFunnelStep) => {
    if (FUNNEL_STEP_RANK[nextStep] > FUNNEL_STEP_RANK[funnelStepRef.current]) {
      funnelStepRef.current = nextStep;
    }
  };
  const markMilestoneComplete = (
    milestone: 'knowledge' | 'evaluation' | 'models',
    funnelStep: AutoragFunnelStep,
  ) => {
    completedMilestonesRef.current[milestone] = true;
    advanceFunnelStep(funnelStep);
    const { knowledge, evaluation, models } = completedMilestonesRef.current;
    if (knowledge && evaluation && models) {
      advanceFunnelStep('run');
    }
  };

  // Cancel is only rendered on step 'create'. `sourceRunId` is set for every reconfigure flow
  // (both results-page and runs-list origins), but `navigate(-1)` only lands back on the source
  // run's results page (still part of this same package) when reconfigure was entered from
  // there — from the runs list, Cancel returns to the experiments list. There's no dedicated
  // "back to this package's own results page" bucket in the exitDestination taxonomy, so this
  // is reported as 'otherGenAi' (elsewhere in Gen AI Studio, not the AutoRAG list).
  const cancelExitDestination: AutoragExitDestination = fromResultsPage
    ? 'otherGenAi'
    : 'experimentsList';

  // Reconfigure's configure screen is fully populated on mount, so there's no equivalent to the
  // create flow's progressive knowledge → evaluation → models milestones to observe — the form
  // starts ready to submit, so report the deepest funnel step immediately. Page-2 values remain
  // in the form across Back → Next navigation.
  useEffect(() => {
    if (step === 'configure') {
      if (sourceRunId) {
        funnelStepRef.current = 'run';
      } else {
        funnelStepRef.current = 'defineDetails';
        completedMilestonesRef.current = { knowledge: false, evaluation: false, models: false };
      }
    }
  }, [step, sourceRunId]);

  // Catches a full page/tab close or refresh while the configure flow is in progress. Does not
  // catch in-app navigation away (e.g. the host dashboard's global nav) — see
  // `fireAutoragFlowExited`'s doc comment for why that isn't covered. Skipped while a run
  // submission is in flight or has already succeeded: the backend may have already accepted the
  // run by the time the page unloads, so reporting 'abandon' here would be inaccurate.
  useEffect(() => {
    const handleBeforeUnload = () => {
      if (form.formState.isSubmitting || form.formState.isSubmitSuccessful) {
        return;
      }
      fireAutoragFlowExited(trackEvent, 'abandon', funnelStepRef.current, 'none');
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [trackEvent, form.formState.isSubmitting, form.formState.isSubmitSuccessful]);

  const runTriggeredTrackingContextValue = useMemo<RunTriggeredTrackingContextProps>(
    () => ({
      onKnowledgeSourceConfigured: (sourceType) => {
        knowledgeSourceTypeRef.current = sourceType;
        markMilestoneComplete('knowledge', 'knowledge');
      },
      onEvaluationSourceConfigured: (sourceType) => {
        evaluationSourceTypeRef.current = sourceType;
        markMilestoneComplete('evaluation', 'evaluation');
      },
      onVectorStoreConfigured: (providerType) => {
        vectorDatabaseRef.current = providerType;
      },
      onModelsConfigured: () => {
        markMilestoneComplete('models', 'models');
      },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markMilestoneComplete/advanceFunnelStep only ever touch refs, so they're safe to omit; including them would recreate this context value (and downstream consumers) on every render.
    [],
  );

  const onCancel = useCallback(() => {
    if (step === 'create') {
      fireAutoragExperimentCreated(trackEvent, {
        outcome: TrackingOutcome.cancel,
        hasDescription: !!description,
        success: true,
      });
      // Cancel is only rendered on step 'create', so this is the only place a reconfigure
      // attempt can be abandoned before ever submitting — no backend call has been made yet,
      // hence no `success` on this outcome (see fireAutoragRunReconfigured's doc comment).
      if (sourceRunId) {
        // `getValues()`'s inferred type is loosened by `zodResolver`'s post-transform output
        // type (a TS inference limitation, not a runtime gap — every field is always populated
        // by `configureSchema.defaults`); the same widening is why `handleSubmit`'s callback
        // below is explicitly annotated `(data: ConfigureSchema) => ...` rather than left
        // inferred.
        // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
        const currentValues = form.getValues() as ConfigureSchema;
        const { runConfigSummary, changedFields } = computeReconfigureTracking(currentValues);
        fireAutoragRunReconfigured(trackEvent, {
          ...runConfigSummary,
          changedFields,
          outcome: TrackingOutcome.cancel,
        });
      }
    }
    fireAutoragFlowExited(trackEvent, 'navigate', funnelStepRef.current, cancelExitDestination);
    navigate(-1);
  }, [
    trackEvent,
    navigate,
    step,
    description,
    cancelExitDestination,
    sourceRunId,
    form,
    computeReconfigureTracking,
  ]);

  const handleHomeNavigate = useCallback(() => {
    fireAutoragFlowExited(trackEvent, 'navigate', funnelStepRef.current, 'experimentsList');
  }, [trackEvent]);

  const handleBackToCreate = useCallback(() => {
    setMaaSModelsReady(false);
    onConfigureStepChange?.(false);
    setStep('create');
  }, [onConfigureStepChange]);

  const createActions = (
    <>
      <ActionListItem>
        <Button
          data-testid="autorag-next-button"
          type="submit"
          variant="primary"
          isDisabled={
            !configureSchema.base.shape.display_name.safeParse(displayName).success ||
            !configureSchema.base.shape.description.safeParse(description).success
          }
        >
          Next
        </Button>
      </ActionListItem>
      <ActionListItem>
        <Button variant="link" onClick={onCancel}>
          Cancel
        </Button>
      </ActionListItem>
    </>
  );

  const configureActions = (
    <>
      <ActionListItem>
        <Button
          data-testid="autorag-create-run-button"
          type="submit"
          variant="primary"
          isDisabled={
            !form.formState.isValid ||
            form.formState.isSubmitting ||
            !maasModelsReady ||
            Boolean(databaseSecret?.invalid) ||
            deferredSecretsBlocked
          }
          isLoading={form.formState.isSubmitting}
          spinnerAriaValueText="Submitting"
        >
          {sourceRunId ? 'Create new run' : 'Create run'}
        </Button>
      </ActionListItem>
      <ActionListItem>
        <Button
          variant="link"
          isDisabled={form.formState.isSubmitting}
          onClick={handleBackToCreate}
        >
          Back
        </Button>
      </ActionListItem>
    </>
  );

  return (
    <ApplicationsPage
      title={<AutoragHeader />}
      subtext={
        <h2 className="pf-v6-u-mt-sm">
          {step === 'create' ? (
            sourceRunId && sourceRunName ? (
              <>
                Reconfigure &quot;
                <Truncate content={sourceRunName} />
                &quot;
              </>
            ) : (
              'Create AutoRAG optimization run'
            )
          ) : (
            <span data-testid="configure-step-subtitle">
              Run &ldquo;
              <Truncate content={displayName || ''} />
              &rdquo; AutoRAG experiment
            </span>
          )}
        </h2>
      }
      description={
        step === 'create' ? (
          <Content>
            Automatically test and tune retrieval, indexing, and model settings to improve
            Retrieval-Augmented Generation (RAG) response quality.
            {sourceRunId && (
              <>
                <br />
                Settings from the previous run have been automatically populated. You can modify any
                configurations as needed.
              </>
            )}
          </Content>
        ) : (
          <Content>Configure details for this experiment run.</Content>
        )
      }
      breadcrumb={
        (step === 'configure' || sourceRunId) &&
        namespace && (
          <ContextBreadcrumb
            pageName="AutoRAG"
            projectDisplayName={projectDisplayName}
            homePath={getRedirectPath(namespace)}
            projectHomePath={`/projects/${namespace}`}
            onHomeNavigate={handleHomeNavigate}
            homeTestId="experiment-breadcrumb-home"
            projectLinkTestId="project-navigator-link-in-breadcrumb"
          >
            {fromResultsPage && sourceRunId && sourceRunName && (
              <BreadcrumbItem data-testid="configure-breadcrumb-source-run">
                <Link
                  to={`${autoragResultsPathname}/${namespace}/${sourceRunId}`}
                  onClick={() =>
                    fireAutoragFlowExited(
                      trackEvent,
                      'navigate',
                      funnelStepRef.current,
                      'otherGenAi',
                    )
                  }
                >
                  <Truncate content={sourceRunName} />
                </Link>
              </BreadcrumbItem>
            )}
            <BreadcrumbItem isActive data-testid="configure-breadcrumb-name">
              {sourceRunId ? 'Reconfigure' : 'Run configurations'}
            </BreadcrumbItem>
          </ContextBreadcrumb>
        )
      }
      empty={noNamespaces || invalidNamespace}
      emptyStatePage={<InvalidProject namespace={namespace} getRedirectPath={getRedirectPath} />}
      loadError={namespacesLoadError}
      loaded={namespacesLoaded}
    >
      <FormProvider {...form}>
        {unifiedProjectSelectorEnabled && form.formState.isDirty && (
          <AutoragConfigureProjectChangeGuard />
        )}
        <RunTriggeredTrackingContext.Provider value={runTriggeredTrackingContextValue}>
          <Stack
            component="form"
            className={classNames('pf-v6-u-h-0', 'pf-v6-u-flex-fill')}
            hasGutter
            noValidate
            onSubmit={(event) => {
              event.preventDefault();

              if (step === 'create') {
                fireAutoragExperimentCreated(trackEvent, {
                  outcome: TrackingOutcome.submit,
                  hasDescription: !!description,
                  success: true,
                });
                onConfigureStepChange?.(true);
                setStep('configure');
                return;
              }

              if (!maasModelsReady) {
                return;
              }

              form.handleSubmit(
                async (data: ConfigureSchema) => {
                  // Computed up front so it's available in both the success and failure branches
                  // below — only the values that must come from `data` (not from the tracking
                  // refs) live here, so a failed submission still reports accurate model/metric
                  // counts even though the pipeline run itself never happened.
                  const runTrackingProperties = {
                    knowledgeSourceType: knowledgeSourceTypeRef.current,
                    evaluationSourceType: evaluationSourceTypeRef.current,
                    optimizationMetric: mapOptimizationMetric(data.optimization_metric),
                    optimizationMetricEvaluator: mapOptimizationMetricEvaluator(
                      data.optimization_metric,
                    ),
                    vectorDatabase: vectorDatabaseRef.current,
                    countOfModels: data.generation_models.length + data.embedding_models.length,
                    countOfKnowledgeDocuments: data.input_data_keys.length,
                    countOfEvaluationDocuments: data.test_data_key ? 1 : 0,
                    countOfFoundationModels: data.generation_models.length,
                    countOfEmbeddingModels: data.embedding_models.length,
                    hasS3Connection:
                      knowledgeSourceTypeRef.current === 's3' ||
                      evaluationSourceTypeRef.current === 's3',
                  };
                  // Also computed up front, before the mutation, so a failed reconfigure
                  // submission still reports what the user actually changed relative to the
                  // source run, rather than an empty diff.
                  const reconfigureTracking = sourceRunId
                    ? computeReconfigureTracking(data)
                    : undefined;
                  try {
                    const pipelineRun = await pipelineRunsMutation.mutateAsync(data);
                    fireAutoragRunTriggered(trackEvent, {
                      ...runTrackingProperties,
                      outcome: TrackingOutcome.submit,
                      success: true,
                    });
                    if (reconfigureTracking) {
                      fireAutoragRunReconfigured(trackEvent, {
                        ...reconfigureTracking.runConfigSummary,
                        changedFields: reconfigureTracking.changedFields,
                        outcome: TrackingOutcome.submit,
                        success: true,
                      });
                    }
                    // A project switch unmounts this form; a late response must not restore it.
                    if (mounted.current) {
                      navigate(`${autoragResultsPathname}/${namespace}/${pipelineRun.run_id}`, {
                        state: { entrySource: 'direct' },
                      });
                    }
                  } catch (error) {
                    fireAutoragRunTriggered(trackEvent, {
                      ...runTrackingProperties,
                      outcome: TrackingOutcome.submit,
                      success: false,
                      error: AUTORAG_FAILURE_CATEGORY,
                    });
                    if (reconfigureTracking) {
                      fireAutoragRunReconfigured(trackEvent, {
                        ...reconfigureTracking.runConfigSummary,
                        changedFields: reconfigureTracking.changedFields,
                        outcome: TrackingOutcome.submit,
                        success: false,
                        error: AUTORAG_FAILURE_CATEGORY,
                      });
                    }
                    if (!mounted.current) {
                      return;
                    }
                    catchUIError(error, () =>
                      notification.error(
                        'Failed to create pipeline run',
                        error instanceof Error ? error.message : '',
                      ),
                    );
                  }
                },
                // this `onInvalid` case should be impossible to hit
                // since we disable the button when the form is invalid
                () => notification.error('Form is invalid'),
              )();
            }}
          >
            <StackItem className="pf-v6-u-h-0" isFilled>
              <PageSection
                className={classNames(
                  'pf-v6-c-form',
                  'pf-v6-u-py-0',
                  step === 'configure' && 'pf-v6-u-h-100',
                )}
                hasBodyWrapper={false}
              >
                {step === 'create' ? (
                  <AutoragCreate />
                ) : (
                  <AutoragConfigure
                    initialValues={initialValues}
                    initialInputDataSecret={initialInputDataSecret}
                    initialDatabaseSecret={initialDatabaseSecret}
                    preserveInitialDatabaseSecret={preserveInitialDatabaseSecret}
                    isReconfigure={!!sourceRunId}
                    selectedDatabaseSecret={databaseSecret}
                    onDatabaseSecretChange={setDatabaseSecret}
                    onMaaSModelsReady={setMaaSModelsReady}
                  />
                )}
              </PageSection>
            </StackItem>
            <StackItem>
              <PageSection hasBodyWrapper={false} hasShadowTop>
                <ActionList>
                  <ActionListGroup>
                    {step === 'create' ? createActions : configureActions}
                  </ActionListGroup>
                </ActionList>
              </PageSection>
            </StackItem>
          </Stack>
        </RunTriggeredTrackingContext.Provider>
      </FormProvider>
    </ApplicationsPage>
  );
}

export default AutoragConfigurePage;
