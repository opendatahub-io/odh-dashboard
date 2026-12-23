import { act } from '@testing-library/react';
import { renderHook } from '@odh-dashboard/jest-config/hooks';
import {
  DeploymentWizardTrackingProvider,
  useDeploymentWizardTracking,
} from '../../DeploymentWizardTrackingContext';
import { useYamlViewSession } from '../useYamlViewSession';

jest.mock('@odh-dashboard/plugin-core/areas', () => ({
  ...jest.requireActual('@odh-dashboard/plugin-core/areas'),
  useIsAreaAvailable: () => ({ status: true }),
}));

describe('useYamlViewSession', () => {
  it('should keep tracking told which session the wizard is in', () => {
    const hook = renderHook(
      () => ({
        session: useYamlViewSession('yaml-edit'),
        tracking: useDeploymentWizardTracking(),
      }),
      { wrapper: DeploymentWizardTrackingProvider },
    );
    const { yamlUsage } = hook.result.current.tracking;

    // Only counted and reported because tracking knows the session is in `yaml-edit`
    yamlUsage.mark('yamlEdited');
    expect(yamlUsage.getProperties()).toEqual({
      yamlOpened: false,
      yamlEdited: true,
      yamlReverted: false,
      finalViewMode: 'yaml',
    });

    act(() => hook.result.current.session.switchToForm());
    expect(yamlUsage.getProperties()?.finalViewMode).toBe('form');
  });
});
