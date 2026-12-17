import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IdentifierResourceType, type HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { useHardwareProfilesByFeatureVisibility } from '@odh-dashboard/hardware-profiles/pages/useHardwareProfilesByFeatureVisibility';
import {
  getContainerResourcesFromHardwareProfile,
  isHardwareProfileWithAcceleratorPrefix,
  type UseHardwareProfileConfigResult,
} from '@odh-dashboard/hardware-profiles/shared';
import { ModelServingHardwareProfileSection } from '../ModelServingHardwareProfileSection';

jest.mock('@odh-dashboard/hardware-profiles/pages/useHardwareProfilesByFeatureVisibility', () => ({
  useHardwareProfilesByFeatureVisibility: jest.fn(),
}));

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: false }),
}));

jest.mock('@odh-dashboard/ui-core/hooks/useK8sWatchResourceList', () => ({
  __esModule: true,
  default: () => [[], true, undefined],
}));

describe('ModelServingHardwareProfileSection', () => {
  let cpuProfile: HardwareProfileKind;
  let nvidiaProfile: HardwareProfileKind;
  let hardwareProfileConfig: UseHardwareProfileConfigResult;

  beforeEach(() => {
    jest.clearAllMocks();
    cpuProfile = mockHardwareProfile({
      name: 'cpu-profile',
      displayName: 'CPU Profile',
      tolerations: [],
    });
    nvidiaProfile = mockHardwareProfile({
      name: 'nvidia-profile',
      displayName: 'NVIDIA Profile',
      identifiers: [
        ...(cpuProfile.spec.identifiers ?? []),
        {
          displayName: 'GPU',
          identifier: 'nvidia.com/gpu',
          minCount: 1,
          maxCount: 2,
          defaultCount: 1,
          resourceType: IdentifierResourceType.ACCELERATOR,
        },
      ],
    });
    jest.mocked(useHardwareProfilesByFeatureVisibility).mockReturnValue({
      globalProfiles: [[cpuProfile, nvidiaProfile], true, undefined],
      projectProfiles: [[], true, undefined],
    });
    hardwareProfileConfig = {
      formData: { useExistingSettings: false },
      existingBinding: {},
      excludeDRAProfiles: true,
      isFormDataValid: false,
      setFormData: jest.fn(),
      resetFormData: jest.fn(),
      profilesLoaded: true,
    };
  });

  it.each([false, true])(
    'should not label CPU or GPU profiles compatible without a predicate (isEditing: %s)',
    async (isEditing) => {
      const user = userEvent.setup();
      render(
        <ModelServingHardwareProfileSection
          hardwareProfileConfig={hardwareProfileConfig}
          isEditing={isEditing}
        />,
      );

      await user.click(screen.getByTestId('hardware-profile-select'));

      expect(screen.getByTestId('cpu-profile')).toBeVisible();
      expect(screen.getByTestId('nvidia-profile')).toBeVisible();
      expect(screen.queryByText('Compatible')).not.toBeInTheDocument();
    },
  );

  it('should label only NVIDIA profiles compatible when the NIM predicate is provided', async () => {
    const user = userEvent.setup();
    const isNvidiaProfile = (profile: HardwareProfileKind) =>
      isHardwareProfileWithAcceleratorPrefix(profile, 'nvidia.com/');
    render(
      <ModelServingHardwareProfileSection
        hardwareProfileConfig={hardwareProfileConfig}
        isHardwareProfileSupported={isNvidiaProfile}
        isHardwareProfilePreferred={isNvidiaProfile}
      />,
    );

    await user.click(screen.getByTestId('hardware-profile-select'));

    expect(screen.getByTestId('nvidia-profile')).toHaveTextContent('Compatible');
    expect(screen.getByTestId('cpu-profile')).not.toHaveTextContent('Compatible');
    expect(screen.getAllByText('Compatible')).toHaveLength(1);
  });

  it('should still select an unbadged profile and apply its resources', async () => {
    const user = userEvent.setup();
    render(<ModelServingHardwareProfileSection hardwareProfileConfig={hardwareProfileConfig} />);

    await user.click(screen.getByTestId('hardware-profile-select'));
    await user.click(within(screen.getByTestId('nvidia-profile')).getByRole('option'));

    expect(hardwareProfileConfig.setFormData).toHaveBeenCalledWith(
      'selectedProfile',
      nvidiaProfile,
    );
    expect(hardwareProfileConfig.setFormData).toHaveBeenCalledWith('useExistingSettings', false);
    expect(hardwareProfileConfig.setFormData).toHaveBeenCalledWith(
      'resources',
      getContainerResourcesFromHardwareProfile(nvidiaProfile),
    );
  });
});
