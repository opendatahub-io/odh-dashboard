import {
  ActionList,
  ActionListItem,
  Alert,
  Button,
  Stack,
  StackItem,
} from '@patternfly/react-core';
import * as React from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { genRandomChars } from '@odh-dashboard/foundation';
import { ValidationContext } from '@odh-dashboard/ui-core/utilities/useValidation';
import {
  NotificationResponseStatus,
  NotificationWatcherContext,
  type NotificationWatcherResponse,
} from '@odh-dashboard/ui-core/contexts/NotificationWatcherContext';
import { deleteSecret } from '@odh-dashboard/k8s-core/api/secrets';
import type { SecretKind } from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import { allSettledPromises } from '@odh-dashboard/plugin-core';
import { usePipelinesAPI } from '#~/concepts/pipelines/context';
import { ModelCustomizationFormData } from '#~/concepts/pipelines/content/modelCustomizationForm/modelCustomizationFormSchema/validationUtils';
import useRunFormData from '#~/concepts/pipelines/content/createRun/useRunFormData';
import { handleSubmit } from '#~/concepts/pipelines/content/createRun/submitUtils';
import { isRunSchedule } from '#~/concepts/pipelines/utils';
import { globalPipelineRunDetailsRoute, globalPipelineRunsRoute } from '#~/routes/pipelines/runs';
import {
  modelCustomizationRootPath,
  ModelCustomizationRouterState,
} from '#~/routes/pipelines/modelCustomization';
import { modelVersionRoute } from '#~/routes/modelRegistry/modelVersions';
import useNotification from '#~/utilities/useNotification';
import {
  ArtifactKF,
  PipelineKF,
  PipelineRecurringRunKF,
  PipelineRunKF,
  PipelineVersionKF,
  RuntimeStateKF,
} from '#~/concepts/pipelines/kfTypes';
import {
  createTeacherJudgeSecrets,
  createTaxonomySecret,
  createConnectionSecret,
  translateIlabForm,
} from '#~/pages/pipelines/global/modelCustomization/utils';
import { RunTypeOption } from '#~/concepts/pipelines/content/createRun/types';
import { FineTunedModelNewConnectionContext } from '#~/pages/pipelines/global/modelCustomization/fineTunedModelSection/FineTunedModelNewConnectionContext';
import { InferenceServiceStorageType } from '#~/pages/modelServing/screens/types';
import { ConnectionTypeConfigMapObj } from '#~/concepts/connectionTypes/types';
import { isFilledRunFormData } from '#~/concepts/pipelines/content/createRun/utils';
import { listArtifactsForRun } from '#~/concepts/pipelines/apiHooks/useArtifactsForPipelineRun';
import { getRegisteredModelData } from '#~/concepts/pipelines/content/pipelinesDetails/pipelineRun/artifacts/utils';

type FineTunePageFooterProps = {
  canSubmit: boolean;
  onSuccess: (runId: string, runType: RunTypeOption) => void;
  data: ModelCustomizationFormData;
  ilabPipeline: PipelineKF | null;
  ilabPipelineVersion: PipelineVersionKF | null;
  ociConnectionType?: ConnectionTypeConfigMapObj;
};

type FineTunePageFooterSubmitPresetValues = {
  teacherSecretName?: string;
  judgeSecretName?: string;
  taxonomySecretName?: string;
  connectionSecretName?: string;
};

