import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { SchedulingType, type LocalQueueKind } from '@odh-dashboard/k8s-core';
import { listLocalQueues } from '@odh-dashboard/k8s-core/api/localQueues';
import {
  useKueueConfiguration,
  KueueFilteringState,
} from '@odh-dashboard/hardware-profiles/shared/kueueUtils';
import type { UseHardwareProfileConfigResult } from '@odh-dashboard/hardware-profiles/shared';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { ModelServingHardwareProfileSection } from '../ModelServingHardwareProfileSection';

jest.mock('@odh-dashboard/hardware-profiles/shared', () => ({
  HardwareProfileFormSection: () => null,
  MODEL_SERVING_VISIBILITY: ['model-serving'],
}));
jest.mock('@odh-dashboard/hardware-profiles/shared/kueueUtils', () => ({
  ...jest.requireActual('@odh-dashboard/hardware-profiles/shared/kueueUtils'),
  useKueueConfiguration: jest.fn(),
}));
jest.mock('@odh-dashboard/k8s-core/api/localQueues', () => ({ listLocalQueues: jest.fn() }));

const enabled = {
  isKueueFeatureEnabled: true,
  isProjectKueueEnabled: true,
  isKueueDisabled: false,
  kueueFilteringState: KueueFilteringState.ONLY_KUEUE_PROFILES,
};
const section = (queue: string) => {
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
  return <ModelServingHardwareProfileSection project="project" hardwareProfileConfig={config} />;
};

describe('ModelServingHardwareProfileSection', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(useKueueConfiguration).mockReturnValue(enabled);
  });

  it('should show the missing queue copy and react to profile changes', async () => {
    const queue: LocalQueueKind = {
      apiVersion: 'kueue.x-k8s.io/v1beta2',
      kind: 'LocalQueue',
      metadata: { name: 'existing', namespace: 'project' },
      spec: { clusterQueue: 'cluster-queue' },
    };
    jest.mocked(listLocalQueues).mockResolvedValue([queue]);
    const { rerender } = render(section('missing'));
    expect(screen.queryByTestId('model-local-queue-missing')).not.toBeInTheDocument();
    expect(await screen.findByTestId('model-local-queue-missing')).toHaveTextContent(
      'The selected hardware profile references a local queue (missing) that does not exist in this project and might prevent the model deployment from starting. Select a different hardware profile.',
    );
    rerender(section('existing'));
    await waitFor(() =>
      expect(screen.queryByTestId('model-local-queue-missing')).not.toBeInTheDocument(),
    );
    rerender(section('missing'));
    expect(await screen.findByTestId('model-local-queue-missing')).toHaveTextContent(
      'Local queue missing does not exist',
    );
  });

  it('should not claim a queue is missing when access is denied', async () => {
    jest.mocked(listLocalQueues).mockRejectedValue(new Error('Forbidden'));
    render(section('missing'));
    await waitFor(() => expect(listLocalQueues).toHaveBeenCalledWith('project'));
    expect(screen.queryByTestId('model-local-queue-missing')).not.toBeInTheDocument();
  });

  it.each(['isKueueFeatureEnabled', 'isProjectKueueEnabled'] as const)(
    'should skip validation when %s is false',
    (flag) => {
      jest.mocked(useKueueConfiguration).mockReturnValue({ ...enabled, [flag]: false });
      render(section('missing'));
      expect(listLocalQueues).not.toHaveBeenCalled();
      expect(screen.queryByTestId('model-local-queue-missing')).not.toBeInTheDocument();
    },
  );
});
