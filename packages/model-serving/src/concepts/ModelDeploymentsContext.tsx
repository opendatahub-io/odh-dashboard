import React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import ModelDeploymentNotificationAction from '../components/deployments/ModelDeploymentNotificationAction';
import { useKueueDeploymentAlerts } from '../hooks/useKueueDeploymentAlerts';
import {
  Deployment,
  isModelServingPlatformWatchDeployments,
  type ModelServingPlatformWatchDeployments,
} from '../../extension-points';

type ModelDeploymentsContextType = {
  deployments?: Deployment[];
  loaded: boolean;
  errors?: Error[];
  projects?: ProjectKind[];
};

export const ModelDeploymentsContext = React.createContext<ModelDeploymentsContextType>({
  deployments: undefined,
  loaded: false,
  errors: undefined,
  projects: undefined,
});

type PlatformDeploymentWatcherProps = {
  platformId: string;
  watcher: ModelServingPlatformWatchDeployments;
  project: ProjectKind;
  onStateChange: (
    platformId: string,
    state: { deployments?: Deployment[]; loaded: boolean; errors?: Error[] },
  ) => void;
  unloadPlatformDeployments: (platformId: string) => void;
  labelSelectors?: { [key: string]: string };
  filterFn?: (model: Deployment['model']) => boolean;
};

const PlatformDeploymentWatcher: React.FC<PlatformDeploymentWatcherProps> = ({
  platformId,
  watcher,
  project,
  labelSelectors,
  onStateChange,
  unloadPlatformDeployments,
  filterFn,
}) => {
  const useWatchDeployments = watcher.properties.watch;

  // Scope the call to the single project
  const [deployments, loaded, errors] = useWatchDeployments(project, labelSelectors, filterFn);
  useKueueDeploymentAlerts(deployments, loaded && !errors?.length, [project]);

  React.useEffect(() => {
    onStateChange(platformId, { deployments, loaded, errors });
    return () => {
      unloadPlatformDeployments(platformId);
    };
  }, [platformId, deployments, loaded, errors, onStateChange, unloadPlatformDeployments]);

  return null;
};

type ModelDeploymentsProviderProps = {
  projects: ProjectKind[];
  projectsLoaded?: boolean;
  labelSelectors?: { [key: string]: string };
  children: React.ReactNode;
  filterFn?: (model: Deployment['model']) => boolean;
};

export const ModelDeploymentsProvider: React.FC<ModelDeploymentsProviderProps> = ({
  projects,
  projectsLoaded = true,
  labelSelectors,
  children,
  filterFn,
}) => {
  const [deploymentWatchers, deploymentWatchersLoaded] = useResolvedExtensions(
    isModelServingPlatformWatchDeployments,
  );

  // Get all available platforms from the extensions
  const availablePlatforms = React.useMemo(
    () => deploymentWatchers.map((watcher) => watcher.properties.platform),
    [deploymentWatchers],
  );

  const [platformDeployments, setPlatformDeployments] = React.useState<{
    [platformId: string]: { deployments?: Deployment[]; loaded: boolean; errors?: Error[] };
  }>(Object.fromEntries(availablePlatforms.map((platformId) => [platformId, { loaded: false }])));

  const updatePlatformDeployments = React.useCallback(
    (
      platformId: string,
      data: { deployments?: Deployment[]; loaded: boolean; errors?: Error[] },
    ) => {
      setPlatformDeployments((oldDeployments) => ({ ...oldDeployments, [platformId]: data }));
    },
    [],
  );

  const unloadPlatformDeployments = React.useCallback((platformId: string) => {
    setPlatformDeployments((oldDeployments) => {
      // eslint-disable-next-line @typescript-eslint/naming-convention, @typescript-eslint/no-unused-vars
      const { [platformId]: _, ...rest } = oldDeployments;
      return rest;
    });
  }, []);

  const contextValue = React.useMemo<ModelDeploymentsContextType>(() => {
    const allDeployments: Deployment[] = [];
    const errors: Error[] = [];

    for (const key in platformDeployments) {
      const state = platformDeployments[key];
      if (state.deployments) {
        allDeployments.push(...state.deployments);
      }
      if (state.errors) {
        errors.push(...state.errors);
      }
    }

    const allLoaded =
      projectsLoaded &&
      deploymentWatchersLoaded &&
      availablePlatforms.every((platformId) =>
        projects.every((project) => {
          const key = `${platformId}-project-${project.metadata.name}`;
          return Object.hasOwn(platformDeployments, key) && platformDeployments[key].loaded;
        }),
      );

    return {
      deployments: allLoaded ? allDeployments : undefined,
      loaded: allLoaded,
      // sort errors so they are always in the same order
      errors: errors.toSorted((a, b) => a.message.localeCompare(b.message)),
      projects,
    };
  }, [projects, projectsLoaded, platformDeployments, deploymentWatchersLoaded, availablePlatforms]);

  const notificationDeployments = React.useMemo(
    () =>
      contextValue.deployments ??
      Object.values(platformDeployments).flatMap((state) =>
        state.loaded ? state.deployments ?? [] : [],
      ),
    [contextValue.deployments, platformDeployments],
  );

  return (
    <ModelDeploymentsContext.Provider value={contextValue}>
      {deploymentWatchers.map((watcher) => {
        const platformId = watcher.properties.platform;

        if (!deploymentWatchersLoaded) {
          return null;
        }

        return projects.map((project) => (
          <PlatformDeploymentWatcher
            key={`${platformId}-${project.metadata.name}`}
            platformId={`${platformId}-project-${project.metadata.name}`}
            watcher={watcher}
            project={project}
            labelSelectors={labelSelectors}
            onStateChange={updatePlatformDeployments}
            unloadPlatformDeployments={unloadPlatformDeployments}
            filterFn={filterFn}
          />
        ));
      })}
      <ModelDeploymentNotificationAction
        deployments={notificationDeployments}
        loaded={contextValue.loaded}
        hasErrors={Boolean(contextValue.errors?.length)}
      />
      {children}
    </ModelDeploymentsContext.Provider>
  );
};
