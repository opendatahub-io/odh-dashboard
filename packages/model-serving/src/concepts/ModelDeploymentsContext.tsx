import React from 'react';
import type { ProjectKind } from '@odh-dashboard/k8s-core';
import { useResolvedExtensions } from '@odh-dashboard/plugin-core';
import { useModelResourceAccess } from './useModelResourceAccess';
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

const deploymentWatcherKey = (platform: string, namespace: string): string =>
  `${platform}/${namespace}`;

type DeploymentWatcherState = { deployments?: Deployment[]; loaded: boolean; errors?: Error[] };
const loadingWatcher: DeploymentWatcherState = { loaded: false };

type ProjectDeploymentWatcherProps = {
  platformId: string;
  watcher: ModelServingPlatformWatchDeployments;
  project: ProjectKind;
  onStateChange: (platformId: string, state: DeploymentWatcherState) => void;
  unloadPlatformDeployments: (platformId: string) => void;
  labelSelectors?: { [key: string]: string };
  filterFn?: (model: Deployment['model']) => boolean;
};

const ProjectDeploymentWatcher: React.FC<ProjectDeploymentWatcherProps> = ({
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

  React.useEffect(() => {
    onStateChange(platformId, { deployments, loaded, errors });
    return () => {
      unloadPlatformDeployments(platformId);
    };
  }, [platformId, deployments, loaded, errors, onStateChange, unloadPlatformDeployments]);

  return null;
};

const PlatformDeploymentWatcher: React.FC<
  ProjectDeploymentWatcherProps & { skipInaccessibleProjects?: boolean }
> = (props) => {
  const {
    project,
    onStateChange,
    platformId,
    unloadPlatformDeployments,
    skipInaccessibleProjects = false,
  } = props;
  const namespace = project.metadata.name;
  // Preflight only when aggregating projects. For a selected project the list/watch reports denials.
  const resource = {
    platformId: props.watcher.properties.platform,
    namespace,
    reviewAccess: skipInaccessibleProjects,
  };
  const listAccess = useModelResourceAccess({ ...resource, verb: 'list' });
  const watchAccess = useModelResourceAccess({ ...resource, verb: 'watch' });
  const allowed = listAccess.allowed && watchAccess.allowed;
  const loaded = listAccess.loaded && watchAccess.loaded;
  const listReason = skipInaccessibleProjects && listAccess.denied ? undefined : listAccess.reason;
  const watchReason =
    skipInaccessibleProjects && watchAccess.denied ? undefined : watchAccess.reason;
  const reason = listReason ?? watchReason;
  React.useEffect(() => {
    if (allowed) {
      return undefined;
    }
    onStateChange(platformId, {
      loaded,
      errors: loaded && reason ? [new Error(reason)] : undefined,
    });
    return () => unloadPlatformDeployments(platformId);
  }, [allowed, loaded, reason, onStateChange, platformId, unloadPlatformDeployments]);
  return allowed ? <ProjectDeploymentWatcher {...props} /> : null;
};

type ModelDeploymentsProviderProps = {
  projects: ProjectKind[];
  skipInaccessibleProjects?: boolean;
  labelSelectors?: { [key: string]: string };
  children: React.ReactNode;
  filterFn?: (model: Deployment['model']) => boolean;
};

export const ModelDeploymentsProvider: React.FC<ModelDeploymentsProviderProps> = ({
  projects,
  skipInaccessibleProjects,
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

  const [platformDeployments, setPlatformDeployments] = React.useState(
    () => new Map<string, DeploymentWatcherState>(),
  );

  const updatePlatformDeployments = React.useCallback(
    (platformId: string, data: DeploymentWatcherState) => {
      setPlatformDeployments((oldDeployments) => new Map(oldDeployments).set(platformId, data));
    },
    [],
  );

  const unloadPlatformDeployments = React.useCallback((platformId: string) => {
    setPlatformDeployments((oldDeployments) => {
      const remaining = new Map(oldDeployments);
      remaining.delete(platformId);
      return remaining;
    });
  }, []);

  const contextValue = React.useMemo<ModelDeploymentsContextType>(() => {
    const allDeployments: Deployment[] = [];
    const errors: Error[] = [];

    let allLoaded = deploymentWatchersLoaded;
    for (const platform of availablePlatforms) {
      for (const project of projects) {
        const state =
          platformDeployments.get(deploymentWatcherKey(platform, project.metadata.name)) ??
          loadingWatcher;
        if (!state.loaded) {
          allLoaded = false;
        }
        if (state.deployments) {
          allDeployments.push(...state.deployments);
        }
        if (state.errors) {
          errors.push(...state.errors);
        }
      }
    }

    return {
      deployments: allLoaded ? allDeployments : undefined,
      loaded: allLoaded,
      // sort errors so they are always in the same order
      errors: errors.toSorted((a, b) => a.message.localeCompare(b.message)),
      projects,
    };
  }, [projects, platformDeployments, deploymentWatchersLoaded, availablePlatforms]);

  return (
    <ModelDeploymentsContext.Provider value={contextValue}>
      {deploymentWatchers.map((watcher) => {
        const platformId = watcher.properties.platform;

        if (!deploymentWatchersLoaded) {
          return null;
        }

        return projects.map((project) => {
          const watcherKey = deploymentWatcherKey(platformId, project.metadata.name);
          return (
            <PlatformDeploymentWatcher
              key={watcherKey}
              platformId={watcherKey}
              watcher={watcher}
              project={project}
              labelSelectors={labelSelectors}
              onStateChange={updatePlatformDeployments}
              unloadPlatformDeployments={unloadPlatformDeployments}
              filterFn={filterFn}
              skipInaccessibleProjects={skipInaccessibleProjects}
            />
          );
        });
      })}
      {children}
    </ModelDeploymentsContext.Provider>
  );
};
