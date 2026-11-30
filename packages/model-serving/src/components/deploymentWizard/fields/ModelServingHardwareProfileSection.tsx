import React from 'react';
import { Alert, Stack, StackItem } from '@patternfly/react-core';
import { ProjectsContext } from '@odh-dashboard/ui-core/context/ProjectsContext';
import { useKueueConfiguration } from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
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
import useClusterQueueFromLocalQueue from '../../../shared/kueue/useClusterQueueFromLocalQueue';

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
  const { clusterQueueName, loaded, error } = useClusterQueueFromLocalQueue(queueName, project);
  const isLocalQueueMissing = Boolean(queueName && loaded && !error && !clusterQueueName);
  const localQueueMissingMessage = `The selected hardware profile references a local queue (${
    queueName ?? ''
  }) that does not exist in this project and might prevent the model deployment from starting. Select a different hardware profile.`;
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
    <Stack hasGutter>
      <StackItem>
        <HardwareProfileFormSection
          project={project}
          podSpecOptionsState={podSpecOptionsState}
          isEditing={isEditing}
          isHardwareProfileSupported={isHardwareProfileSupported}
          isHardwareProfilePreferred={isHardwareProfilePreferred}
          visibleIn={MODEL_SERVING_VISIBILITY}
          isLocalQueueMissing={isLocalQueueMissing}
          localQueueMissingMessage={localQueueMissingMessage}
        />
      </StackItem>
      {isLocalQueueMissing && (
        <StackItem>
          <Alert
            isInline
            variant="warning"
            title="Invalid hardware profile"
            data-testid="model-local-queue-missing"
          >
            {localQueueMissingMessage}
          </Alert>
        </StackItem>
      )}
    </Stack>
  );
};
