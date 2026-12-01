import * as React from 'react';
import { act, render, screen } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import type {
  Deployment,
  ModelServingPlatformWatchDeploymentsExtension,
} from '../../../extension-points';
import { ModelDeploymentsContext, ModelDeploymentsProvider } from '../ModelDeploymentsContext';
import { useModelResourceAccess } from '../useModelResourceAccess';

const projects = ['readable', 'restricted', 'list-denied', 'watch-denied'].map((name) =>
  mockProjectK8sResource({ k8sName: name }),
);
const deploymentApi = {
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  resources: { llminferenceservices: ['list', 'watch', 'create', 'delete'] },
};
const dataServices = { modelResourceApi: deploymentApi };
const Summary: React.FC = () => {
  const { loaded, errors } = React.useContext(ModelDeploymentsContext);
  const create = useModelResourceAccess({ verb: 'create', namespace: 'readable' });
  const remove = useModelResourceAccess({
    verb: 'delete',
    namespace: 'readable',
    name: 'test-model',
  });
  return (
    <>
      {loaded && <p>Readable project loaded</p>}
      {errors?.map((e) => (
        <p key={e.message}>{e.message}</p>
      ))}
      <p>{create.reason}</p>
      {remove.allowed && <p>Delete allowed</p>}
    </>
  );
};

describe('deployment watches on a host with a discovered resource', () => {
  it.each([true, false])(
    'should distinguish denied access from review errors when skipping inaccessible projects is %s',
    async (skipInaccessibleProjects) => {
      let grantWatch!: (value: boolean) => void;
      const checkAccess = jest.fn<
        ReturnType<HostApiCoreServices['checkAccess']>,
        Parameters<HostApiCoreServices['checkAccess']>
      >(async ({ namespace, verb, name }) => {
        if (verb === 'watch' && namespace === 'readable') {
          return new Promise<boolean>((resolve) => {
            grantWatch = resolve;
          });
        }
        if (
          (verb === 'watch' && namespace === 'list-denied') ||
          (verb === 'list' && namespace === 'watch-denied')
        ) {
          throw new Error('review unavailable');
        }
        return (
          (verb === 'watch' && namespace === 'restricted') ||
          (verb === 'list' && namespace === 'readable') ||
          (verb === 'delete' && name === 'test-model')
        );
      });
      const watchResult: [Deployment[], boolean, undefined] = [[], true, undefined];
      const watch = jest.fn(() => watchResult);
      const store = new PluginStore({
        llmd: [
          {
            type: 'model-serving.platform/watch-deployments',
            properties: { platform: 'llmd-serving', watch: async () => watch },
          } satisfies ModelServingPlatformWatchDeploymentsExtension,
        ],
      });
      const Host: React.FC = () => {
        const core = React.useContext(HostApiCoreContext);
        const value = React.useMemo(() => ({ ...core, checkAccess }), [core]);
        return (
          <PluginStoreProvider store={store}>
            <HostApiCoreContext.Provider value={value}>
              <ModelServingDataContext.Provider value={dataServices}>
                <ModelDeploymentsProvider
                  projects={projects}
                  skipInaccessibleProjects={skipInaccessibleProjects}
                >
                  <Summary />
                </ModelDeploymentsProvider>
              </ModelServingDataContext.Provider>
            </HostApiCoreContext.Provider>
          </PluginStoreProvider>
        );
      };
      const view = render(<Host />);
      expect(
        await screen.findByText(/Could not check access to list.*watch-denied.*review unavailable/),
      ).toBeVisible();
      const denied = screen.queryByText(/Access denied to list.*restricted/);
      if (skipInaccessibleProjects) {
        expect(denied).not.toBeInTheDocument();
        expect(
          screen.getByText(/Could not check access to watch.*list-denied.*review unavailable/),
        ).toBeVisible();
      } else {
        expect(denied).toBeVisible();
        expect(screen.getByText(/Access denied to list.*list-denied/)).toBeVisible();
      }
      expect(watch).not.toHaveBeenCalled();
      expect(screen.getByText('Delete allowed')).toBeVisible();
      expect(screen.getByText(/Access denied to create.*readable/)).toBeVisible();
      await act(async () => grantWatch(true));
      expect(await screen.findByText('Readable project loaded')).toBeVisible();
      expect(watch).toHaveBeenCalledWith(projects[0], undefined, undefined);
      projects.slice(1).forEach((project) => {
        expect(watch).not.toHaveBeenCalledWith(project, undefined, undefined);
      });
      const reviews = checkAccess.mock.calls.length;
      view.rerender(<Host />);
      expect(checkAccess).toHaveBeenCalledTimes(reviews);
    },
  );
});
