import React from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DeploymentWizardViewModeToggle } from '../DeploymentWizardViewModeToggle';

jest.mock('@openshift/dynamic-plugin-sdk', () => ({
  useFeatureFlag: jest.fn(() => [true]),
}));

const mockMark = jest.fn();
jest.mock('../../DeploymentWizardTrackingContext', () => ({
  useDeploymentWizardTracking: () => ({ yamlUsage: { mark: mockMark } }),
}));

const renderToggle = (
  props: Partial<React.ComponentProps<typeof DeploymentWizardViewModeToggle>> = {},
) => {
  const switchToForm = jest.fn();
  const switchToYaml = jest.fn();
  render(
    <DeploymentWizardViewModeToggle
      isYamlEmpty={false}
      viewMode="form"
      switchToForm={switchToForm}
      switchToYaml={switchToYaml}
      yamlErrors={[]}
      canUpdateFormFromYaml
      isSwitchToFormLoading={false}
      isSwitchToYamlLoading={false}
      {...props}
    />,
  );
  return { switchToForm, switchToYaml };
};

describe('DeploymentWizardViewModeToggle YAML usage tracking', () => {
  beforeEach(() => jest.clearAllMocks());

  it('should mark YAML as opened when switching to it from the form', async () => {
    const { switchToYaml } = renderToggle({ viewMode: 'form' });

    await userEvent.click(screen.getByRole('button', { name: 'YAML' }));

    expect(mockMark).toHaveBeenCalledWith('yamlOpened');
    expect(switchToYaml).toHaveBeenCalledTimes(1);
  });

  it('should not mark anything when applying YAML to the form', async () => {
    const { switchToForm } = renderToggle({ viewMode: 'yaml-edit' });

    await userEvent.click(screen.getByRole('button', { name: 'Form' }));

    expect(switchToForm).toHaveBeenCalledWith(true);
    expect(mockMark).not.toHaveBeenCalled();
  });

  it('should mark a revert when choosing the saved form inputs over YAML with errors', async () => {
    const { switchToForm } = renderToggle({
      viewMode: 'yaml-edit',
      yamlErrors: [new Error('bad yaml')],
    });

    await userEvent.click(screen.getByRole('button', { name: 'Form' }));
    await userEvent.click(screen.getByTestId('use-saved-form-inputs'));

    expect(mockMark).toHaveBeenCalledWith('yamlReverted');
    expect(switchToForm).toHaveBeenCalledWith(false);
  });

  it('should not mark a revert when forcing YAML with errors into the form', async () => {
    const { switchToForm } = renderToggle({
      viewMode: 'yaml-edit',
      yamlErrors: [new Error('bad yaml')],
    });

    await userEvent.click(screen.getByRole('button', { name: 'Form' }));
    await userEvent.click(screen.getByTestId('force-continue-to-form'));

    expect(switchToForm).toHaveBeenCalledWith(true);
    expect(mockMark).not.toHaveBeenCalled();
  });
});
