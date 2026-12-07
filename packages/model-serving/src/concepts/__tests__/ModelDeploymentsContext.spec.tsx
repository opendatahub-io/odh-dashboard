import * as React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { PluginStoreProvider } from '@openshift/dynamic-plugin-sdk';
import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';
import { PluginStore } from '@odh-dashboard/plugin-core';
import { HostApiCoreContext, type HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import { mock403Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  ModelServingDataContext,
  type ModelResourceApi,
} from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import type {
  Deployment,
  ModelServingPlatformWatchDeploymentsExtension,
} from '../../../extension-points';
import {
  DeploymentAccessReviewError,
  ModelDeploymentsContext,
  ModelDeploymentsProvider,
} from '../ModelDeploymentsContext';
import { useModelResourceAccess } from '../useModelResourceAccess';

const projects = ['readable', 'restricted', 'list-denied', 'watch-denied'].map((name) =>
  mockProjectK8sResource({ k8sName: name }),
);
const deploymentApi: ModelResourceApi = {
  platformId: 'llmd-serving',
  group: 'serving.kserve.io',
  resource: 'llminferenceservices',
  resources: { llminferenceservices: ['list', 'watch', 'create', 'delete'] },
};
const [readableProject] = projects;
const readableDeployment: Deployment = {
  modelServingPlatformId: 'llmd-serving',
  model: {
    apiVersion: 'serving.kserve.io/v1alpha2',
    kind: 'LLMInferenceService',
    metadata: { name: 'test-model', namespace: 'readable' },
  },
};
const Summary: React.FC = () => {
  const { deployments, loaded, errors } = React.useContext(ModelDeploymentsContext);
  const create = useModelResourceAccess({ verb: 'create', namespace: 'readable' });
  const remove = useModelResourceAccess({
    verb: 'delete',
    namespace: 'readable',
    name: 'test-model',
  });
  return (
    <>
      {loaded && <p>Deployments loaded</p>}
      {deployments?.map(({ model }) => (
        <p key={model.metadata.name}>{model.metadata.name}</p>
      ))}
      {errors?.map((e) => (
        <React.Fragment key={e.message}>
          <p>{e.message}</p>
          {e instanceof DeploymentAccessReviewError && (
            <button type="button" aria-label={`Retry ${e.message}`} onClick={e.retry}>
              Retry
            </button>
          )}
        </React.Fragment>
      ))}
      <p>{create.reason}</p>
      {remove.allowed && <p>Delete allowed</p>}
    </>
  );
};

const renderDeploymentWatches = ({
  checkAccess,
  watch,
  projectList = [readableProject],
  skipInaccessibleProjects,
  modelResourceApi = deploymentApi,
}: {
  checkAccess: HostApiCoreServices['checkAccess'];
  watch: () => [Deployment[] | undefined, boolean, Error[] | undefined];
  projectList?: typeof projects;
  skipInaccessibleProjects?: boolean;
  modelResourceApi?: ModelResourceApi;
}) => {
  const store = new PluginStore({
    llmd: [
      {
        type: 'model-serving.platform/watch-deployments',
        properties: { platform: 'llmd-serving', watch: async () => watch },
      } satisfies ModelServingPlatformWatchDeploymentsExtension,
    ],
  });
  const services = { modelResourceApi, requireModelResourceAccessReview: true };
  const Host: React.FC = () => {
    const core = React.useContext(HostApiCoreContext);
    const value = React.useMemo(() => ({ ...core, checkAccess }), [core]);
    return (
      <PluginStoreProvider store={store}>
        <HostApiCoreContext.Provider value={value}>
          <ModelServingDataContext.Provider value={services}>
            <ModelDeploymentsProvider
              projects={projectList}
              skipInaccessibleProjects={skipInaccessibleProjects}
            >
              <Summary />
            </ModelDeploymentsProvider>
          </ModelServingDataContext.Provider>
        </HostApiCoreContext.Provider>
      </PluginStoreProvider>
    );
  };
  return { ...render(<Host />), Host };
};

describe('deployment watches on a host with a discovered resource', () => {
  it('should load a selected project for a read-only user without reviewing list or watch access', async () => {
    const checkAccess = jest.fn<Promise<boolean>, Parameters<HostApiCoreServices['checkAccess']>>(
      async () => false,
    );
    const watch = jest.fn((): [Deployment[], boolean, undefined] => [
      [readableDeployment],
      true,
      undefined,
    ]);
    renderDeploymentWatches({ checkAccess, watch });

    expect(await screen.findByText('test-model')).toBeVisible();
    expect(screen.getByText(/Access denied to create.*readable/)).toBeVisible();
    expect(screen.queryByText('Delete allowed')).not.toBeInTheDocument();
    expect(watch).toHaveBeenCalledWith(readableProject, undefined, undefined);
    expect(checkAccess.mock.calls.map(([{ verb }]) => verb).toSorted()).toEqual([
      'create',
      'delete',
    ]);
  });

  it('should report a denied list in a selected project without reviewing list or watch access', async () => {
    const checkAccess = jest.fn<Promise<boolean>, Parameters<HostApiCoreServices['checkAccess']>>(
      async () => false,
    );
    const denied = new K8sStatusError(mock403Error({ message: 'Cannot list deployments.' }));
    const watch = jest.fn((): [Deployment[], boolean, Error[]] => [[], true, [denied]]);
    renderDeploymentWatches({ checkAccess, watch });

    expect(await screen.findByText(denied.message)).toBeVisible();
    expect(screen.getByText('Deployments loaded')).toBeVisible();
    expect(watch).toHaveBeenCalledWith(readableProject, undefined, undefined);
    expect(checkAccess.mock.calls.map(([{ verb }]) => verb).toSorted()).toEqual([
      'create',
      'delete',
    ]);
  });

  it('should avoid requests when the selected project API does not advertise watch support', async () => {
    const checkAccess = jest.fn().mockResolvedValue(true);
    const watch = jest.fn();
    renderDeploymentWatches({
      checkAccess,
      watch,
      modelResourceApi: { ...deploymentApi, resources: { llminferenceservices: ['list'] } },
    });

    expect(await screen.findByText('The deployment API does not support watch.')).toBeVisible();
    expect(screen.getByText('Deployments loaded')).toBeVisible();
    expect(watch).not.toHaveBeenCalled();
    expect(checkAccess).not.toHaveBeenCalled();
  });

  it('should skip denied projects and report review errors when viewing all projects', async () => {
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
    const view = renderDeploymentWatches({
      checkAccess,
      watch,
      projectList: projects,
      skipInaccessibleProjects: true,
    });
    const { Host } = view;
    expect(
      await screen.findByText(/Could not check access to list.*watch-denied.*review unavailable/),
    ).toBeVisible();
    expect(screen.queryByText(/Access denied to list.*restricted/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Could not check access to watch.*list-denied.*review unavailable/),
    ).toBeVisible();
    expect(watch).not.toHaveBeenCalled();
    expect(screen.getByText('Delete allowed')).toBeVisible();
    expect(screen.getByText(/Access denied to create.*readable/)).toBeVisible();
    await act(async () => grantWatch(true));
    expect(await screen.findByText('Deployments loaded')).toBeVisible();
    expect(watch).toHaveBeenCalledWith(readableProject, undefined, undefined);
    projects.slice(1).forEach((project) => {
      expect(watch).not.toHaveBeenCalledWith(project, undefined, undefined);
    });
    const reviews = checkAccess.mock.calls.length;
    view.rerender(<Host />);
    expect(checkAccess).toHaveBeenCalledTimes(reviews);
  });

  it.each(['list', 'watch'] as const)(
    'should retry only the failed %s review in All projects',
    async (failedVerb) => {
      let failReview = true;
      const checkAccess = jest.fn<
        ReturnType<HostApiCoreServices['checkAccess']>,
        Parameters<HostApiCoreServices['checkAccess']>
      >(async ({ verb }) => {
        if (verb === failedVerb && failReview) {
          throw new Error('review unavailable');
        }
        return verb === 'list' || verb === 'watch';
      });
      const watchResult: [Deployment[], boolean, undefined] = [
        [readableDeployment],
        true,
        undefined,
      ];
      const watch = jest.fn(() => watchResult);
      renderDeploymentWatches({ checkAccess, watch, skipInaccessibleProjects: true });

      const retry = await screen.findByRole('button', { name: /Retry Could not check access/ });
      expect(watch).not.toHaveBeenCalled();
      const reviewed = checkAccess.mock.calls.length;
      failReview = false;
      fireEvent.click(retry);

      expect(await screen.findByText('test-model')).toBeVisible();
      expect(checkAccess.mock.calls.slice(reviewed)).toEqual([
        [expect.objectContaining({ namespace: 'readable', verb: failedVerb })],
      ]);
      expect(screen.queryByRole('button', { name: /Retry Could not check access/ })).toBeNull();
    },
  );
});
