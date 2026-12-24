import React from 'react';
import { render } from '@testing-library/react';
import { SchedulingType, type LocalQueueKind } from '@odh-dashboard/k8s-core';
import { LocalQueuesContext } from '@odh-dashboard/ui-core/context/LocalQueuesContext';
import { CurrentProjectContext } from '@odh-dashboard/ui-core/context/CurrentProjectContext';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  useKueueConfiguration,
  KueueFilteringState,
} from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import {
  HardwareProfileFormSection,
  type UseHardwareProfileConfigResult,
} from '@odh-dashboard/hardware-profiles/shared';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { ModelServingHardwareProfileSection } from '../ModelServingHardwareProfileSection';

jest.mock('@odh-dashboard/hardware-profiles/shared', () => ({
  HardwareProfileFormSection: jest.fn(() => null),
  MODEL_SERVING_VISIBILITY: ['model-serving'],
}));
jest.mock('@odh-dashboard/hardware-profiles/shared/kueueUtils', () => ({
  ...jest.requireActual('@odh-dashboard/hardware-profiles/shared/kueueUtils'),
  useKueueConfiguration: jest.fn(),
}));

const enabled = {
  isKueueFeatureEnabled: true,
  isProjectKueueEnabled: true,
  isKueueDisabled: false,
  kueueFilteringState: KueueFilteringState.ONLY_KUEUE_PROFILES,
};
const sectionView = (
  queue: string,
  localQueues: { data: LocalQueueKind[]; loaded: boolean; error?: Error },
  project = 'project',
  currentProject = project,
) => {
  const config: UseHardwareProfileConfigResult = {
    formData: {
      selectedProfile: mockHardwareProfile({
        schedulingType: SchedulingType.QUEUE,
        localQueueName: queue,
      }),
      useExistingSettings: false,
    },
    existingBinding: {},
    excludeDRAProfiles: false,
    isFormDataValid: true,
    setFormData: jest.fn(),
    resetFormData: jest.fn(),
    profilesLoaded: true,
  };
  return (
    <CurrentProjectContext.Provider
      value={{ currentProject: mockProjectK8sResource({ k8sName: currentProject }) }}
    >
      <LocalQueuesContext.Provider
        value={{ localQueues: { ...localQueues, refresh: async () => localQueues.data } }}
      >
        <ModelServingHardwareProfileSection project={project} hardwareProfileConfig={config} />
      </LocalQueuesContext.Provider>
    </CurrentProjectContext.Provider>
  );
};

const expectQueueMissing = (isLocalQueueMissing: boolean) =>
  expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
    expect.objectContaining({ isLocalQueueMissing }),
    expect.anything(),
  );

const localQueue = (name: string, clusterQueue = '', namespace = 'project'): LocalQueueKind => ({
  apiVersion: 'kueue.x-k8s.io/v1beta2',
  kind: 'LocalQueue',
  metadata: { name, namespace },
  spec: { clusterQueue },
});

describe('ModelServingHardwareProfileSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKueueConfiguration).mockReturnValue(enabled);
  });

  it('should detect missing and existing LocalQueues from the loaded project data', () => {
    const queue = localQueue('existing', 'cluster-queue');
    const { rerender } = render(sectionView('missing', { data: [queue], loaded: true }));
    expectQueueMissing(true);
    rerender(sectionView('existing', { data: [queue], loaded: true }));
    expectQueueMissing(false);
  });

  it('should suppress the warning while LocalQueue data is loading or unavailable', () => {
    const { rerender } = render(sectionView('missing', { data: [], loaded: false }));
    expectQueueMissing(false);
    rerender(sectionView('missing', { data: [], loaded: true, error: new Error('lookup failed') }));
    expectQueueMissing(false);
  });

  it('should not flag an existing LocalQueue without a ClusterQueue', () => {
    render(sectionView('existing', { data: [localQueue('existing')], loaded: true }));
    expectQueueMissing(false);
  });

  it('should skip validation when Kueue is disabled', () => {
    jest
      .mocked(useKueueConfiguration)
      .mockReturnValue({ ...enabled, isProjectKueueEnabled: false });
    render(sectionView('missing', { data: [], loaded: true }));
    expectQueueMissing(false);
  });

  it('should not use the previous project queue set during a project switch', () => {
    const queueA = localQueue('queue-a', '', 'project-a');
    const queueB = localQueue('queue-b', '', 'project-b');
    const { rerender } = render(
      sectionView('queue-a', { data: [queueA], loaded: true }, 'project-a'),
    );
    expectQueueMissing(false);
    rerender(sectionView('queue-b', { data: [queueA], loaded: true }, 'project-b', 'project-a'));
    expectQueueMissing(false);
    rerender(sectionView('queue-b', { data: [], loaded: false }, 'project-b'));
    expectQueueMissing(false);
    rerender(sectionView('queue-b', { data: [queueA], loaded: true }, 'project-b'));
    expectQueueMissing(false);
    const queueC = localQueue('queue-c', '', 'project-b');
    rerender(sectionView('queue-b', { data: [queueC], loaded: true }, 'project-b'));
    expectQueueMissing(true);
    rerender(sectionView('queue-b', { data: [queueB], loaded: true }, 'project-b'));
    expectQueueMissing(false);
  });
});
