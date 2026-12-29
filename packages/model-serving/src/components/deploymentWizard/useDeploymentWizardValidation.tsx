import React from 'react';
import { z } from 'zod';
import { useZodFormValidation } from '@odh-dashboard/ui-core/hooks/useZodFormValidation';
import { isK8sNameDescriptionDataValid } from '@odh-dashboard/k8s-core';
import { useValidation } from '@odh-dashboard/ui-core/utilities/useValidation';
import { hardwareProfileValidationSchema } from '@odh-dashboard/hardware-profiles/shared';
import {
  modelSourceStepBaseSchema,
  modelSourceStepRefinement,
  type ModelSourceStepData,
} from './steps/ModelSourceStep';
import { externalRouteFieldSchema } from './fields/ExternalRouteField';
import { tokenAuthenticationFieldSchema } from './fields/TokenAuthenticationField';
import { numReplicasFieldSchema } from './fields/NumReplicasField';
import { runtimeArgsFieldSchema } from './fields/RuntimeArgsField';
import { environmentVariablesFieldSchema } from './fields/EnvironmentVariablesField';
import { modelFormatFieldSchema } from './fields/ModelFormatField';
import { isValidProjectName } from './fields/ProjectSection';
import { getStateKey } from './dynamicFormUtils';
import { isNonSingleNodeTopologyActive } from './topologyUtils';
import {
  resolveFieldValue,
  type WizardField,
  type WizardFormData,
} from '../../shared/types/form-data';

export type ModelDeploymentWizardValidation = {
  modelSource: ReturnType<typeof useZodFormValidation<ModelSourceStepData>>;
  hardwareProfile: ReturnType<typeof useValidation>;
  isPreconfigureStepValid: boolean;
  isModelSourceStepValid: boolean;
  isModelDeploymentStepValid: boolean;
  isAdvancedSettingsStepValid: boolean;
  isAllValid: boolean;
};

export const useUsersAndAvailabilityValidation = (
  state: WizardFormData['state'],
  fields: WizardField[],
): boolean => {
  const validation = useZodFormValidation(
    {
      externalRoute: state.externalRoute.data,
      tokenAuthentication: state.tokenAuthentication.data,
      ...Object.fromEntries(
        fields.map((field) => [getStateKey(field), resolveFieldValue(field, state)]),
      ),
    },
    z.object({
      externalRoute: externalRouteFieldSchema,
      tokenAuthentication: tokenAuthenticationFieldSchema,
      ...Object.fromEntries(
        fields.flatMap((field) => {
          const { validationSchema } = field.reducerFunctions;
          return validationSchema ? [[getStateKey(field), validationSchema]] : [];
        }),
      ),
    }),
  );
  return validation.getFieldValidation(undefined, true).length === 0;
};

