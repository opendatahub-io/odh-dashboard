import React from 'react';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { CurrentProjectContext } from '@odh-dashboard/ui-core/context/CurrentProjectContext';
import { LocalQueuesContext } from '@odh-dashboard/ui-core/context/LocalQueuesContext';
import {
  computeLocalQueueNamesResult,
  useKueueConfiguration,
} from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import {
  HardwareProfileFormSection,
  MODEL_SERVING_VISIBILITY,
} from '@odh-dashboard/hardware-profiles/shared';
import type {
  UseHardwareProfileConfigResult,
  HardwarePodSpecOptionsState,
  PodSpecOptions,
} from '@odh-dashboard/hardware-profiles/shared';
import { SchedulingType, type HardwareProfileKind } from '@odh-dashboard/k8s-core';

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
  isHardwareProfileSupported = () => true,
  isHardwareProfilePreferred,
}) => {
  const { projects } = React.useContext(ProjectsContext);
  const { currentProject } = React.useContext(CurrentProjectContext);
  const { localQueues } = React.useContext(LocalQueuesContext);
  const { isKueueFeatureEnabled, isProjectKueueEnabled } = useKueueConfiguration(
    projects.find((item) => item.metadata.name === project),
  );
  const { selectedProfile, useExistingSettings } = hardwareProfileConfig.formData;
  const queueName =
    isKueueFeatureEnabled &&
    isProjectKueueEnabled &&
    !useExistingSettings &&
    selectedProfile?.spec.scheduling?.type === SchedulingType.QUEUE
      ? selectedProfile.spec.scheduling.kueue?.localQueueName
      : undefined;
  const queueDataMatchesProject =
    localQueues.data.length === 0 ||
    localQueues.data.some(({ metadata }) => metadata?.namespace === project);
  const localQueueNames = computeLocalQueueNamesResult({
    ...localQueues,
    data: localQueues.data.filter(({ metadata }) => metadata?.namespace === project),
    loaded:
      localQueues.loaded &&
      queueDataMatchesProject &&
      (!currentProject.metadata.name || currentProject.metadata.name === project),
  });
  const isLocalQueueMissing =
    queueName !== undefined &&
    localQueueNames.status === 'ready' &&
    !localQueueNames.names.has(queueName);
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
      isLocalQueueMissing={isLocalQueueMissing}
    />
  );
};
