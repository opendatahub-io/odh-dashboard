import {
  KnownLabels,
  MetadataAnnotation,
  SupportedModelFormats,
  isModelServingCompatible,
  ModelServingCompatibleTypes,
} from '@odh-dashboard/k8s-core';
import {
  ServingRuntimeModelType,
  getPVCNameFromURI,
  isPVCUri,
} from '@odh-dashboard/model-serving/shared';
import {
  filterRuntimeArgsForContainer,
  mapEnvironmentVariablesToK8sEnv,
  mapK8sEnvToEnvironmentVariable,
  type EnvironmentVariable,
  type K8sEnvironmentVariable,
  type ModelTypeFieldData,
} from '@odh-dashboard/model-serving/shared/wizard-fields';
import {
  ModelLocationData,
  ModelLocationType,
  CreateConnectionFieldData,
  EnvironmentVariablesFieldData,
  RuntimeArgsFieldData,
} from '@odh-dashboard/model-serving/shared/types/form-data';
import { isDashboardManagedHfTokenEnvVar } from '@odh-dashboard/model-serving/shared/hfTokenConstants';
import { VLLM_ADDITIONAL_ARGS } from '../const';
import type { LLMdContainer, LLMInferenceServiceKind, LLMdDeployment } from '../types';
import {
  LLMD_DEPLOYMENT_METHOD_KEY,
  SIMPLE_VLLM_DEPLOYMENT_METHOD_KEY,
} from '../wizardFields/deploymentMethodField';
import { isLLMd } from '../formUtils';

const CONNECTION_PATH_ANNOTATION = 'opendatahub.io/connection-path';

export const applyModelLocation = (
  llmdInferenceService: LLMInferenceServiceKind,
  modelLocationData: ModelLocationData,
  connectionSecretName?: string,
  createConnectionData?: CreateConnectionFieldData,
  dryRun?: boolean,
): LLMInferenceServiceKind => {
  const result = structuredClone(llmdInferenceService);
  const annotations = { ...result.metadata.annotations };
  result.metadata.annotations = annotations;
  const { type, connection, connectionTypeObject, fieldValues, additionalFields } =
    modelLocationData;
  const isPVC = type === ModelLocationType.PVC;
  const previousConnection =
    annotations[MetadataAnnotation.ConnectionName] ||
    llmdInferenceService.spec.template?.imagePullSecrets?.[0]?.name;
  const connectionName =
    connectionSecretName ?? connection ?? createConnectionData?.nameDesc?.k8sName.value;
  const sameConnection = !!previousConnection && previousConnection === connectionName;

  if (!dryRun && !isPVC && connectionName) {
    annotations[MetadataAnnotation.ConnectionName] = connectionName;
  } else {
    delete annotations[MetadataAnnotation.ConnectionName];
  }

  const { modelPath } = additionalFields;
  const previousModelPath = annotations[CONNECTION_PATH_ANNOTATION] ?? '';
  const isS3Connection =
    !isPVC &&
    connectionTypeObject &&
    isModelServingCompatible(connectionTypeObject, ModelServingCompatibleTypes.S3ObjectStorage);
  const preserveExistingModelPath =
    !isPVC &&
    sameConnection &&
    (!connectionTypeObject || (isS3Connection && modelPath === undefined));
  if (isS3Connection && modelPath) {
    annotations[CONNECTION_PATH_ANNOTATION] = modelPath;
  } else if (!preserveExistingModelPath) {
    delete annotations[CONNECTION_PATH_ANNOTATION];
  }

  // Direct inputs supply a location. Saved connections use the deployed URI or admission.
  const usesDirectUri =
    isPVC ||
    (type === ModelLocationType.NEW &&
      (!connectionTypeObject ||
        isModelServingCompatible(connectionTypeObject, ModelServingCompatibleTypes.URI)));
  const isOCIConnection =
    !isPVC &&
    connectionTypeObject &&
    isModelServingCompatible(connectionTypeObject, ModelServingCompatibleTypes.OCI);
  const directUri = usesDirectUri ? fieldValues.URI : undefined;
  const explicitUri = isOCIConnection ? additionalFields.modelUri : directUri;
  if (typeof explicitUri === 'string') {
    result.spec.model = { ...result.spec.model, uri: explicitUri.trim() };
  } else if (result.spec.model && !isPVC) {
    const changedConnection =
      (type === ModelLocationType.EXISTING || isS3Connection) && !sameConnection;
    const changedPath =
      isS3Connection && modelPath !== undefined && modelPath !== previousModelPath;
    if (changedConnection || changedPath) {
      // Clear the previous location so admission can resolve the new one.
      result.spec.model.uri = '';
    }
  }
  return result;
};

export const extractModelFormat = (): SupportedModelFormats | null => {
  return null;
};

