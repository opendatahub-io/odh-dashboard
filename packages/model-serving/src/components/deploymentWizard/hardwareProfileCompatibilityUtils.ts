import { getCompatibleIdentifiers } from '@odh-dashboard/k8s-core';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';
import type { ModelServerOption } from './fields/ModelServerTemplateSelectField';
import {
  getServingRuntimeFromTemplate,
  isTemplateKind,
} from '../../shared/utils/servingRuntimeUtils';

type HardwareProfilePredicate = (profile: HardwareProfileKind) => boolean;

/**
 * Reads the accelerators recommended by the selected model server.
 * - KServe: the template is an OpenShift Template wrapping a ServingRuntime.
 * - LLM-d: the template is the LLMInferenceServiceConfig itself.
 * No selection, no template, or a missing or invalid annotation yields no accelerators.
 */
export const getModelServerRecommendedAccelerators = (selection?: ModelServerOption): string[] => {
  const template = selection?.template;
  if (!template) {
    return [];
  }
  if (isTemplateKind(template)) {
    const servingRuntime = getServingRuntimeFromTemplate(template);
    return servingRuntime ? getCompatibleIdentifiers(servingRuntime) : [];
  }
  return template.metadata ? getCompatibleIdentifiers({ metadata: template.metadata }) : [];
};

/** True when any of the profile's identifiers exactly matches one of the accelerators. */
export const isHardwareProfileWithAnyIdentifier = (
  profile: HardwareProfileKind,
  accelerators: string[],
): boolean =>
  !!profile.spec.identifiers?.some(({ identifier }) => accelerators.includes(identifier));

/**
 * Combines the NIM preferred-accelerator predicate with the selected runtime's recommended
 * accelerators. Returns `undefined` when neither signal exists so the caller's default applies.
 */
export const getHardwareProfileSupportedPredicate = (
  isPreferredAcceleratorProfile: HardwareProfilePredicate | undefined,
  runtimeAccelerators: string[],
): HardwareProfilePredicate | undefined => {
  if (runtimeAccelerators.length === 0) {
    return isPreferredAcceleratorProfile;
  }
  return (profile) =>
    !!isPreferredAcceleratorProfile?.(profile) ||
    isHardwareProfileWithAnyIdentifier(profile, runtimeAccelerators);
};
