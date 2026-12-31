import React from 'react';
import type { z } from 'zod';
import type { K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';
import type { useHardwareProfileConfig } from '@odh-dashboard/hardware-profiles/shared';
import type { useK8sNameDescriptionFieldData } from '@odh-dashboard/ui-core/components/K8sNameDescriptionField';
import type { RecursivePartial } from '@odh-dashboard/foundation';
import type {
  ConnectionTypeConfigMapObj,
  ConnectionTypeValueType,
  ProjectKind,
  SecretKind,
  SupportedModelFormats,
} from '@odh-dashboard/k8s-core';
import type { SimpleSelectOption } from '@odh-dashboard/ui-core/components/SimpleSelect';
import type { LabeledConnection } from '@odh-dashboard/model-serving/shared';
import type {
  ModelServerOption,
  ModelServerSelectField,
  ModelServerSelectFieldData,
} from '../../components/deploymentWizard/fields/ModelServerTemplateSelectField';
import type { useModelTypeField } from '../../components/deploymentWizard/fields/ModelTypeSelectField';
import type { useExternalRouteField } from '../../components/deploymentWizard/fields/ExternalRouteField';
import type { useModelAvailabilityFields } from '../../components/deploymentWizard/fields/ModelAvailabilityFields';
import type { useEnvironmentVariablesField } from '../../components/deploymentWizard/fields/EnvironmentVariablesField';
import type { useModelFormatField } from '../../components/deploymentWizard/fields/ModelFormatField';
import type { useModelLocationData } from '../../components/deploymentWizard/fields/ModelLocationInputFields';
import type { useNumReplicasField } from '../../components/deploymentWizard/fields/NumReplicasField';
import type { useRuntimeArgsField } from '../../components/deploymentWizard/fields/RuntimeArgsField';
import type { useTokenAuthenticationField } from '../../components/deploymentWizard/fields/TokenAuthenticationField';
import type { useDeploymentStrategyField } from '../../components/deploymentWizard/fields/DeploymentStrategyField';
import type {
  HuggingFaceApiKeyFieldData,
  useHuggingFaceApiKeyField,
} from '../../components/deploymentWizard/fields/HuggingFaceApiKeyField';
import {
  useCreateConnectionData,
  type CreateConnectionData,
} from '../../components/deploymentWizard/fields/CreateConnectionInputFields';
import { useProjectSection } from '../../components/deploymentWizard/fields/ProjectSection';
import type { ValidatedConfigurationsFieldHook } from '../../components/deploymentWizard/fields/validatedConfigurations/useValidatedConfigurationsField';
import { NIMModelLocationKey } from '../../components/deploymentWizard/fields/modelLocationFields/NIMModelLocation';
import { getStateKey } from '../../components/deploymentWizard/dynamicFormUtils';
import type { DeploymentMethodFieldData } from '../../components/deploymentWizard/fields/DeploymentMethodSelectField';
import type { ModelServingClusterSettings } from '../../concepts/useModelServingClusterSettings';

export type ValidatedConfigurationOption = {
  title: string;
  description: string;
  value: string;
};

export type ValidatedConfiguration = {
  forField: string;
  title: string;
  description: string;
  options: ValidatedConfigurationOption[];
};

export enum ConnectionTypeRefs {
  S3 = 's3',
  URI = 'uri-v1',
  OCI = 'oci-v1',
}

export enum ModelLocationType {
  NEW = 'new',
  EXISTING = 'existing',
  PVC = 'pvc',
  NIM = NIMModelLocationKey,
}
export const isModelLocationType = (value?: string): value is ModelLocationType => {
  if (!value) return false;
  const values: string[] = Object.values(ModelLocationType);
  return values.includes(value);
};

export enum ModelLocationSelectOption {
  EXISTING = 'Existing connection',
  PVC = 'Cluster storage',
  S3 = 'S3 object storage',
  OCI = 'OCI compliant registry',
  URI = 'URI',
}

export enum ModelTypeLabel {
  PREDICTIVE = 'Predictive model',
  GENERATIVE = 'Generative AI model (Example, LLM)',
}

export enum ModelStateLabel {
  STOPPED = 'Stopped',
  STOPPING = 'Stopping',
  STARTING = 'Starting',
  READY = 'Ready',
  RUNNING = 'Running',
  FAILED_TO_LOAD = 'Failed to load',
}

export enum ModelStateToggleLabel {
  START = 'Start',
  STOP = 'Stop',
}

export enum WizardStepTitle {
  PRECONFIGURE = 'Preconfigure deployment',
  MODEL_DETAILS = 'Model details',
  MODEL_DEPLOYMENT = 'Model deployment',
  ADVANCED_SETTINGS = 'Advanced settings',
  REVIEW = 'Review',
}

export enum YAMLViewerToggleOption {
  YAML = 'YAML',
  FORM = 'Form',
}

export type ModelLocationData = {
  type: ModelLocationType;
  connectionTypeObject?: ConnectionTypeConfigMapObj;
  connection?: string;
  disableInputFields?: boolean;
  prefillAlertText?: string;
  fieldValues: Record<string, ConnectionTypeValueType>;
  additionalFields: {
    // For S3 and OCI additional fields
    modelPath?: string;
    modelUri?: string;
    pvcConnection?: string;
  };
};

/**
 * Initial data for the deployment wizard form.
 * Known field data properties are explicitly typed, while dynamic field data
 * (from WizardFieldExtension) can be added with any string key.
 */
export type InitialWizardFormData = {
  // wizard
  wizardStartIndex?: number;
  isEditing?: boolean;
  accessEditorDeployment?: { name: string; namespace: string };
  viewMode?: 'form' | 'yaml-preview' | 'yaml-edit';
  // fields
  project?: ProjectKind | null;
  modelTypeField?: ModelTypeFieldData;
  k8sNameDesc?: K8sNameDescriptionFieldData;
  externalRoute?: ExternalRouteFieldData;
  tokenAuthentication?: TokenAuthenticationFieldData;
  existingAuthTokens?: SecretKind[];
  numReplicas?: NumReplicasFieldData;
  runtimeArgs?: RuntimeArgsFieldData;
  environmentVariables?: EnvironmentVariablesFieldData;
  hardwareProfile?: Parameters<typeof useHardwareProfileConfig>;
  modelFormat?: SupportedModelFormats;
  modelLocationData?: ModelLocationData;
  modelServer?: { data: ModelServerSelectFieldData };
  connections?: LabeledConnection[];
  initSelectedConnection?: LabeledConnection | undefined;
  modelAvailability?: ModelAvailabilityFieldsData;
  createConnectionData?: CreateConnectionData;
  deploymentStrategy?: DeploymentStrategyFieldData;
  // deploying — serializable metadata merged onto the deployment during assembly
  navSourceMetadata?: K8sResourceCommon['metadata'];
  validatedConfigurations?: ValidatedConfiguration[];
  selectedValidatedConfigurations?: Record<string, string[]>;
  requiresHuggingFaceApiKey?: boolean;
  huggingFaceApiKeyAlertText?: string;
  huggingFaceApiKey?: HuggingFaceApiKeyFieldData;
} & Record<string, unknown>;

export type WizardFormData = {
  initialData?: InitialWizardFormData;
  state: {
    project: ReturnType<typeof useProjectSection>;
    modelType: ReturnType<typeof useModelTypeField>;
    k8sNameDesc: ReturnType<typeof useK8sNameDescriptionFieldData>;
    deploymentMethod?: DeploymentMethodFieldData;
    hardwareProfileConfig: ReturnType<typeof useHardwareProfileConfig>;
    modelFormatState: ReturnType<typeof useModelFormatField>;
    modelLocationData: ReturnType<typeof useModelLocationData>;
    externalRoute: ReturnType<typeof useExternalRouteField>;
    tokenAuthentication: ReturnType<typeof useTokenAuthenticationField>;
    numReplicas: ReturnType<typeof useNumReplicasField>;
    runtimeArgs: ReturnType<typeof useRuntimeArgsField>;
    environmentVariables: ReturnType<typeof useEnvironmentVariablesField>;
    modelAvailability: ReturnType<typeof useModelAvailabilityFields>;
    modelServer?: ModelServerSelectField;
    createConnectionData: ReturnType<typeof useCreateConnectionData>;
    deploymentStrategy: ReturnType<typeof useDeploymentStrategyField>;
    huggingFaceApiKey: ReturnType<typeof useHuggingFaceApiKeyField>;
    requiresHuggingFaceApiKey: boolean;
    canCreateRoleBindings: boolean;
    validatedConfigurationSelection: ValidatedConfigurationsFieldHook;
    devFeatureFlags?: {
      vLLMDeploymentOnMaaS: boolean;
    };
  } & Record<string, unknown>;
};

export type WizardReviewItem = {
  key: string;
  /** Optional key of an existing review item to replace within the same section. */
  replaces?: string;
  label: string;
  value: (wizardState: WizardFormData['state']) => React.ReactNode;
  optional?: boolean;
  isVisible?: (wizardState: WizardFormData['state']) => boolean;
};

export type WizardReviewSection = {
  title?: string;
  items: WizardReviewItem[];
};
// wizard form data

// Export field data types
export type ModelTypeFieldData = WizardFormData['state']['modelType']['data'];
export type K8sNameDescriptionFieldData = WizardFormData['state']['k8sNameDesc']['data'];
export type ExternalRouteFieldData = WizardFormData['state']['externalRoute']['data'];
export type TokenAuthenticationFieldData = WizardFormData['state']['tokenAuthentication']['data'];
export type NumReplicasFieldData = WizardFormData['state']['numReplicas']['data'];
export type RuntimeArgsFieldData = WizardFormData['state']['runtimeArgs']['data'];
export type EnvironmentVariablesFieldData = WizardFormData['state']['environmentVariables']['data'];
export type CreateConnectionFieldData = WizardFormData['state']['createConnectionData']['data'];
export type HardwareProfileConfigFieldData =
  WizardFormData['state']['hardwareProfileConfig']['formData'];
export type ModelFormatFieldData = WizardFormData['state']['modelFormatState']['modelFormat'];
export type ModelAvailabilityFieldsData = WizardFormData['state']['modelAvailability']['data'];
export type DeploymentStrategyFieldData = WizardFormData['state']['deploymentStrategy']['data'];

// extensible fields

export type DeploymentWizardFieldId =
  | 'modelType'
  | 'modelLocation'
  | 'modelServerTemplate'
  | 'modelAvailability'
  | 'externalRoute'
  | 'tokenAuth'
  | 'deploymentStrategy'
  | 'deploymentMethod';

export type DeploymentWizardFieldBase<ID extends DeploymentWizardFieldId | string> = {
  id: ID;
  type: 'modifier' | 'replacement' | 'addition';
} & {
  isActive: (wizardFormData: RecursivePartial<WizardFormData['state']>) => boolean;
};

export type GenericFieldProps = {
  isEditing?: boolean;
  isDisabled?: boolean;
};

export type WizardFieldHelpPopover = {
  title?: string;
  content: React.ReactNode;
};

/**
 * Inputs handed to a field's read-time effective-value resolver.
 */
export type ResolveEffectiveValueContext<
  FieldData = unknown,
  ExternalData = unknown,
  Dependencies extends Record<string, unknown> = Record<string, unknown>,
> = {
  /** Raw user intent for this field, keyed by field id. Sparse on write: it need not validate as an effective value. */
  storedIntent?: FieldData;
  /** Saved value from edit/YAML initial data at the field's state key. */
  existingFieldData?: FieldData;
  dependencies: Dependencies;
  externalData?: { data: ExternalData; loaded: boolean; loadError?: Error };
};

export type WizardStateOverrides = {
  tokenAuthentication?: {
    isDisabled?: boolean;
    disabledHelperText?: string;
  };
  modelAvailability?: {
    isDisabled?: boolean;
    forceSaveAsAiAsset?: boolean;
    isMaaSSubscriptionSelected?: boolean;
  };
  'llmd-serving/gateway'?: {
    isDisabled?: boolean;
    selections?: { name: string; namespace: string }[];
    hiddenOptions?: { name: string; namespace: string }[];
    disabledTooltip?: string;
    labelHelpPopover?: WizardFieldHelpPopover;
    /**
     * Optional per-option label overrides, keyed by the gateway key:
     * `${name} | ${namespace}`.
     */
    labelOverrides?: Record<string, string>;
  };
  hardwareProfile?: {
    /** Accelerator identifier prefix used to prioritize matching hardware profiles. */
    preferredAccelerator?: string;
  };
};

export type WizardField<
  FieldData = unknown,
  ExternalData = unknown,
  Dependencies extends Record<string, unknown> = Record<string, unknown>,
> = DeploymentWizardFieldBase<string> & {
  type: 'addition' | 'replacement';
  stateKey?: string;
  parentId?: string;
  step?: 'modelSource' | 'modelDeployment' | 'advancedOptions' | 'summary'; // used for validation of the entire step. Ideally this should be dynamic from the parent field.
  reducerFunctions: {
    setFieldData: (fieldData: FieldData) => FieldData;
    getFieldData?: (storedValue: FieldData, wizardState: WizardFormData['state']) => FieldData;
    getInitialFieldData: (
      existingFieldData?: FieldData,
      externalData?: ExternalData,
      dependencies?: Dependencies,
    ) => FieldData;
    resolveDependencies?: (
      formData: WizardFormData['state'],
      initialData?: InitialWizardFormData,
    ) => Dependencies;
    /**
     * Opt-in read-time resolution. When present, the wizard stores only raw user intent
     * (keyed by field id, never by state key) and derives the effective value for every
     * consumer from current dependencies, external data and saved initial data — so a
     * cached automatic answer can never go stale. Returning `undefined` means "no settled
     * value" and must not fall back to the value stored at the (possibly shared) state key.
     *
     * Fields using this must not also define `getFieldData`: their published value is
     * already effective by the time it reaches consumers.
     */
    // Required for modelServer resolvers, which run before legacy advanced field hooks.
    // Use only inputs available at that point (project, model type, deployment method,
    // framework, hardware profile, and feature flags).
    resolveEffectiveDependencies?: (
      state: Partial<WizardFormData['state']>,
      initialData?: InitialWizardFormData,
    ) => Dependencies;
    resolveEffectiveValue?: (
      context: ResolveEffectiveValueContext<FieldData, ExternalData, Dependencies>,
    ) => FieldData | undefined;
    validationSchema?: z.ZodSchema<FieldData>;
    getFieldOverrides?: (
      effectiveValue: FieldData,
      wizardState: RecursivePartial<WizardFormData['state']>,
    ) => WizardStateOverrides;
  };
  shouldResetOnDependencyChange?: (
    prevDependencies: Dependencies,
    newDependencies: Dependencies,
  ) => boolean;
  externalDataHook?: (dependencies?: Dependencies) => {
    data: ExternalData;
    loaded: boolean;
    loadError?: Error;
  };
  /**
   * Narrows which dependencies scope the field's external data. An entry loaded by the
   * external-data hook stays valid only while these inputs are unchanged: switching projects
   * must not resolve against the previous project's still-loaded list, while a change the
   * list does not depend on (e.g. the hardware profile) must not transiently invalidate it.
   * The loader sees published state and the resolver sees raw state. Scope keys must use only
   * inputs unchanged by resolution (such as project and saved references), never resolved
   * selections. If no scope is declared, all dependencies must satisfy that invariant.
   */
  externalDataScope?: (dependencies: Dependencies) => Record<string, unknown>;
  component: React.FC<
    {
      id: string;
      value?: FieldData;
      initialValue?: FieldData;
      onChange: (value: FieldData) => void;
      externalData?: { data: ExternalData; loaded: boolean; loadError?: Error };
      dependencies?: Dependencies;
    } & GenericFieldProps
  >;
  getReviewSections?: (
    value: FieldData,
    wizardState: WizardFormData['state'],
    externalData?: ExternalData,
  ) => WizardReviewSection[];
};

/**
 * Whether a field opts into read-time effective-value resolution. Opt-in fields publish
 * derived values instead of storing them, so their lifecycle skips initialization writes.
 */
export const hasResolveEffectiveValue = (field: WizardField): boolean =>
  field.reducerFunctions.resolveEffectiveValue !== undefined;

/**
 * Resolves the effective field value from wizard state.
 *
 * Retrieves the stored value from state using the field's stateKey (or id as fallback),
 * then applies the field's getFieldData transformation if defined.
 *
 * @param field The wizard field to resolve
 * @param state The current wizard form state
 * @returns The resolved field value, or undefined if not present or error occurred
 */
export const resolveFieldValue = (
  field: WizardField,
  state: WizardFormData['state'],
): unknown | undefined => {
  const stateKey = getStateKey(field);
  if (!(stateKey in state)) {
    return undefined;
  }

  const storedValue: unknown = state[stateKey];
  if (storedValue == null) {
    return undefined;
  }

  // Resolver fields publish effective values at read time; getFieldData stays a
  // legacy-only transform so a resolved value is never re-derived a second time
  if (hasResolveEffectiveValue(field)) {
    return storedValue;
  }

  try {
    return field.reducerFunctions.getFieldData
      ? field.reducerFunctions.getFieldData(storedValue, state)
      : storedValue;
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error(`Error resolving field value for ${field.id}:`, error);
    return undefined;
  }
};

// actual fields

export type ModelTypeFieldOverride = DeploymentWizardFieldBase<'modelType'> & {
  extraOption: SimpleSelectOption;
  forced?: boolean;
};
export type ModelLocationFieldOverride = DeploymentWizardFieldBase<'modelLocation'> & {
  /** Model location option key this override applies to (e.g. nvidia-nim). */
  locationKey: string;
  /** Disable the location select when editing a deployment with this location. */
  disableWhenEditing?: boolean;
  disabledTooltip?: string;
  /** Hide this location option when editing a deployment with a different location. */
  hideOptionWhenEditingOtherLocation?: boolean;
};
export type ModelServerTemplateFieldOverride = DeploymentWizardFieldBase<'modelServerTemplate'> & {
  extraOptions?: ModelServerOption[];
  suggestion?: (
    clusterSettings: ModelServingClusterSettings | null | undefined,
  ) => ModelServerOption | undefined;
};
export type ModelAvailabilityFieldOverride = DeploymentWizardFieldBase<'modelAvailability'> & {
  id: 'modelAvailability';
  showSaveAsMaaS?: boolean;
};
export type ExternalRouteFieldOverride = DeploymentWizardFieldBase<'externalRoute'> & {
  isVisible: boolean;
};
export type TokenAuthFieldOverride = DeploymentWizardFieldBase<'tokenAuth'> & {
  initialValue: boolean;
};

// union type

export type DeploymentWizardFieldOverride =
  | ModelTypeFieldOverride
  | ModelLocationFieldOverride
  | ModelServerTemplateFieldOverride
  | ModelAvailabilityFieldOverride
  | ExternalRouteFieldOverride
  | TokenAuthFieldOverride
  | DeploymentStrategyFieldOverride
  | DeploymentMethodFieldOverride;

export const isModelTypeFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is ModelTypeFieldOverride => {
  return field.id === 'modelType';
};
export const isModelLocationFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is ModelLocationFieldOverride => {
  return field.id === 'modelLocation';
};
export const isModelServerTemplateFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is ModelServerTemplateFieldOverride => {
  return field.id === 'modelServerTemplate';
};
export const isModelAvailabilityFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is ModelAvailabilityFieldOverride => {
  return field.id === 'modelAvailability';
};
export const isExternalRouteFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is ExternalRouteFieldOverride => {
  return field.id === 'externalRoute';
};
export const isTokenAuthFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is TokenAuthFieldOverride => {
  return field.id === 'tokenAuth';
};
export type DeploymentStrategyFieldOverride = DeploymentWizardFieldBase<'deploymentStrategy'> & {
  id: 'deploymentStrategy';
  type: 'modifier';
  isVisible: boolean;
};
export const isDeploymentStrategyFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is DeploymentStrategyFieldOverride => {
  return field.id === 'deploymentStrategy';
};

export type DeploymentMethodOption = SimpleSelectOption & {
  description: string;
  order: number;
};
export type DeploymentMethodFieldOverride = DeploymentWizardFieldBase<'deploymentMethod'> & {
  options: DeploymentMethodOption[];
  suggestion?: (
    clusterSettings: ModelServingClusterSettings | null | undefined,
  ) => DeploymentMethodOption | undefined;
};
export const isDeploymentMethodFieldOverride = (
  field: DeploymentWizardFieldOverride,
): field is DeploymentMethodFieldOverride => {
  return field.id === 'deploymentMethod';
};
