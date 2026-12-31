import React from 'react';
import {
  HardwareProfileFormSection,
  isHardwareProfileWithAcceleratorPrefix,
  MODEL_SERVING_VISIBILITY,
} from '@odh-dashboard/hardware-profiles/shared';
import type {
  UseHardwareProfileConfigResult,
  HardwarePodSpecOptionsState,
  PodSpecOptions,
} from '@odh-dashboard/hardware-profiles/shared';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';
import type { ModelServerOption } from './ModelServerTemplateSelectField';
import {
  getHardwareProfileSupportedPredicate,
  getModelServerRecommendedAccelerators,
} from '../hardwareProfileCompatibilityUtils';

type HardwareProfilePredicate = (profile: HardwareProfileKind) => boolean;

type ModelServingHardwareProfilePredicates = {
  isHardwareProfileSupported?: HardwareProfilePredicate;
  isHardwareProfilePreferred?: HardwareProfilePredicate;
};

/**
 * Builds the hardware profile badge and preference predicates.
 * - Preferred: profiles with the preferred accelerator prefix (NIM only).
 * - Supported: preferred profiles, or profiles matching the selected model server's
 *   recommended accelerators. Preference stays NIM-only so hardware profile and runtime
 *   auto-selection can't feed each other.
 * Either predicate is `undefined` when it has no signal.
 */
export const useModelServingHardwareProfilePredicates = (
  preferredAccelerator?: string,
  modelServerSelection?: ModelServerOption,
): ModelServingHardwareProfilePredicates => {
  const isHardwareProfilePreferred = React.useMemo(
    (): HardwareProfilePredicate | undefined =>
      preferredAccelerator
        ? (profile) => isHardwareProfileWithAcceleratorPrefix(profile, preferredAccelerator)
        : undefined,
    [preferredAccelerator],
  );

  const isHardwareProfileSupported = React.useMemo(
    () =>
      getHardwareProfileSupportedPredicate(
        isHardwareProfilePreferred,
        getModelServerRecommendedAccelerators(modelServerSelection),
      ),
    [isHardwareProfilePreferred, modelServerSelection],
  );

  return { isHardwareProfileSupported, isHardwareProfilePreferred };
};

type ModelServingHardwareProfileSectionComponentProps = {
  hardwareProfileConfig: UseHardwareProfileConfigResult;
  project?: string;
  isEditing?: boolean;
  preferredAccelerator?: string;
  modelServerSelection?: ModelServerOption;
};

export const ModelServingHardwareProfileSection: React.FC<
  ModelServingHardwareProfileSectionComponentProps
> = ({
  hardwareProfileConfig,
  project,
  isEditing = false,
  preferredAccelerator,
  modelServerSelection,
}) => {
  const { isHardwareProfileSupported = () => false, isHardwareProfilePreferred } =
    useModelServingHardwareProfilePredicates(preferredAccelerator, modelServerSelection);

  const podSpecOptionsState: HardwarePodSpecOptionsState<PodSpecOptions> = React.useMemo(
    () => ({
      hardwareProfile: hardwareProfileConfig,
      podSpecOptions: {
        resources: hardwareProfileConfig.formData.resources,
        tolerations: undefined,
        nodeSelector: undefined,
      },
    }),
    [hardwareProfileConfig],
  );

  return (
    <HardwareProfileFormSection
      project={project}
      podSpecOptionsState={podSpecOptionsState}
      isEditing={isEditing}
      isHardwareProfileSupported={isHardwareProfileSupported}
      isHardwareProfilePreferred={isHardwareProfilePreferred}
      visibleIn={MODEL_SERVING_VISIBILITY}
    />
  );
};
