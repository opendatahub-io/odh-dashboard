import * as React from 'react';
import { renderHook } from '@testing-library/react';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import { useDeploymentAccess } from '../useDeploymentAccess';

type DeploymentApi = NonNullable<HostApiCoreServices['deploymentApi']>;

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
        const value = React.useMemo(() => ({ ...core, checkAccess, deploymentApi }), [core]);
        return <HostApiCoreContext.Provider value={value}>{children}</HostApiCoreContext.Provider>;
      };
      const { result } = renderHook(() => useDeploymentAccess('create', 'test-project'), {
        wrapper: Host,
      });
      expect(result.current).toEqual({ allowed: false, loaded, reason });
      expect(checkAccess).not.toHaveBeenCalled();
    },
  );
});
