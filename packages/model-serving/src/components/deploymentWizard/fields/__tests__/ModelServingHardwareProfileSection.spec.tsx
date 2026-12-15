import React from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { SchedulingType, type LocalQueueKind } from '@odh-dashboard/k8s-core';
import { listLocalQueues } from '@odh-dashboard/k8s-core/api/localQueues';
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

  it('should pass isLocalQueueMissing to HardwareProfileFormSection', async () => {
    const queue: LocalQueueKind = {
      apiVersion: 'kueue.x-k8s.io/v1beta2',
      kind: 'LocalQueue',
      metadata: { name: 'existing', namespace: 'project' },
      spec: { clusterQueue: 'cluster-queue' },
    };
    jest.mocked(listLocalQueues).mockResolvedValue([queue]);
    const { rerender } = render(section('missing'));
    await waitFor(() =>
      expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
        expect.objectContaining({ isLocalQueueMissing: true }),
        expect.anything(),
      ),
    );
    let resolveLookup!: (queues: LocalQueueKind[]) => void;
    jest.mocked(listLocalQueues).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveLookup = resolve;
      }),
    );
    rerender(section('existing'));
    expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
      expect.objectContaining({ isLocalQueueMissing: false }),
      expect.anything(),
    );
    await act(async () => resolveLookup([queue]));
    await waitFor(() =>
      expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
        expect.objectContaining({ isLocalQueueMissing: false }),
        expect.anything(),
      ),
    );
  });

  it('should clear the missing-queue warning while a new lookup loads or fails', async () => {
    jest.mocked(listLocalQueues).mockResolvedValueOnce([]);
    const { rerender } = render(section('missing'));
    await waitFor(() =>
      expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
        expect.objectContaining({ isLocalQueueMissing: true }),
        expect.anything(),
      ),
    );
    let rejectLookup!: (error: Error) => void;
    jest.mocked(listLocalQueues).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectLookup = reject;
      }),
    );
    rerender(section('another-queue'));
    expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
      expect.objectContaining({ isLocalQueueMissing: false }),
      expect.anything(),
    );
    await act(async () => rejectLookup(new Error('Queue lookup failed')));
    expect(HardwareProfileFormSection).toHaveBeenLastCalledWith(
      expect.objectContaining({ isLocalQueueMissing: false }),
      expect.anything(),
    );
  });

  it('should skip validation when Kueue is disabled', () => {
    jest
      .mocked(useKueueConfiguration)
      .mockReturnValue({ ...enabled, isProjectKueueEnabled: false });
    render(section('missing'));
    expect(listLocalQueues).not.toHaveBeenCalled();
  });
});
