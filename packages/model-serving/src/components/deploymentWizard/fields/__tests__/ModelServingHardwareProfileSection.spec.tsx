import React from 'react';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IdentifierResourceType, type HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { useHardwareProfilesByFeatureVisibility } from '@odh-dashboard/hardware-profiles/pages/useHardwareProfilesByFeatureVisibility';
import {
  getContainerResourcesFromHardwareProfile,
  type UseHardwareProfileConfigResult,
} from '@odh-dashboard/hardware-profiles/shared';
import { testHook } from '@odh-dashboard/jest-config/hooks';
import {
  ModelServingHardwareProfileSection,
  useModelServingHardwareProfilePredicates,
} from '../ModelServingHardwareProfileSection';
import { mockServingRuntimeTemplateK8sResource } from '../../../../__mocks__/mockServingRuntimeTemplateK8sResource';
import type { ModelServerOption } from '../ModelServerTemplateSelectField';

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

const RECOMMENDED_ACCELERATORS = 'opendatahub.io/recommended-accelerators';

const kserveSelection = (annotation?: string): ModelServerOption => {
  const template = mockServingRuntimeTemplateK8sResource({ name: 'vllm-runtime' });
  if (annotation !== undefined) {
    const runtime = template.objects[0];
    runtime.metadata.annotations = {
      ...runtime.metadata.annotations,
      [RECOMMENDED_ACCELERATORS]: annotation,
    };
  }
  return { name: 'vllm-runtime', template };
};

const llmdSelection = (annotation: string): ModelServerOption => ({
  name: 'llmd-config',
  template: {
    apiVersion: 'serving.kserve.io/v1alpha1',
    kind: 'LLMInferenceServiceConfig',
    metadata: { name: 'llmd-config', annotations: { [RECOMMENDED_ACCELERATORS]: annotation } },
  },
});

const profileWithAccelerator = (name: string, identifier: string): HardwareProfileKind =>
  mockHardwareProfile({
    name,
    displayName: name,
    identifiers: [
      {
        displayName: 'Accelerator',
        identifier,
        minCount: 1,
        maxCount: 2,
        defaultCount: 1,
        resourceType: IdentifierResourceType.ACCELERATOR,
      },
    ],
  });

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

  it('should label only NVIDIA profiles compatible for the NIM preferred accelerator', async () => {
    const user = userEvent.setup();
    render(
      <ModelServingHardwareProfileSection
        hardwareProfileConfig={hardwareProfileConfig}
        preferredAccelerator="nvidia.com/"
      />,
    );

    await user.click(screen.getByTestId('hardware-profile-select'));

    expect(screen.getByTestId('nvidia-profile')).toHaveTextContent('Compatible');
    expect(screen.getByTestId('cpu-profile')).not.toHaveTextContent('Compatible');
    expect(screen.getAllByText('Compatible')).toHaveLength(1);
  });

  it('should label only profiles recommended by the selected serving runtime compatible', async () => {
    const user = userEvent.setup();
    render(
      <ModelServingHardwareProfileSection
        hardwareProfileConfig={hardwareProfileConfig}
        modelServerSelection={kserveSelection('["nvidia.com/gpu"]')}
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

describe('useModelServingHardwareProfilePredicates', () => {
  const cpuProfile = mockHardwareProfile({ name: 'cpu-profile', displayName: 'CPU Profile' });
  const nvidiaProfile = profileWithAccelerator('nvidia-profile', 'nvidia.com/gpu');
  const amdProfile = profileWithAccelerator('amd-profile', 'amd.com/gpu');

  it('should return no predicates without a runtime or NIM accelerator', () => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)();
    expect(renderResult).hookToStrictEqual({
      isHardwareProfileSupported: undefined,
      isHardwareProfilePreferred: undefined,
    });
  });

  it('should support profiles matching the KServe runtime annotation without preferring them', () => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)(
      undefined,
      kserveSelection('["nvidia.com/gpu"]'),
    );
    const { isHardwareProfileSupported, isHardwareProfilePreferred } = renderResult.result.current;
    expect(isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(isHardwareProfileSupported?.(amdProfile)).toBe(false);
    expect(isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(isHardwareProfilePreferred).toBeUndefined();
  });

  it.each([
    ['without the annotation', undefined],
    ['with an invalid annotation', '["nvidia.com/gpu"'],
  ])('should return no supported predicate for a KServe runtime %s', (_case, annotation) => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)(
      undefined,
      kserveSelection(annotation),
    );
    expect(renderResult.result.current.isHardwareProfileSupported).toBeUndefined();
  });

  it('should support profiles matching the LLM-d config annotation', () => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)(
      undefined,
      llmdSelection('["amd.com/gpu"]'),
    );
    const { isHardwareProfileSupported } = renderResult.result.current;
    expect(isHardwareProfileSupported?.(amdProfile)).toBe(true);
    expect(isHardwareProfileSupported?.(nvidiaProfile)).toBe(false);
    expect(isHardwareProfileSupported?.(cpuProfile)).toBe(false);
  });

  it('should support and prefer only NVIDIA profiles for the NIM prefix', () => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)('nvidia.com/');
    const { isHardwareProfileSupported, isHardwareProfilePreferred } = renderResult.result.current;
    expect(isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(isHardwareProfileSupported?.(amdProfile)).toBe(false);
    expect(isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(isHardwareProfilePreferred?.(nvidiaProfile)).toBe(true);
    expect(isHardwareProfilePreferred?.(cpuProfile)).toBe(false);
  });

  it('should OR the NIM prefix with the runtime annotation for support but not preference', () => {
    const renderResult = testHook(useModelServingHardwareProfilePredicates)(
      'nvidia.com/',
      llmdSelection('["amd.com/gpu"]'),
    );
    const { isHardwareProfileSupported, isHardwareProfilePreferred } = renderResult.result.current;
    expect(isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(isHardwareProfileSupported?.(amdProfile)).toBe(true);
    expect(isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(isHardwareProfilePreferred?.(amdProfile)).toBe(false);
    expect(isHardwareProfilePreferred?.(nvidiaProfile)).toBe(true);
  });

  it('should keep stable predicates across rerenders with the same inputs', () => {
    const selection = kserveSelection('["nvidia.com/gpu"]');
    const renderResult = testHook(useModelServingHardwareProfilePredicates)(
      'nvidia.com/',
      selection,
    );
    renderResult.rerender('nvidia.com/', selection);
    expect(renderResult).hookToBeStable({
      isHardwareProfileSupported: true,
      isHardwareProfilePreferred: true,
    });
  });
});
