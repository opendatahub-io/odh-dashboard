import React from 'react';
import { render } from '@testing-library/react';
import { IdentifierResourceType, type HardwareProfileKind } from '@odh-dashboard/k8s-core';
import { mockHardwareProfile } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { ModelDeploymentStepContent } from '../ModelDeploymentStep';
import { ModelServingHardwareProfileSection } from '../../fields/ModelServingHardwareProfileSection';
import { mockDeploymentWizardState } from '../../../../__tests__/mockUtils';
import { mockServingRuntimeTemplateK8sResource } from '../../../../__mocks__/mockServingRuntimeTemplateK8sResource';
import type { ModelServerOption } from '../../fields/ModelServerTemplateSelectField';

jest.mock('../../fields/ModelServingHardwareProfileSection', () => ({
  ModelServingHardwareProfileSection: jest.fn(() => null),
}));
jest.mock('../../fields/ProjectSection', () => ({ __esModule: true, default: () => null }));
jest.mock('../../fields/GenericFieldRenderer', () => ({ GenericFieldRenderer: () => null }));
jest.mock('../../fields/NumReplicasField', () => ({ NumReplicasField: () => null }));
jest.mock('@odh-dashboard/ui-core/components/K8sNameDescriptionField', () => ({
  __esModule: true,
  default: () => null,
}));

const RECOMMENDED_ACCELERATORS = 'opendatahub.io/recommended-accelerators';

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

type SectionPredicates = {
  isHardwareProfileSupported?: (profile: HardwareProfileKind) => boolean;
  isHardwareProfilePreferred?: (profile: HardwareProfileKind) => boolean;
};

const renderStep = ({
  selection,
  preferredAccelerator,
}: {
  selection?: ModelServerOption;
  preferredAccelerator?: string;
}): SectionPredicates => {
  const wizardState = mockDeploymentWizardState({
    computedOverrides: preferredAccelerator ? { hardwareProfile: { preferredAccelerator } } : {},
  });
  wizardState.state.modelServer = { data: { selection } };
  render(<ModelDeploymentStepContent wizardState={wizardState} projectName="test-project" />);
  const { calls } = jest.mocked(ModelServingHardwareProfileSection).mock;
  return calls[calls.length - 1][0];
};

describe('ModelDeploymentStepContent', () => {
  const cpuProfile = mockHardwareProfile({ name: 'cpu-profile', displayName: 'CPU Profile' });
  const nvidiaProfile = profileWithAccelerator('nvidia-profile', 'nvidia.com/gpu');
  const amdProfile = profileWithAccelerator('amd-profile', 'amd.com/gpu');

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should pass no predicates without a runtime or NIM accelerator', () => {
    const props = renderStep({});
    expect(props.isHardwareProfileSupported).toBeUndefined();
    expect(props.isHardwareProfilePreferred).toBeUndefined();
  });

  it('should support profiles matching the KServe runtime annotation without preferring them', () => {
    const props = renderStep({ selection: kserveSelection('["nvidia.com/gpu"]') });
    expect(props.isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(props.isHardwareProfileSupported?.(amdProfile)).toBe(false);
    expect(props.isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(props.isHardwareProfilePreferred).toBeUndefined();
  });

  it('should pass no predicates for a KServe runtime without the annotation', () => {
    const props = renderStep({ selection: kserveSelection() });
    expect(props.isHardwareProfileSupported).toBeUndefined();
  });

  it('should pass no predicates for a KServe runtime with an invalid annotation', () => {
    const props = renderStep({ selection: kserveSelection('["nvidia.com/gpu"') });
    expect(props.isHardwareProfileSupported).toBeUndefined();
  });

  it('should support profiles matching the LLM-d config annotation', () => {
    const props = renderStep({ selection: llmdSelection('["amd.com/gpu"]') });
    expect(props.isHardwareProfileSupported?.(amdProfile)).toBe(true);
    expect(props.isHardwareProfileSupported?.(nvidiaProfile)).toBe(false);
    expect(props.isHardwareProfileSupported?.(cpuProfile)).toBe(false);
  });

  it('should keep badging and preferring only NVIDIA profiles for the NIM prefix', () => {
    const props = renderStep({ preferredAccelerator: 'nvidia.com/' });
    expect(props.isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(props.isHardwareProfileSupported?.(amdProfile)).toBe(false);
    expect(props.isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(props.isHardwareProfilePreferred?.(nvidiaProfile)).toBe(true);
    expect(props.isHardwareProfilePreferred?.(cpuProfile)).toBe(false);
  });

  it('should OR the NIM prefix with the runtime annotation for support but not preference', () => {
    const props = renderStep({
      preferredAccelerator: 'nvidia.com/',
      selection: llmdSelection('["amd.com/gpu"]'),
    });
    expect(props.isHardwareProfileSupported?.(nvidiaProfile)).toBe(true);
    expect(props.isHardwareProfileSupported?.(amdProfile)).toBe(true);
    expect(props.isHardwareProfileSupported?.(cpuProfile)).toBe(false);
    expect(props.isHardwareProfilePreferred?.(amdProfile)).toBe(false);
    expect(props.isHardwareProfilePreferred?.(nvidiaProfile)).toBe(true);
  });
});
