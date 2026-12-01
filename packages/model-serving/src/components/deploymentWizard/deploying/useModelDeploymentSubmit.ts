import React from 'react';
import { useAccessReviewStatus, useSecretOps } from '@odh-dashboard/plugin-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { getServingRuntimeFromTemplate, isTemplateKind } from '@odh-dashboard/model-serving/shared';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { useDeployMethod } from './useDeployMethod';
import { useWizardFieldPreDeploy } from './useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from './useWizardFieldPostDeploy';
import { ModelDeploymentWizardValidation } from '../useDeploymentWizardValidation';
import { useWizardFieldApply } from '../useWizardFieldApply';
import { canReuseGeneratedConnection, deployModel, getConnectionSecret } from '../utils';
import { Deployment } from '../../../../extension-points';
import {
  DeploymentAssemblyResources,
  DeployMethodActivationInput,
} from '../../../../extension-points/deployment-wizard';
import { InitialWizardFormData } from '../../../shared/types/form-data';
import { WizardFormState } from '../useDeploymentWizardReducer';
import { ModelDeploymentWizardViewMode } from '../ModelDeploymentWizard';
import { ExternalDataMap, isExternalDataReady } from '../ExternalDataLoader';
import { useModelDeployedTracking } from '../../../shared/tracking/useModelDeployedTracking';
import { useDeploymentOutcomeRegistrar } from '../../../concepts/useModelDeploymentNotification';
import { requiresNewConnectionSecret } from '../../../concepts/connectionUtils';
import {
  GATED_DEPLOYMENT_PLATFORMS,
  DENIED_ACCESS_REFRESH_MS,
  useDeploymentModelAccess,
} from '../../../concepts/deploymentAccess';

/**
 * Get the onSubmit function to create / update the deployment.
 *
 * @returns The onSubmit function to create / update the deployment
 */
