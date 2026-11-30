import * as React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { mock403Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { ModelDeploymentsContext } from '../../../concepts/ModelDeploymentsContext';
import GlobalDeploymentsView from '../GlobalDeploymentsView';

jest.mock('../NoProjectsPage', () => () => null);
jest.mock('../ModelServingProjectSelection', () => () => null);

const retryDiscovery = jest.fn();
const store = new PluginStore({});
const Host: React.FC<React.PropsWithChildren> = ({ children }) => {
  const core = React.useContext(HostApiCoreContext);
  const value = React.useMemo(
    () => ({
      ...core,
      deploymentApi: {
        group: 'serving.kserve.io',
        resource: 'llminferenceservices',
        resources: {},
        retryDiscovery,
      },
    }),
    [core],
  );
  return <HostApiCoreContext.Provider value={value}>{children}</HostApiCoreContext.Provider>;
};

describe('GlobalDeploymentsView discovery retry', () => {
  const renderError = (error: Error) =>
    render(
      <MemoryRouter>
        <PluginStoreProvider store={store}>
          <Host>
            <ModelDeploymentsContext.Provider value={{ loaded: true, errors: [error] }}>
              <GlobalDeploymentsView projects={[]} projectsLoaded />
            </ModelDeploymentsContext.Provider>
          </Host>
        </PluginStoreProvider>
      </MemoryRouter>,
    );

  it('should offer retry after Kubernetes rejects the watch', () => {
    renderError(new K8sStatusError(mock403Error({})));
    fireEvent.click(screen.getByRole('button', { name: 'Retry discovery' }));
    expect(retryDiscovery).toHaveBeenCalledTimes(1);
  });

  it('should omit retry when a project access review denies access', () => {
    renderError(new Error('Access denied to list llminferenceservices in project test.'));
    expect(screen.getByTestId('error-loading-deployments')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry discovery' })).not.toBeInTheDocument();
  });
});
