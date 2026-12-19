import React from 'react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import {
  DeploymentWizardTrackingProvider,
  useDeploymentWizardTracking,
} from '../DeploymentWizardTrackingContext';

describe('DeploymentWizardTrackingProvider', () => {
  it('should track YAML usage for the YAML session it is given', () => {
    const hook = renderHook(() => useDeploymentWizardTracking(), {
      wrapper: ({ children }: React.PropsWithChildren) => (
        <DeploymentWizardTrackingProvider
          yamlSession={{ viewMode: 'yaml-edit', isYAMLViewerEnabled: true }}
        >
          {children}
        </DeploymentWizardTrackingProvider>
      ),
    });

    hook.result.current.yamlUsage.mark('yamlOpened');

    expect(hook.result.current.yamlUsage.getProperties()).toEqual({
      yamlOpened: true,
      yamlEdited: false,
      yamlReverted: false,
      finalViewMode: 'yaml',
    });
  });

  it('should drop marks and report nothing without a provider', () => {
    const hook = renderHook(() => useDeploymentWizardTracking());

    hook.result.current.yamlUsage.mark('yamlOpened');

    expect(hook.result.current.yamlUsage.getProperties()).toBeUndefined();
  });
});
