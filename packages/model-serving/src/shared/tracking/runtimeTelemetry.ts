import type { K8sResourceCommon } from '@openshift/dynamic-plugin-sdk-utils';
import {
  getFastVersion,
  getServingRuntimeVersion,
  isUnsupportedResource,
} from '../../concepts/versions';

export type RuntimeResourceType = 'serving-runtime-template' | 'llm-inference-service-config';

export type RuntimeTelemetryProperties = {
  runtimeResourceType: RuntimeResourceType;
  supportStatus: 'supported' | 'unsupported';
  isFastRhaiisBuild: boolean;
  rhaiisVersion?: string;
};

const releaseVersion =
  /^v?\d+(?:\.\d+){1,3}(?:-[\da-z-]+(?:\.[\da-z-]+)*)?(?:\+[\da-z-]+(?:\.[\da-z-]+)*)?$/i;

export const getRhaiisVersion = (resource?: K8sResourceCommon): string | undefined => {
  const annotation = getServingRuntimeVersion(resource);
  const version = typeof annotation === 'string' ? annotation.trim() : undefined;
  return version && version.length <= 64 && releaseVersion.test(version) ? version : undefined;
};

export const getRuntimeTelemetry = (
  resource?: K8sResourceCommon,
): Partial<RuntimeTelemetryProperties> => {
  if (
    !resource?.metadata ||
    typeof resource.metadata !== 'object' ||
    typeof resource.metadata.name !== 'string' ||
    !resource.metadata.name.trim() ||
    typeof resource.apiVersion !== 'string' ||
    !resource.apiVersion.trim()
  ) {
    return {};
  }
  const runtimeResourceType =
    resource.kind === 'Template'
      ? 'serving-runtime-template'
      : resource.kind === 'LLMInferenceServiceConfig'
      ? 'llm-inference-service-config'
      : undefined;
  if (!runtimeResourceType) {
    return {};
  }

  const fastVersion = getFastVersion(resource);
  const rhaiisVersion = getRhaiisVersion(resource);
  return {
    runtimeResourceType,
    supportStatus: isUnsupportedResource(resource) ? 'unsupported' : 'supported',
    isFastRhaiisBuild: typeof fastVersion === 'string' && fastVersion.trim().length > 0,
    ...(rhaiisVersion && { rhaiisVersion }),
  };
};
