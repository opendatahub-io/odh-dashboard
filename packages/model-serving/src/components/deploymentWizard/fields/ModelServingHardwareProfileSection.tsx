import React from 'react';
import {
  HardwareProfileFormSection,
  MODEL_SERVING_VISIBILITY,
} from '@odh-dashboard/hardware-profiles/shared';
import type {
  UseHardwareProfileConfigResult,
  HardwarePodSpecOptionsState,
  PodSpecOptions,
} from '@odh-dashboard/hardware-profiles/shared';
import type { HardwareProfileKind } from '@odh-dashboard/k8s-core';

type ModelServingHardwareProfileSectionComponentProps = {
  hardwareProfileConfig: UseHardwareProfileConfigResult;
  project?: string;
  isEditing?: boolean;
  isHardwareProfileSupported?: (profile: HardwareProfileKind) => boolean;
  isHardwareProfilePreferred?: (profile: HardwareProfileKind) => boolean;
};

export const ModelServingHardwareProfileSection: React.FC<
  ModelServingHardwareProfileSectionComponentProps
> = ({
  hardwareProfileConfig,
  project,
  isEditing = false,
  isHardwareProfileSupported = () => false,
  isHardwareProfilePreferred,
}) => {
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