export const useModelDeploymentWizardValidation = (
  state: WizardFormData['state'],
  fields: WizardField<unknown>[] = [],
  shouldShowPreconfigureStep = false,
): ModelDeploymentWizardValidation => {
  // Step 1: Model Source
  const step1Fields = fields.filter((field) => field.step === 'modelSource');

  const modelSourceStepValidationData: Partial<ModelSourceStepData> = {
    modelType: state.modelType.data,
    modelLocationData: state.modelLocationData.data,
    createConnectionData: state.createConnectionData.data,
    huggingFaceApiKey: state.huggingFaceApiKey.data,
    requiresHuggingFaceApiKey: state.requiresHuggingFaceApiKey,
    ...step1Fields.reduce<Record<string, unknown>>((acc, field) => {
      acc[field.id] = resolveFieldValue(field, state);
      return acc;
    }, {}),
  };

  const modelSourceStepValidation = useZodFormValidation(
    modelSourceStepValidationData,
    modelSourceStepBaseSchema
      .extend(
        step1Fields.reduce<Record<string, z.ZodTypeAny>>((acc, field) => {
          if (field.reducerFunctions.validationSchema) {
            acc[field.id] = field.reducerFunctions.validationSchema;
          }
          return acc;
        }, {}),
      )
      .superRefine(modelSourceStepRefinement),
  );

  // Step 2: Model Deployment
  const step2Fields = fields.filter((field) => field.step === 'modelDeployment');

  const hardwareProfileValidation = useValidation(
    state.hardwareProfileConfig.formData,
    hardwareProfileValidationSchema,
  );
  const modelDeploymentStepValidation = useZodFormValidation(
    {
      numReplicas: state.numReplicas.data ?? 0,
      ...(state.modelFormatState.isVisible && {
        modelFormatState: state.modelFormatState.modelFormat,
      }),
      ...step2Fields.reduce<Record<string, unknown>>((acc, field) => {
        acc[getStateKey(field)] = resolveFieldValue(field, state);
        return acc;
      }, {}),
    },
    z.object({
      numReplicas: numReplicasFieldSchema,
      ...(state.modelFormatState.isVisible && { modelFormatState: modelFormatFieldSchema }),
      ...step2Fields.reduce<Record<string, z.ZodTypeAny>>((acc, field) => {
        if (field.reducerFunctions.validationSchema) {
          acc[getStateKey(field)] = field.reducerFunctions.validationSchema;
        }
        return acc;
      }, {}),
    }),
  );

  // Step 3: Advanced Options
  const step3Fields = fields.filter((field) => field.step === 'advancedOptions');
  const advancedOptionsValidation = useZodFormValidation(
    {
      externalRoute: state.externalRoute.data,
      tokenAuthentication: state.tokenAuthentication.data,
      runtimeArgs: state.runtimeArgs.data,
      environmentVariables: state.environmentVariables.data,
      ...step3Fields.reduce<Record<string, unknown>>((acc, field) => {
        acc[getStateKey(field)] = resolveFieldValue(field, state);
        return acc;
      }, {}),
    },
    z.object({
      externalRoute: externalRouteFieldSchema,
      tokenAuthentication: tokenAuthenticationFieldSchema,
      runtimeArgs: runtimeArgsFieldSchema,
      environmentVariables: environmentVariablesFieldSchema,
      ...step3Fields.reduce<Record<string, z.ZodTypeAny>>((acc, field) => {
        if (field.reducerFunctions.validationSchema) {
          acc[getStateKey(field)] = field.reducerFunctions.validationSchema;
        }
        return acc;
      }, {}),
    }),
  );

  // Step validation
  const isPreconfigureStepValid =
    !shouldShowPreconfigureStep ||
    isValidProjectName(state.project.initialProjectName ?? state.project.projectName ?? undefined);
  const isModelSourceStepValid =
    modelSourceStepValidation.getFieldValidation(undefined, true).length === 0;
  const hwpHidden = isNonSingleNodeTopologyActive(state);
  const isModelDeploymentStepValid =
    isValidProjectName(
      state.project.initialProjectName ?? state.project.projectName ?? undefined,
    ) &&
    isK8sNameDescriptionDataValid(state.k8sNameDesc.data) &&
    (hwpHidden ||
      (Object.keys(hardwareProfileValidation.getAllValidationIssues()).length === 0 &&
        !state.hardwareProfileConfig.claimTemplateMissingText)) &&
    modelDeploymentStepValidation.getFieldValidation(undefined, true).length === 0;
  const isAdvancedSettingsStepValid =
    advancedOptionsValidation.getFieldValidation(undefined, true).length === 0 &&
    !(
      state.tokenAuthentication.requiredOnUnpublish &&
      state.canCreateRoleBindings &&
      !state.tokenAuthentication.data?.length
    );

  const isAllValid =
    isPreconfigureStepValid &&
    isModelSourceStepValid &&
    isModelDeploymentStepValid &&
    isAdvancedSettingsStepValid;

  return React.useMemo(
    () => ({
      modelSource: modelSourceStepValidation,
      hardwareProfile: hardwareProfileValidation,
      modelDeploymentStepValidation,
      isPreconfigureStepValid,
      isModelSourceStepValid,
      isModelDeploymentStepValid,
      isAdvancedSettingsStepValid,
      isAllValid,
    }),
    [
      modelSourceStepValidation,
      hardwareProfileValidation,
      modelDeploymentStepValidation,
      isPreconfigureStepValid,
      isModelSourceStepValid,
      isModelDeploymentStepValid,
      isAdvancedSettingsStepValid,
      isAllValid,
    ],
  );
};
