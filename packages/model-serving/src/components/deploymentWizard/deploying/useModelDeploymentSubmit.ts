import React from 'react';
import { useSecretOps } from '@odh-dashboard/plugin-core';
import { getServingRuntimeFromTemplate, isTemplateKind } from '@odh-dashboard/model-serving/shared';
import { useDeployMethod } from './useDeployMethod';
import { useWizardFieldPreDeploy } from './useWizardFieldPreDeploy';
import { useWizardFieldPostDeploy } from './useWizardFieldPostDeploy';
import { ModelDeploymentWizardValidation } from '../useDeploymentWizardValidation';
import { useWizardFieldApply } from '../useWizardFieldApply';
import { deployModel, getConnectionSecret } from '../utils';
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
import { useModelResourceAccess } from '../../../concepts/useModelResourceAccess';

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
  accessReason?: string;
  accessLoading: boolean;
  retrySaveAccess?: () => void;
  submitError: Error | null;
  clearSubmitError: () => void;
} => {
  const secretOps = useSecretOps();
  const namespace =
    resources.model?.metadata.namespace || formState.project.projectName || undefined;
  const name = resources.model?.metadata.name || existingDeployment?.model.metadata.name;
  const { deployMethod, deployMethodLoaded } = useDeployMethod(
    deployMethodActivationInput,
    resources,
  );
  const platformId =
    existingDeployment?.modelServingPlatformId ?? deployMethod?.properties.platform;
  const saveAccess = useModelResourceAccess({
    verb: existingDeployment ? 'update' : 'create',
    platformId,
    namespace,
    name: existingDeployment ? name : undefined,
  });
  const overwriteAccess = useModelResourceAccess({
    verb: 'patch',
    platformId,
    namespace,
    name,
    enabled: !!existingDeployment,
  });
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

  const isReadinessLoading =
    !deployMethodLoaded ||
    !applyExtensionsLoaded ||
    !preDeployExtensionsLoaded ||
    !postDeployExtensionsLoaded;
  const isReady = !isReadinessLoading && !!deployMethod;

  const [submitError, setSubmitError] = React.useState<Error | null>(null);
  const [isLoading, setIsLoading] = React.useState(false);

  const onSave = React.useCallback(
    async (overwrite?: boolean) => {
      setSubmitError(null);
      setIsLoading(true);

      try {
        const accessReason =
          overwrite && existingDeployment ? overwriteAccess.reason : saveAccess.reason;
        if (accessReason) {
          throw new Error(accessReason);
        }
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

        await deployModel(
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
      deployMethod,
      formState,
      secretOps,
      existingDeployment,
      initialWizardData,
      applyAllFieldDataFn,
      runPreDeploy,
      runPostDeploy,
      exitWizardOnSubmit,
      fireModelDeployedTracking,
      saveAccess.reason,
      overwriteAccess.reason,
    ],
  );

  return React.useMemo(
    () => ({
      onSave,
      onOverwrite:
        deployMethod?.properties.supportsOverwrite &&
        (!existingDeployment || overwriteAccess.allowed)
          ? () => onSave(true)
          : undefined,
      isLoading,
      isReady: isReady && saveAccess.allowed,
      isReadinessLoading,
      accessReason: saveAccess.reason,
      accessLoading: !saveAccess.loaded,
      retrySaveAccess: saveAccess.retry,
      submitError,
      clearSubmitError: () => setSubmitError(null),
    }),
    [
      onSave,
      deployMethod?.properties.supportsOverwrite,
      isLoading,
      isReady,
      isReadinessLoading,
      submitError,
      existingDeployment,
      overwriteAccess.allowed,
      saveAccess.allowed,
      saveAccess.loaded,
      saveAccess.reason,
      saveAccess.retry,
    ],
  );
};