export const useModelDeploymentSubmit = (
  formState: WizardFormState, // Need initial data for existing auth secrets
  deployMethodActivationInput: DeployMethodActivationInput,
  resources: DeploymentAssemblyResources<Deployment>,
  validation: ModelDeploymentWizardValidation,
  externalData: ExternalDataMap,
  exitWizardOnSubmit: () => void,
  viewMode: ModelDeploymentWizardViewMode = 'form',
  initialWizardData?: InitialWizardFormData,
  existingDeployment?: Deployment,
  yamlErrors?: Error[],
): {
  onSave: (overwrite?: boolean) => Promise<void>;
  onOverwrite?: () => Promise<void>;
  isLoading: boolean;
  isReady: boolean;
  isReadinessLoading: boolean;
  accessError?: string;
  submitError: Error | null;
  clearSubmitError: () => void;
} => {
  const secretOps = useSecretOps();
  const { deployMethod, deployMethodLoaded } = useDeployMethod(
    deployMethodActivationInput,
    resources,
  );
  const { fireModelDeployedTracking } = useModelDeployedTracking(
    formState,
    initialWizardData,
    deployMethod?.properties.platform,
    !!existingDeployment,
    externalData,
    resources,
  );
  const { applyAllFieldDataFn, applyExtensionsLoaded } = useWizardFieldApply(
    formState,
    initialWizardData?.navSourceMetadata,
  );
  const { runPreDeploy, preDeployExtensionsLoaded } = useWizardFieldPreDeploy(formState);
  const { runPostDeploy, postDeployExtensionsLoaded } = useWizardFieldPostDeploy(formState);
  const { registerDeploymentOutcome, outcomeExtensionsLoaded } = useDeploymentOutcomeRegistrar();
  const { deploymentPolicy } = React.useContext(ModelServingDataContext);
  const platform = deployMethod?.properties.platform ?? '';
  const modelNamespace = resources.model?.metadata.namespace;
  // The connection writer uses the form project first, even when the model uses
  // a namespace supplied in YAML.
  const connectionNamespace = formState.project.projectName || modelNamespace;
  const targetNamespace =
    platform === SupportedArea.LLMD_SERVING && modelNamespace
      ? modelNamespace
      : connectionNamespace;
  const shouldReviewAccess =
    deploymentPolicy?.reviewCreateAccess !== false && GATED_DEPLOYMENT_PLATFORMS.has(platform);
  const shouldReviewCreate = shouldReviewAccess && !existingDeployment;
  const [canCreate, createReviewLoaded, createReviewErrored] = useDeploymentModelAccess(
    platform,
    'create',
    targetNamespace,
    undefined,
    shouldReviewCreate && !!targetNamespace,
  );
  const shouldReviewSecretCreate =
    shouldReviewAccess &&
    requiresNewConnectionSecret(formState.modelLocationData.data) &&
    !canReuseGeneratedConnection(
      formState,
      connectionNamespace,
      getConnectionSecret(formState),
      existingDeployment,
      resources.model,
    );
  const secretCreateReview = useAccessReviewStatus(
    { verb: 'create', group: '', resource: 'secrets', namespace: connectionNamespace },
    shouldReviewSecretCreate && !!connectionNamespace,
    DENIED_ACCESS_REFRESH_MS,
  );

  let accessError: string | undefined;
  if (shouldReviewCreate && !canCreate) {
    if (!targetNamespace) {
      accessError = 'Select a project before deploying.';
    } else if (!createReviewLoaded) {
      accessError = 'Checking your permission to deploy with this platform…';
    } else if (createReviewErrored) {
      accessError =
        'Unable to verify your permission to deploy with this platform. Try again later.';
    } else {
      accessError =
        'You do not have permission to deploy with this platform in the selected project.';
    }
  } else if (shouldReviewSecretCreate && !secretCreateReview.allowed) {
    if (!connectionNamespace) {
      accessError = 'Select a project before deploying.';
    } else if (!secretCreateReview.loaded) {
      accessError = 'Checking your permission to create a connection Secret…';
    } else if (secretCreateReview.errored) {
      accessError =
        'Unable to verify your permission to create a connection Secret. Try again later.';
    } else {
      accessError =
        'You do not have permission to create a connection Secret in the selected project.';
    }
  }

  const isReadinessLoading =
    !deployMethodLoaded ||
    !applyExtensionsLoaded ||
    !preDeployExtensionsLoaded ||
    !postDeployExtensionsLoaded ||
    !outcomeExtensionsLoaded ||
    (shouldReviewCreate && !!targetNamespace && !createReviewLoaded) ||
    (shouldReviewSecretCreate && !!connectionNamespace && !secretCreateReview.loaded);
  const isReady = !isReadinessLoading && !!deployMethod && !accessError;

  const [submitError, setSubmitError] = React.useState<Error | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  const onSave = React.useCallback(
    async (overwrite?: boolean) => {
      setSubmitError(null);
      setIsLoading(true);

      try {
        if (viewMode === 'form' && !validation.isAllValid) {
          throw new Error('Invalid form data');
        }
        // Fields derive their data from these hooks -- deploying before they settle drops that data
        if (!isExternalDataReady(externalData)) {
          throw new Error('Required data is still loading');
        }
        if (viewMode === 'yaml-edit' && yamlErrors && yamlErrors.length > 0) {
          throw yamlErrors[0];
        }
        if (
          viewMode === 'yaml-edit' &&
          (resources.model?.kind !== 'LLMInferenceService' ||
            resources.model.apiVersion !== 'serving.kserve.io/v1alpha2')
        ) {
          throw new Error(
            'Invalid YAML: Kind must be LLMInferenceService and apiVersion must be serving.kserve.io/v1alpha2',
          );
        }
        if (!isReady) {
          throw new Error(
            accessError ??
              'Deploy method or extensions not loaded or could not be inferred from resources',
          );
        }

        // Prefer the Template on the shared model-server selection (spokes attach it).
        // Fall back to modelFormatState lookup — existing tech debt for predictive flows.
        const selection = formState.modelServer?.data?.selection;
        const serverResourceTemplateName = selection?.name;
        const templateFromSelection =
          selection?.template && isTemplateKind(selection.template)
            ? selection.template
            : undefined;
        const serverResource = getServingRuntimeFromTemplate(
          templateFromSelection ??
            formState.modelFormatState.templatesFilteredForModelType?.find(
              (template) => template.metadata.name === serverResourceTemplateName,
            ),
        );

        const deploymentResult = await deployModel(
          formState,
          externalData,
          secretOps,
          getConnectionSecret(formState),
          deployMethod.properties,
          existingDeployment,
          resources.model,
          resources.server ?? serverResource,
          serverResourceTemplateName,
          overwrite,
          initialWizardData,
          applyAllFieldDataFn,
          runPreDeploy,
          runPostDeploy,
        );
        // Only count a first-poll failure as notifiable for fresh creates — an edited
        // deployment may already be in a failed state, and the first poll would fire a
        // spurious "Model deployment failed" toast before the update reconciles.
        registerDeploymentOutcome(deploymentResult, {
          immediateFailure: !existingDeployment,
          waitForEditReconciliation: !!existingDeployment,
          previousGeneration: existingDeployment?.model.metadata.generation,
        });

        try {
          await fireModelDeployedTracking('submit', true);
        } catch {
          // Telemetry must not block navigation after a successful deploy.
        }
        exitWizardOnSubmit();
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : String(error);
        setSubmitError(error instanceof Error ? error : new Error(errorMessage));

        try {
          await fireModelDeployedTracking('submit', false);
        } catch {
          // Telemetry must not mask the deploy failure shown to the user.
        }
      } finally {
        setIsLoading(false);
      }
    },
    [
      viewMode,
      externalData,
      validation.isAllValid,
      yamlErrors,
      resources.model,
      resources.server,
      isReady,
      accessError,
      deployMethod,
      formState,
      secretOps,
      existingDeployment,
      initialWizardData,
      applyAllFieldDataFn,
      runPreDeploy,
      runPostDeploy,
      registerDeploymentOutcome,
      exitWizardOnSubmit,
      fireModelDeployedTracking,
    ],
  );

  return React.useMemo(
    () => ({
      onSave,
      onOverwrite: deployMethod?.properties.supportsOverwrite ? () => onSave(true) : undefined,
      isLoading,
      isReady,
      isReadinessLoading,
      accessError: isReadinessLoading ? undefined : accessError,
      submitError,
      clearSubmitError: () => setSubmitError(null),
    }),
    [
      onSave,
      deployMethod?.properties.supportsOverwrite,
      isLoading,
      isReady,
      isReadinessLoading,
      accessError,
      submitError,
    ],
  );
};