export const extractModelType = (): ModelTypeFieldData => ({
  type: ServingRuntimeModelType.GENERATIVE,
});

/**
 * Helper function to ensure the main container exists and return a cloned service with the container
 */
export const structuredCloneWithMainContainer = (
  llmdInferenceService: LLMInferenceServiceKind,
): {
  result: LLMInferenceServiceKind;
  mainContainer: LLMdContainer;
} => {
  const result = structuredClone(llmdInferenceService);
  if (!result.spec.template) {
    result.spec.template = {
      containers: [],
    };
  }
  let mainContainer = result.spec.template.containers?.find(
    (container) => container.name === 'main',
  );
  if (!mainContainer) {
    mainContainer = {
      name: 'main',
    };
    result.spec.template.containers?.push(mainContainer);
  }
  return { result, mainContainer };
};

export const applyModelEnvVarsAndArgs = (
  llmdInferenceService: LLMInferenceServiceKind,
  modelEnvVars?: EnvironmentVariablesFieldData,
  modelArgs?: RuntimeArgsFieldData,
): LLMInferenceServiceKind => {
  const { result, mainContainer } = structuredCloneWithMainContainer(llmdInferenceService);
  if (!modelEnvVars?.enabled && !modelArgs?.enabled) {
    delete mainContainer.env;
    return result;
  }
  const envHolder: K8sEnvironmentVariable[] = [];
  if (modelEnvVars?.enabled) {
    envHolder.push(...mapEnvironmentVariablesToK8sEnv(modelEnvVars.variables));
  }
  if (modelArgs?.enabled) {
    const containerArgs = filterRuntimeArgsForContainer(modelArgs.args);
    if (containerArgs.length > 0) {
      envHolder.push({ name: VLLM_ADDITIONAL_ARGS, value: containerArgs.join(' ') });
    }
  }
  mainContainer.env = envHolder;
  return result;
};

export const extractRuntimeArgs = (
  llmdDeployment: LLMdDeployment,
): { enabled: boolean; args: string[] } | null => {
  const args = llmdDeployment.model.spec.template?.containers
    ?.find((container) => container.name === 'main')
    ?.env?.find((env) => env.name === VLLM_ADDITIONAL_ARGS)?.value;

  const argsArray = typeof args === 'string' ? args.split(' ') : [];
  return {
    enabled: argsArray.length > 0,
    args: argsArray,
  };
};

export const extractEnvironmentVariables = (
  llmdDeployment: LLMdDeployment,
): { enabled: boolean; variables: EnvironmentVariable[] } | null => {
  const envVars =
    llmdDeployment.model.spec.template?.containers
      ?.find((container) => container.name === 'main')
      ?.env?.filter(
        (env) => env.name !== VLLM_ADDITIONAL_ARGS && !isDashboardManagedHfTokenEnvVar(env),
      ) || [];
  return {
    enabled: envVars.length > 0,
    variables: envVars.map(mapK8sEnvToEnvironmentVariable),
  };
};

export const getModelLocationUri = (deployment: LLMInferenceServiceKind): string | undefined => {
  return deployment.spec.model?.uri;
};

export const hasNamedModelConfigReference = (
  baseRefs: LLMInferenceServiceKind['spec']['baseRefs'],
): boolean => baseRefs?.some((ref) => !!ref.name?.trim()) ?? false;

const extractAdditionalFields = (deployment: LLMInferenceServiceKind): Record<string, string> => {
  const additionalFields: Record<string, string> = {};
  const uri = getModelLocationUri(deployment) ?? '';

  const connectionType = getConnectionTypeFromUri(uri);
  const annotatedModelPath = deployment.metadata.annotations?.[CONNECTION_PATH_ANNOTATION];
  if (
    connectionType === ModelServingCompatibleTypes.S3ObjectStorage ||
    (!uri && annotatedModelPath)
  ) {
    additionalFields.modelPath = annotatedModelPath ?? '';
  }

  if (connectionType === ModelServingCompatibleTypes.OCI) {
    additionalFields.modelUri = uri;
  }

  return additionalFields;
};

