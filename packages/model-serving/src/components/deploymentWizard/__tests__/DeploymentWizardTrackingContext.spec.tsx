import { renderHook } from '@odh-dashboard/jest-config/hooks';
import {
  DeploymentWizardTrackingProvider,
  useDeploymentWizardTracking,
} from '../DeploymentWizardTrackingContext';

describe('DeploymentWizardTrackingProvider', () => {
  it('should track YAML usage for the YAML session it is told', () => {
    const hook = renderHook(() => useDeploymentWizardTracking(), {
      wrapper: DeploymentWizardTrackingProvider,
    });
    const { yamlUsage } = hook.result.current;

    yamlUsage.mark({ viewMode: 'yaml-edit', isYAMLViewerEnabled: true });
    yamlUsage.mark('yamlOpened');

    expect(yamlUsage.getProperties()).toEqual({
      yamlOpened: true,
      yamlEdited: false,
      yamlReverted: false,
      finalViewMode: 'yaml',
    });
  });

  it('should drop marks and report nothing without a provider', () => {
    const { yamlUsage } = renderHook(() => useDeploymentWizardTracking()).result.current;

    yamlUsage.mark({ viewMode: 'yaml-edit', isYAMLViewerEnabled: true });
    yamlUsage.mark('yamlOpened');

    expect(yamlUsage.getProperties()).toBeUndefined();
  });
});
