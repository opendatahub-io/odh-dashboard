import * as React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { PluginStore } from '@odh-dashboard/plugin-core';

import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { mock403Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import {
  DeploymentAccessReviewError,
  ModelDeploymentsContext,
} from '../../../concepts/ModelDeploymentsContext';
import GlobalDeploymentsView from '../GlobalDeploymentsView';

jest.mock('../NoProjectsPage', () => () => null);
jest.mock('../ModelServingProjectSelection', () => () => null);

const retryDiscovery = jest.fn();
const store = new PluginStore({});
const deploymentApi = {
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  resources: {},
  retryDiscovery,
};

describe('GlobalDeploymentsView discovery retry', () => {
  beforeEach(() => retryDiscovery.mockClear());
  it('should show an inline discovery failure and retry when no platform is available', () => {
    render(
      <MemoryRouter>
        <PluginStoreProvider store={store}>
          <ModelServingDataContext.Provider
            value={{
              modelResourceApi: {
                ...deploymentApi,
                discovery: { status: 'missing', message: 'Kubernetes does not serve this API.' },
              },
            }}
          >
            <ModelDeploymentsContext.Provider value={{ loaded: true }}>
              <GlobalDeploymentsView projects={[]} projectsLoaded />
            </ModelDeploymentsContext.Provider>
          </ModelServingDataContext.Provider>
        </PluginStoreProvider>
      </MemoryRouter>,
    );

    expect(screen.getByText('LLM deployments unavailable')).toBeVisible();
    expect(screen.getByText('Kubernetes does not serve this API.')).toBeVisible();
    expect(screen.queryByText('No model serving platform selected')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Retry discovery' }));
    expect(retryDiscovery).toHaveBeenCalledTimes(1);
  });

  const renderErrors = (...errors: Error[]) =>
    render(
      <MemoryRouter>
        <PluginStoreProvider store={store}>
          <ModelServingDataContext.Provider value={{ modelResourceApi: deploymentApi }}>
            <ModelDeploymentsContext.Provider value={{ loaded: true, errors }}>
              <GlobalDeploymentsView projects={[]} projectsLoaded />
            </ModelDeploymentsContext.Provider>
          </ModelServingDataContext.Provider>
        </PluginStoreProvider>
      </MemoryRouter>,
    );

  it('should offer retry after Kubernetes rejects the watch', () => {
    renderErrors(new K8sStatusError(mock403Error({})));
    fireEvent.click(screen.getByRole('button', { name: 'Retry discovery' }));
    expect(retryDiscovery).toHaveBeenCalledTimes(1);
  });

  it('should omit retry when a project access review denies access', () => {
    renderErrors(new Error('Access denied to list llminferenceservices in project test.'));
    expect(screen.getByTestId('error-loading-deployments')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Retry discovery' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retry access checks' })).not.toBeInTheDocument();
  });

  it('should retry failed project access reviews without repeating API discovery', () => {
    const retryFirstProject = jest.fn();
    const retrySecondProject = jest.fn();
    renderErrors(
      new DeploymentAccessReviewError('Could not review access in project one.', retryFirstProject),
      new DeploymentAccessReviewError(
        'Could not review access in project two.',
        retrySecondProject,
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Retry access checks' }));
    expect(retryFirstProject).toHaveBeenCalledTimes(1);
    expect(retrySecondProject).toHaveBeenCalledTimes(1);
    expect(retryDiscovery).not.toHaveBeenCalled();
  });

  it('should show each deployment error message once', () => {
    const unsupported = 'The deployment API does not support watch.';
    const denied = 'Access denied to list llminferenceservices in project test.';
    renderErrors(new Error(unsupported), new Error(unsupported), new Error(denied));

    const alert = within(screen.getByTestId('error-loading-deployments'));
    fireEvent.click(alert.getByRole('button', { name: 'Danger alert details' }));
    expect(alert.getByText(unsupported)).toBeVisible();
    expect(alert.getByText(denied)).toBeVisible();
  });
});
