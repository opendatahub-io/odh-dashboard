import * as React from 'react';
import { renderHook } from '@testing-library/react';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import {
  ModelServingDataContext,
  type ModelResourceApi,
} from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import { useModelResourceAccess } from '../useModelResourceAccess';

describe('useModelResourceAccess discovery', () => {
  it.each<[ModelResourceApi['discovery'], boolean, string]>([
    [{ status: 'pending' }, false, 'Checking deployment API availability.'],
    [{ status: 'denied', message: 'Discovery was denied.' }, true, 'Discovery was denied.'],
    [undefined, true, 'The deployment API does not support create.'],
  ])(
    'should report the state of discovery %j without reviewing access',
    (discovery, loaded, reason) => {
      const checkAccess = jest.fn();
      const deploymentApi: ModelResourceApi = {
        group: 'serving.kserve.io',
        resource: 'llminferenceservices',
        resources: {},
        discovery,
      };
      const dataServices = { modelResourceApi: deploymentApi };
      const Host: React.FC<React.PropsWithChildren> = ({ children }) => {
        const core = React.useContext(HostApiCoreContext);
        const value = React.useMemo(() => ({ ...core, checkAccess }), [core]);
        return (
          <HostApiCoreContext.Provider value={value}>
            <ModelServingDataContext.Provider value={dataServices}>
              {children}
            </ModelServingDataContext.Provider>
          </HostApiCoreContext.Provider>
        );
      };
      const { result } = renderHook(
        () => useModelResourceAccess({ verb: 'create', namespace: 'test-project' }),
        {
          wrapper: Host,
        },
      );
      expect(result.current).toEqual({ allowed: false, loaded, reason });
      expect(checkAccess).not.toHaveBeenCalled();
    },
  );
});
