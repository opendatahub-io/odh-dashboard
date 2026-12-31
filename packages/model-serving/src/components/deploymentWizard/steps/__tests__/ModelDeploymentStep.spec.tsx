import React from 'react';
import { render } from '@testing-library/react';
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

const renderStep = ({
  selection,
  preferredAccelerator,
}: {
  selection?: ModelServerOption;
  preferredAccelerator?: string;
}) => {
  const wizardState = mockDeploymentWizardState({
    computedOverrides: preferredAccelerator ? { hardwareProfile: { preferredAccelerator } } : {},
  });
  wizardState.state.modelServer = { data: { selection } };
  render(<ModelDeploymentStepContent wizardState={wizardState} projectName="test-project" />);
  const { calls } = jest.mocked(ModelServingHardwareProfileSection).mock;
  return calls[calls.length - 1][0];
};

describe('ModelDeploymentStepContent', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should pass no accelerator or model server to the hardware profile section by default', () => {
    const props = renderStep({});
    expect(props.preferredAccelerator).toBeUndefined();
    expect(props.modelServerSelection).toBeUndefined();
  });

  it('should pass the preferred accelerator and model server selection to the hardware profile section', () => {
    const selection: ModelServerOption = {
      name: 'vllm-runtime',
      template: mockServingRuntimeTemplateK8sResource({ name: 'vllm-runtime' }),
    };
    const props = renderStep({ selection, preferredAccelerator: 'nvidia.com/' });
    expect(props.preferredAccelerator).toBe('nvidia.com/');
    expect(props.modelServerSelection).toBe(selection);
  });
});
