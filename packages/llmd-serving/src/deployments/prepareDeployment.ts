import { getConnectionProtocolType } from '@odh-dashboard/k8s-core';
import type { PrepareDeployment } from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import { isPVCUri } from '@odh-dashboard/model-serving/shared';
import { ModelLocationType } from '@odh-dashboard/model-serving/shared/types/form-data';
import { getModelLocationConnectionName, getModelLocationUri } from './model';
import { assertLLMdModelLocationShape, assertLLMdModelSource } from './validateModelLocation';
import { isLLMInferenceService, type LLMdDeployment } from '../types';

const getOciRegistry = (uri?: string): string | undefined => {
  if (!uri) {
    return undefined;
  }
  try {
    const { protocol, username, password, pathname, host } = new URL(uri);
    return protocol === 'oci:' && !username && !password && pathname.length > 1 && host
      ? host.toLowerCase()
      : undefined;
  } catch {
    return undefined;
  }
};

export const prepareLLMdDeployment: PrepareDeployment<LLMdDeployment> = ({
  model,
  existingDeployment,
  yamlSource,
  formLocation,
  formConnectionName,
  saveConnection,
}) => {
  if (!isLLMInferenceService(model)) {
    throw new Error('LLMInferenceService is required');
  }
  assertLLMdModelLocationShape(model);

  const submittedUri = getModelLocationUri(model);
  const existingConnectionName =
    existingDeployment && getModelLocationConnectionName(existingDeployment.model);
  if (submittedUri && isPVCUri(submittedUri)) {
    if (existingConnectionName) {
      // Admission can clear the submitted URI during cleanup of the previous connection.
      throw new Error(
        'This deployment uses a model connection and cannot be saved with a direct PVC location. Create a new deployment to use the PVC directly.',
      );
    }
    return {};
  }

  const submittedConnectionName = getModelLocationConnectionName(model);
  const modelAtEntry = yamlSource?.modelAtEntry;
  const connectionAtEntry = modelAtEntry && getModelLocationConnectionName(modelAtEntry);
  const uriAtEntry = modelAtEntry && getModelLocationUri(modelAtEntry);
  const submittedRegistry = getOciRegistry(submittedUri);
  const formRegistry = formLocation?.fieldValues.OCI_HOST;
  const canReuseOciCredentials =
    !saveConnection &&
    !formConnectionName &&
    formLocation?.type === ModelLocationType.NEW &&
    !formLocation.connection &&
    !!formLocation.connectionTypeObject &&
    getConnectionProtocolType(formLocation.connectionTypeObject) === 'oci' &&
    !!submittedRegistry &&
    typeof formRegistry === 'string' &&
    submittedRegistry === formRegistry.trim().toLowerCase() &&
    submittedRegistry === getOciRegistry(uriAtEntry);

  // A preset can supply the model location when YAML has no explicit URI.
  const hasSubmittedUri = !!submittedUri?.trim();
  const baseRefsAtEntry = modelAtEntry?.spec.baseRefs;
  const submittedBaseRefs = model.spec.baseRefs;
  const baseRefsChanged =
    baseRefsAtEntry?.length !== submittedBaseRefs?.length ||
    baseRefsAtEntry?.some(({ name }, index) => name !== submittedBaseRefs?.[index]?.name);
  const yamlModelSourceChanged = submittedConnectionName
    ? submittedConnectionName !== formConnectionName
    : (submittedUri !== uriAtEntry && !canReuseOciCredentials) ||
      (!hasSubmittedUri && baseRefsChanged);
  const useYamlConnection =
    !!yamlSource &&
    (!modelAtEntry || submittedConnectionName !== connectionAtEntry || yamlModelSourceChanged);

  const hasDirectFormUri =
    hasSubmittedUri &&
    !submittedConnectionName &&
    !formConnectionName &&
    formLocation?.type === ModelLocationType.NEW &&
    !formLocation.connection &&
    !formLocation.connectionTypeObject &&
    typeof formLocation.fieldValues.URI === 'string' &&
    !!formLocation.fieldValues.URI.trim();
  const useFormConnection = !useYamlConnection && !hasDirectFormUri;
  if (!useFormConnection && !submittedConnectionName && existingConnectionName && hasSubmittedUri) {
    throw new Error(
      'This deployment uses a model connection and cannot be saved with a direct model URI. Keep a model connection or create a new deployment to use the URI directly.',
    );
  }
  const willCreateConnection =
    formLocation?.type === ModelLocationType.NEW &&
    Object.keys(formLocation.fieldValues).length > 0;
  assertLLMdModelSource(
    model,
    !!submittedConnectionName ||
      (useFormConnection && (!!formConnectionName || willCreateConnection)),
  );
  return useFormConnection ? undefined : { connectionName: submittedConnectionName };
};
