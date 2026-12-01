import {
  KnownLabels,
  MetadataAnnotation,
  SupportedModelFormats,
  getModelServingCompatibility,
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

export const applyModelLocation = (
  llmdInferenceService: LLMInferenceServiceKind,
  modelLocationData: ModelLocationData,
  connectionSecretName?: string,
  createConnectionData?: CreateConnectionFieldData,
  dryRun?: boolean,
): LLMInferenceServiceKind => {
  const result = structuredClone(llmdInferenceService);
  const compatibleTypes = getModelServingCompatibility(
    modelLocationData.connectionTypeObject ?? [],
  );
  const isS3 = compatibleTypes.includes(ModelServingCompatibleTypes.S3ObjectStorage);
  const isOCI = compatibleTypes.includes(ModelServingCompatibleTypes.OCI);
  const isURI = compatibleTypes.includes(ModelServingCompatibleTypes.URI);
  result.metadata.annotations = {
    ...result.metadata.annotations,
  };

  if (!dryRun) {
    // Only add the connection name in the actual request (dry run will fail if the connection doesn't exist yet)
    result.metadata.annotations[MetadataAnnotation.ConnectionName] =
      connectionSecretName ?? createConnectionData?.nameDesc?.k8sName.value ?? '';
  } else {
    // Remove the connection name in the dry run or it will conflict during updates
    delete result.metadata.annotations[MetadataAnnotation.ConnectionName];
  }
  // Adds path annotation for S3
  if (modelLocationData.additionalFields.modelPath && isS3) {
    result.metadata.annotations['opendatahub.io/connection-path'] =
      modelLocationData.additionalFields.modelPath;
  } else {
    delete result.metadata.annotations['opendatahub.io/connection-path'];
  }
  // Adds uri for OCI
  if (modelLocationData.additionalFields.modelUri && isOCI) {
    result.spec.model = {
      ...result.spec.model,
      uri: modelLocationData.additionalFields.modelUri,
    };
  }
  // Match the wizard's OCI precedence for dual-protocol types. URI connections still
  // need spec.model.uri even though the value also lives in the connection Secret.
  if (isURI && !isOCI) {
    const { modelUri, deployedModelUri } = modelLocationData.additionalFields;
    const uriValue = deployedModelUri ?? modelLocationData.fieldValues.URI ?? modelUri;
    if (uriValue != null || modelLocationData.type === ModelLocationType.EXISTING) {
      result.spec.model = {
        ...result.spec.model,
        uri: deployedModelUri ?? String(uriValue ?? '').trim(),
      };
    }
  }
  const previousConnection =
    llmdInferenceService.metadata.annotations?.[MetadataAnnotation.ConnectionName];
  const selectedConnection = modelLocationData.connection;
  const switchedConnection =
    previousConnection && selectedConnection && previousConnection !== selectedConnection;
  const storedUri = result.spec.model.uri;
  if (isS3 && !isOCI && !isURI && (storedUri || switchedConnection)) {
    const storedLocation = !switchedConnection
      ? /^s3:\/\/([^/]+)(?:\/(.*))?$/.exec(storedUri)
      : null;
    const [, storedBucket, storedPath] = storedLocation ?? [];
    const bucket = modelLocationData.fieldValues.AWS_S3_BUCKET ?? storedBucket;
    const path = modelLocationData.additionalFields.modelPath?.replace(/^\/+/, '') ?? storedPath;
    const uri = typeof bucket === 'string' && bucket && path ? `s3://${bucket}/${path}` : '';
    if ((!storedLocation || uri) && uri !== storedUri) {
      result.spec.model = { ...result.spec.model, uri };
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
  return deployment.spec.model.uri;
};

const extractAdditionalFields = (
  deployment: LLMInferenceServiceKind,
): ModelLocationData['additionalFields'] => {
  const additionalFields: ModelLocationData['additionalFields'] = {};
  const { model } = deployment.spec;

  const connectionType = getConnectionTypeFromUri(model.uri);
  if (connectionType === ModelServingCompatibleTypes.S3ObjectStorage) {
    additionalFields.modelPath =
      deployment.metadata.annotations?.['opendatahub.io/connection-path'] || '';
  }

  if (
    connectionType === ModelServingCompatibleTypes.OCI ||
    connectionType === ModelServingCompatibleTypes.URI
  ) {
    additionalFields.modelUri = model.uri || '';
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

  const additionalFields = extractAdditionalFields(deployment.model);

  if (connectionName) {
    return {
      type: ModelLocationType.EXISTING,
      connection: connectionName,
      fieldValues: {},
      additionalFields: {
        ...additionalFields,
        ...(uri && { deployedModelUri: uri }),
      },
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
  if (result.spec.model.name === llmInferenceService.metadata.name) {
    result.spec.model.name = result.metadata.name;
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
