import * as React from 'react';
import { renderHook } from '@testing-library/react';
import {
  DeploymentApiContext,
  HostApiCoreContext,
  type DeploymentApi,
} from '@odh-dashboard/plugin-core/host-api';
import { useDeploymentAccess } from '../useDeploymentAccess';

describe('useDeploymentAccess discovery', () => {
  it.each<[DeploymentApi['discovery'], boolean, string]>([
    [{ status: 'pending' }, false, 'Checking deployment API availability.'],
    [{ status: 'denied', message: 'Discovery was denied.' }, true, 'Discovery was denied.'],
    [undefined, true, 'The deployment API does not support create.'],
  ])(
    'should report the state of discovery %j without reviewing access',
    (discovery, loaded, reason) => {
      const checkAccess = jest.fn();
      const deploymentApi: DeploymentApi = {
        group: 'serving.kserve.io',
        resource: 'llminferenceservices',
        resources: {},
        discovery,
      };
      const Host: React.FC<React.PropsWithChildren> = ({ children }) => {
        const core = React.useContext(HostApiCoreContext);
        const value = React.useMemo(() => ({ ...core, checkAccess }), [core]);
        return (
          <HostApiCoreContext.Provider value={value}>
            <DeploymentApiContext.Provider value={deploymentApi}>
              {children}
            </DeploymentApiContext.Provider>
          </HostApiCoreContext.Provider>
        );
      };
      const { result } = renderHook(
        () => useDeploymentAccess({ verb: 'create', namespace: 'test-project' }),
        {
          wrapper: Host,
        },
      );
      expect(result.current).toEqual({ allowed: false, loaded, reason });
      expect(checkAccess).not.toHaveBeenCalled();
    },
  );
});