export const extractModelLocationData = (deployment: {
  model: LLMInferenceServiceKind;
}): ModelLocationData => {
  const uri = getModelLocationUri(deployment.model);
  if (uri && isPVCUri(uri)) {
    return {
      type: ModelLocationType.PVC,
      fieldValues: { URI: uri },
      additionalFields: {
        pvcConnection: getPVCNameFromURI(uri),
      },
    };
  }

  const imagePullSecrets =
    deployment.model.spec.template?.imagePullSecrets?.length &&
    deployment.model.spec.template.imagePullSecrets.length > 0
      ? deployment.model.spec.template.imagePullSecrets[0]
      : undefined;

  const connectionName =
    deployment.model.metadata.annotations?.[MetadataAnnotation.ConnectionName] ||
    imagePullSecrets?.name;

  if (
    !deployment.model.spec.model &&
    !connectionName?.trim() &&
    !hasNamedModelConfigReference(deployment.model.spec.baseRefs)
  ) {
    throw new Error('No model location could be read from this deployment.');
  }

  const additionalFields = extractAdditionalFields(deployment.model);

  if (connectionName) {
    return {
      type: ModelLocationType.EXISTING,
      connection: connectionName,
      fieldValues:
        uri && getConnectionTypeFromUri(uri) === ModelServingCompatibleTypes.URI
          ? { URI: uri }
          : {},
      additionalFields,
    };
  }

  return {
    type: ModelLocationType.NEW,
    fieldValues: { URI: uri },
    additionalFields,
  };
};

export const getConnectionTypeFromUri = (uri: string): ModelServingCompatibleTypes => {
  const uriProtocol = uri.split('://')[0];
  switch (uriProtocol) {
    case 's3':
      return ModelServingCompatibleTypes.S3ObjectStorage;
    case 'oci':
      return ModelServingCompatibleTypes.OCI;
    default:
      return ModelServingCompatibleTypes.URI;
  }
};

export const applyK8sNameAndNamespace = (
  llmInferenceService: LLMInferenceServiceKind,
  k8sName?: string,
  namespace?: string,
): LLMInferenceServiceKind => {
  if (llmInferenceService.metadata.resourceVersion) {
    // If the resource already exists, we cannot change its name or namespace
    return llmInferenceService;
  }
  const result = structuredClone(llmInferenceService);
  result.metadata.name = k8sName ?? llmInferenceService.metadata.name;
  result.metadata.namespace = namespace ?? llmInferenceService.metadata.namespace;
  // The served model name defaults to the resource name; follow a rename unless it was set apart (e.g. in YAML)
  const { model } = result.spec;
  if (model && model.name === llmInferenceService.metadata.name) {
    model.name = result.metadata.name;
  }
  return result;
};

export const applyDisplayNameDesc = (
  inferenceService: LLMInferenceServiceKind,
  name?: string,
  description?: string,
): LLMInferenceServiceKind => {
  const result = structuredClone(inferenceService);
  result.metadata.annotations = {
    ...(result.metadata.annotations ?? {}),
    'openshift.io/display-name': name ?? inferenceService.metadata.name,
    'openshift.io/description': description ?? '',
  };
  if (!description || description === '') {
    delete result.metadata.annotations['openshift.io/description'];
  }

  return result;
};

export const applyDashboardResourceLabel = (
  inferenceService: LLMInferenceServiceKind,
): LLMInferenceServiceKind => {
  const result = structuredClone(inferenceService);
  result.metadata.labels = {
    ...(result.metadata.labels ?? {}),
    [KnownLabels.DASHBOARD_RESOURCE]: 'true',
  };
  return result;
};

export const applyTokenAuthentication = (
  llmdInferenceService: LLMInferenceServiceKind,
  tokenAuthentication?: { displayName: string; uuid: string; error?: string }[],
): LLMInferenceServiceKind => {
  const result = structuredClone(llmdInferenceService);
  const annotations = { ...result.metadata.annotations };
  if (!tokenAuthentication || tokenAuthentication.length === 0) {
    annotations['security.opendatahub.io/enable-auth'] = 'false';
  } else {
    delete annotations['security.opendatahub.io/enable-auth'];
  }
  result.metadata.annotations = annotations;
  return result;
};

//////// Deployment method field ////////

/**
 * For "LLMd" deployments, make sure there is at least a base `scheduler` object
 * For "simple vLLM deployment", clear any `scheduler` object
 */
export const applyDefaultScheduler = (
  llmInferenceService: LLMInferenceServiceKind,
  isLLMdSelected?: boolean,
): LLMInferenceServiceKind => {
  const result = structuredClone(llmInferenceService);

  const scheduler = result.spec.router?.scheduler;

  if (isLLMdSelected) {
    if (!scheduler) {
      result.spec.router = {
        ...result.spec.router,
        scheduler: {},
      };
    }
  } else if (result.spec.router?.scheduler) {
    delete result.spec.router.scheduler;
  }

  return result;
};

export const extractDeploymentMethodAlwaysLlmd = (): { method: string } => ({
  method: LLMD_DEPLOYMENT_METHOD_KEY,
});

export const extractDeploymentMethodvLLMOnMaaS = (
  llmdDeployment: LLMdDeployment,
): { method: string } => ({
  method: isLLMd(llmdDeployment) ? LLMD_DEPLOYMENT_METHOD_KEY : SIMPLE_VLLM_DEPLOYMENT_METHOD_KEY,
});