const FineTunePageFooter: React.FC<FineTunePageFooterProps> = ({
  canSubmit,
  onSuccess,
  data,
  ilabPipeline,
  ilabPipelineVersion,
  ociConnectionType,
}) => {
  const [error, setError] = React.useState<Error>();
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const { api, namespace } = usePipelinesAPI();
  const { registerNotification } = React.useContext(NotificationWatcherContext);
  const notification = useNotification();
  const navigate = useNavigate();
  const { state }: { state?: ModelCustomizationRouterState } = useLocation();
  const contextPath = globalPipelineRunsRoute(namespace);
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  // A project change unmounts the form; work that resolves afterwards belongs to a stale page.
  const isMountedRef = React.useRef(true);
  React.useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);
  const isStaleResult = () => unifiedProjectSelectorEnabled && !isMountedRef.current;
  // Only for a submit that produced no run: the run reads these secrets once it starts.
  const deleteCreatedSecrets = async (secretNames: string[]): Promise<void> => {
    if (secretNames.length === 0) {
      return;
    }
    // Every delete is attempted so one failure does not leave the rest behind.
    const [, , settledResults] = await allSettledPromises(
      secretNames.map((secretName) => deleteSecret(namespace, secretName)),
    );
    const undeletedSecretNames = secretNames.filter(
      (_, index) => settledResults[index].status === 'rejected',
    );
    if (undeletedSecretNames.length > 0) {
      // eslint-disable-next-line no-console
      console.error('Could not remove unused secrets', undeletedSecretNames);
      notification.error(
        'Could not remove unused secrets',
        'Some secrets created for this run could not be removed. Delete the unused secrets from the project to finish cleaning up.',
      );
    }
  };
  const {
    isValid: isNewConnectionFieldValid,
    nameDescData,
    connectionValues,
  } = React.useContext(FineTunedModelNewConnectionContext);

  const { validationResult } = React.useContext(ValidationContext);
  const isValid =
    data.outputModel.connectionData.type === InferenceServiceStorageType.NEW_STORAGE
      ? validationResult.success && isNewConnectionFieldValid
      : validationResult.success;

  const [runFormData] = useRunFormData(null, {
    nameDesc: {
      name: `lab-${genRandomChars()}`,
      description: '',
    },
    runType: { type: RunTypeOption.ONE_TRIGGER },
    pipeline: ilabPipeline,
    version: ilabPipelineVersion,
    mlflow: { isExperimentTrackingEnabled: false },
  });

  const onSubmit = async (
    dryRun: boolean,
    presetValues?: FineTunePageFooterSubmitPresetValues,
    onCreated?: (secret: SecretKind) => void,
  ) => {
    const { teacherSecretName, judgeSecretName, taxonomySecretName } = presetValues || {};
    const [teacherSecret, judgeSecret] = await createTeacherJudgeSecrets(
      namespace,
      data.teacher,
      data.judge,
      dryRun,
      teacherSecretName,
      judgeSecretName,
      onCreated,
    );

    const taxonomySecret = await createTaxonomySecret(
      data.taxonomy,
      namespace,
      dryRun,
      taxonomySecretName,
      onCreated,
    );

    let connectionSecretName;
    if (data.outputModel.connectionData.type === InferenceServiceStorageType.NEW_STORAGE) {
      const newConnectionSecret = await createConnectionSecret(
        namespace,
        nameDescData,
        connectionValues,
        ociConnectionType,
        dryRun,
        onCreated,
      );
      connectionSecretName = newConnectionSecret.metadata.name;
    } else {
      connectionSecretName = data.outputModel.connectionData.connection;
    }

    return { connectionSecretName, teacherSecret, judgeSecret, taxonomySecret };
  };

  const afterSubmit = (resource: PipelineRunKF | PipelineRecurringRunKF) => {
    const runId = isRunSchedule(resource) ? resource.recurring_run_id : resource.run_id;
    notification.info('InstructLab run started', `Run for ${resource.display_name} started`, [
      {
        title: 'View run details',
        onClick: () => {
          navigate(`${contextPath}/${runId}`);
        },
      },
    ]);
    registerNotification({
      callback: (signal: AbortSignal) =>
        api
          .getPipelineRun({ signal }, runId)
          .then(async (response): Promise<NotificationWatcherResponse> => {
            if (response.state === RuntimeStateKF.SUCCEEDED) {
              let artifacts: ArtifactKF[] = [];
              try {
                artifacts = await listArtifactsForRun(api, { signal }, runId);
              } catch (artifactError) {
                if (
                  signal.aborted ||
                  (artifactError instanceof Error && artifactError.name === 'AbortError')
                ) {
                  throw artifactError;
                }
                // A failed artifact lookup must not hide the completed-run notice.
                // eslint-disable-next-line no-console
                console.error('Error loading artifacts for a completed run', artifactError);
              }
              const model = artifacts
                .map((artifact) => getRegisteredModelData(artifact.metadata))
                .find((entry) => entry?.registeredModelName);

              if (
                model &&
                model.modelVersionId &&
                model.registeredModelId &&
                model.modelRegistryName
              ) {
                return {
                  status: NotificationResponseStatus.SUCCESS,
                  title: `${resource.display_name} successfully completed`,
                  message: `Your new model, ${resource.display_name}, is within the model registry`,
                  actions: [
                    {
                      title: 'View in model registry',
                      onClick: () => {
                        navigate(
                          modelVersionRoute(
                            model.modelVersionId ?? '',
                            model.registeredModelId,
                            model.modelRegistryName,
                          ),
                        );
                      },
                    },
                  ],
                };
              }

              return {
                status: NotificationResponseStatus.SUCCESS,
                title: `${resource.display_name} successfully completed`,
                message: `Your run ${resource.display_name} has successfully completed`,
                actions: [
                  {
                    title: 'View run details',
                    onClick: () => {
                      navigate(globalPipelineRunDetailsRoute(namespace, runId));
                    },
                  },
                ],
              };
            }
            if (response.state === RuntimeStateKF.FAILED) {
              return {
                status: NotificationResponseStatus.ERROR,
                title: `${resource.display_name} has failed`,
                message: `Your run ${resource.display_name} has failed`,
                actions: [
                  {
                    title: 'View run details',
                    onClick: () => {
                      navigate(`${contextPath}/${runId}`);
                    },
                  },
                ],
              };
            }
            if (
              response.state === RuntimeStateKF.RUNNING ||
              response.state === RuntimeStateKF.PENDING
            ) {
              return { status: NotificationResponseStatus.REPOLL };
            }
            // Stop on any other state
            return { status: NotificationResponseStatus.STOP };
          })
          .catch((e) => {
            // eslint-disable-next-line no-console
            console.error('Error calling api.getPipelineRun', e);
            return { status: NotificationResponseStatus.STOP };
          }),
    });
  };

  const handleError = (e: Error) => {
    if (isStaleResult()) {
      return;
    }

    setIsSubmitting(false);
    setError(e);
  };

  return (
    <Stack hasGutter>
      {error && (
        <StackItem>
          <Alert isInline variant="danger" title="Error starting InstructLab run ">
            {error.message}
          </Alert>
        </StackItem>
      )}
      <StackItem>
        <ActionList>
          <ActionListItem>
            <Button
              variant="primary"
              data-testid="model-customization-submit-button"
              isDisabled={!isValid || isSubmitting || !canSubmit}
              onClick={() => {
                setError(undefined);
                setIsSubmitting(true);
                // dry-run network calls first
                onSubmit(true)
                  .then(({ teacherSecret, judgeSecret, taxonomySecret }) => {
                    // The project changed while the dry run was in flight: nothing was written yet.
                    if (isStaleResult()) {
                      return undefined;
                    }
                    // get the dry-run values and do the real network calls
                    const createdSecretNames: string[] = [];
                    return onSubmit(
                      false,
                      {
                        teacherSecretName: teacherSecret.metadata.name,
                        judgeSecretName: judgeSecret.metadata.name,
                        taxonomySecretName: taxonomySecret.metadata.name,
                      },
                      (createdSecret) => createdSecretNames.push(createdSecret.metadata.name),
                    )
                      .catch(async (e) => {
                        // A later secret failed to be created: drop the ones already written,
                        // then let the original error surface.
                        await deleteCreatedSecrets(createdSecretNames);
                        return Promise.reject(e);
                      })
                      .then(async (createdSecrets) => {
                        const runFormDataWithParams = {
                          ...runFormData,
                          params: {
                            ...runFormData.params,
                            ...translateIlabForm(
                              data,
                              createdSecrets.teacherSecret.metadata.name,
                              createdSecrets.judgeSecret.metadata.name,
                              createdSecrets.taxonomySecret.metadata.name,
                              createdSecrets.connectionSecretName,
                            ),
                          },
                        };
                        if (!isFilledRunFormData(runFormDataWithParams, false)) {
                          // The run cannot start, so the secrets written for it would be orphaned.
                          await deleteCreatedSecrets(createdSecretNames);
                          throw new Error('Form data was incomplete.');
                        }
                        // The project changed while the secrets were being created; drop them
                        // instead of leaving them orphaned without a run.
                        if (isStaleResult()) {
                          await deleteCreatedSecrets(createdSecretNames);
                          return;
                        }
                        await handleSubmit(runFormDataWithParams, api, false)
                          .then((run) => {
                            if (isStaleResult()) {
                              return;
                            }

                            afterSubmit(run);
                            setIsSubmitting(false);
                            if (isRunSchedule(run)) {
                              onSuccess(run.recurring_run_id, RunTypeOption.SCHEDULED);
                            } else {
                              onSuccess(run.run_id, RunTypeOption.ONE_TRIGGER);
                            }
                          })
                          .catch(async (e) => {
                            handleError(e);

                            // delete created secrets
                            await deleteCreatedSecrets(createdSecretNames);
                          });
                      })
                      .catch(handleError);
                  })
                  .catch(handleError);
              }}
              isLoading={isSubmitting}
            >
              Start run
            </Button>
          </ActionListItem>
          <ActionListItem>
            <Button
              variant="link"
              data-testid="model-customization-cancel-button"
              onClick={() => {
                if (
                  state &&
                  state.modelVersionId &&
                  state.registeredModelId &&
                  state.modelRegistryName
                ) {
                  navigate(
                    modelVersionRoute(
                      state.modelVersionId,
                      state.registeredModelId,
                      state.modelRegistryName,
                    ),
                  );
                } else {
                  navigate(modelCustomizationRootPath);
                }
              }}
            >
              Cancel
            </Button>
          </ActionListItem>
        </ActionList>
      </StackItem>
    </Stack>
  );
};

export default FineTunePageFooter;
