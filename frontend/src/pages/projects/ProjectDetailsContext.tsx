import * as React from 'react';
import { Navigate, Outlet, useLocation, useNavigate, useParams } from 'react-router-dom';
import type {
  HardwareProfileKind,
  PersistentVolumeClaimKind,
  ProjectKind,
  SecretKind,
  TemplateKind,
} from '@odh-dashboard/k8s-core';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import type { InferenceServiceKind, ServingRuntimeKind } from '@odh-dashboard/model-serving/shared';
import { CurrentProjectContext } from '@odh-dashboard/ui-core/context/CurrentProjectContext';
import { LocalQueuesContext } from '@odh-dashboard/ui-core/context/LocalQueuesContext';
import { ProjectHardwareProfilesContext } from '@odh-dashboard/ui-core/context/ProjectHardwareProfilesContext';
import { useWorkingProject } from '@odh-dashboard/ui-core/context/WorkingProjectContext';
import { FetchStateObject } from '@odh-dashboard/ui-core/hooks/useFetch';
import { DEFAULT_LIST_FETCH_STATE } from '@odh-dashboard/ui-core/utilities/fetchState';
import InvalidProject from '@odh-dashboard/ui-core/components/InvalidProject';
import type { KueueWorkloadStatusWithMessage } from '@odh-dashboard/k8s-core/kueue/types';
import { GroupKind, LocalQueueKind, RoleBindingKind } from '#~/k8sTypes';
import {
  DEFAULT_LIST_WATCH_RESULT,
  DEFAULT_LIST_WITH_NON_DASHBOARD_PRESENCE_FETCH_STATE,
  POLL_INTERVAL,
} from '#~/utilities/const';
import useServingRuntimes from '#~/pages/modelServing/useServingRuntimes';
import { PipelineContextProvider } from '#~/concepts/pipelines/context';
import useInferenceServices from '#~/pages/modelServing/useInferenceServices';
import { CustomWatchK8sResult, ListWithNonDashboardPresence } from '#~/types';
import useServingRuntimeSecrets from '#~/pages/modelServing/screens/projects/useServingRuntimeSecrets';
import { byName, ProjectsContext } from '#~/concepts/projects/ProjectsContext';
import useSyncPreferredProject from '#~/concepts/projects/useSyncPreferredProject';
import useTemplateOrder from '#~/pages/modelServing/customServingRuntimes/useTemplateOrder';
import useTemplateDisablement from '#~/pages/modelServing/customServingRuntimes/useTemplateDisablement';
import { useDashboardNamespace } from '#~/redux/selectors';
import { getTokenNames } from '#~/pages/modelServing/utils';
import { Connection } from '#~/concepts/connectionTypes/types';
import { useGroups, useTemplates } from '#~/api';
import { useWatchHardwareProfiles } from '#~/utilities/useWatchHardwareProfiles';
import useProjectKueueInfo from './useProjectKueueInfo';
import { NotebookState } from './notebook/types';
import useProjectNotebookStates from './notebook/useProjectNotebookStates';
import { useKueueStatusForNotebooks } from './notebook/useKueueStatusForNotebooks';
import { useQueuePositions } from './notebook/useQueuePositions';
import useProjectPvcs from './screens/detail/storage/useProjectPvcs';
import useProjectSharing from './projectSharing/useProjectSharing';
import useConnections from './screens/detail/connections/useConnections';

export type ProjectDetailsContextType = {
  currentProject: ProjectKind;
  filterTokens: (servingRuntime?: string) => SecretKind[];
  notebooks: FetchStateObject<NotebookState[]>;
  pvcs: FetchStateObject<PersistentVolumeClaimKind[]>;
  connections: FetchStateObject<Connection[]>;
  servingRuntimes: FetchStateObject<ListWithNonDashboardPresence<ServingRuntimeKind>>;
  servingRuntimeTemplates: CustomWatchK8sResult<TemplateKind[]>;
  servingRuntimeTemplateOrder: FetchStateObject<string[]>;
  servingRuntimeTemplateDisablement: FetchStateObject<string[]>;
  inferenceServices: FetchStateObject<ListWithNonDashboardPresence<InferenceServiceKind>>;
  serverSecrets: FetchStateObject<SecretKind[]>;
  projectSharingRB: FetchStateObject<RoleBindingKind[]>;
  groups: CustomWatchK8sResult<GroupKind[]>;
  projectHardwareProfiles: CustomWatchK8sResult<HardwareProfileKind[]>;
  localQueues: FetchStateObject<LocalQueueKind[]>;
  kueueStatusByNotebookName: Record<string, KueueWorkloadStatusWithMessage | null>;
  isKueueLoaded: boolean;
};

export const ProjectDetailsContext = React.createContext<ProjectDetailsContextType>({
  currentProject: { apiVersion: '', kind: '', metadata: { name: '' } },
  filterTokens: () => [],
  notebooks: DEFAULT_LIST_FETCH_STATE,
  pvcs: DEFAULT_LIST_FETCH_STATE,
  connections: DEFAULT_LIST_FETCH_STATE,
  servingRuntimes: DEFAULT_LIST_WITH_NON_DASHBOARD_PRESENCE_FETCH_STATE,
  servingRuntimeTemplates: DEFAULT_LIST_WATCH_RESULT,
  servingRuntimeTemplateOrder: DEFAULT_LIST_FETCH_STATE,
  servingRuntimeTemplateDisablement: DEFAULT_LIST_FETCH_STATE,
  inferenceServices: DEFAULT_LIST_WITH_NON_DASHBOARD_PRESENCE_FETCH_STATE,
  serverSecrets: DEFAULT_LIST_FETCH_STATE,
  projectSharingRB: DEFAULT_LIST_FETCH_STATE,
  groups: DEFAULT_LIST_WATCH_RESULT,
  projectHardwareProfiles: DEFAULT_LIST_WATCH_RESULT,
  localQueues: DEFAULT_LIST_FETCH_STATE,
  kueueStatusByNotebookName: {},
  isKueueLoaded: false,
});

export const isProjectDetailsOverviewPath = (pathname: string, namespace?: string): boolean => {
  if (!namespace) {
    return false;
  }
  const normalizedPathname = pathname.replace(/\/+$/, '');
  return normalizedPathname === `/projects/${namespace}`;
};

const ProjectDetailsContextProvider: React.FC = () => {
  const { dashboardNamespace } = useDashboardNamespace();
  const { namespace } = useParams<{ namespace: string }>();
  const { projects } = React.useContext(ProjectsContext);
  const { activeProject } = useWorkingProject();
  const navigate = useNavigate();
  const location = useLocation();
  const hasMountedRef = React.useRef(false);
  const project = projects.find(byName(namespace)) ?? null;
  const unifiedProjectSelectorEnabled = useIsAreaAvailable(
    SupportedArea.UNIFIED_PROJECT_SELECTOR,
  ).status;
  useSyncPreferredProject(project, true);
  React.useEffect(() => {
    if (!unifiedProjectSelectorEnabled || !activeProject) {
      return;
    }
    const isProjectDetailsOverview = isProjectDetailsOverviewPath(location.pathname, namespace);
    if (
      isProjectDetailsOverview &&
      hasMountedRef.current &&
      activeProject.name !== project?.metadata.name
    ) {
      navigate(`/projects/${activeProject.name}`, { replace: true });
    }
    hasMountedRef.current = true;
  }, [
    activeProject,
    location.pathname,
    navigate,
    namespace,
    project?.metadata.name,
    unifiedProjectSelectorEnabled,
  ]);
  const notebooks = useProjectNotebookStates(namespace, { refreshRate: POLL_INTERVAL });
  const { kueueStatusByNotebookName: rawKueueStatus, isLoading: isKueueLoading } =
    useKueueStatusForNotebooks(notebooks.data, project ?? undefined);
  const isKueueLoaded = !isKueueLoading;
  const queuePositions = useQueuePositions(namespace, rawKueueStatus);
  const kueueStatusByNotebookName = React.useMemo(() => {
    if (Object.keys(queuePositions).length === 0) {
      return rawKueueStatus;
    }
    const result: Record<string, KueueWorkloadStatusWithMessage | null> = {};
    for (const [name, status] of Object.entries(rawKueueStatus)) {
      result[name] =
        status && name in queuePositions
          ? {
              ...status,
              queuePosition: queuePositions[name].queuePosition,
              queueTotal: queuePositions[name].queueTotal,
            }
          : status;
    }
    return result;
  }, [rawKueueStatus, queuePositions]);

  const pvcs = useProjectPvcs(namespace, { refreshRate: POLL_INTERVAL });
  const connections = useConnections(namespace, { refreshRate: POLL_INTERVAL });
  const servingRuntimes = useServingRuntimes(namespace, undefined, { refreshRate: POLL_INTERVAL });
  const servingRuntimeTemplates = useTemplates(dashboardNamespace);
  const servingRuntimeTemplateOrder = useTemplateOrder(dashboardNamespace);
  const servingRuntimeTemplateDisablement = useTemplateDisablement(dashboardNamespace);
  const inferenceServices = useInferenceServices(namespace, undefined, undefined, undefined, {
    refreshRate: POLL_INTERVAL,
  });
  const serverSecrets = useServingRuntimeSecrets(namespace, { refreshRate: POLL_INTERVAL });
  const projectSharingRB = useProjectSharing(namespace, { refreshRate: POLL_INTERVAL });

  const groups = useGroups();
  const projectHardwareProfiles = useWatchHardwareProfiles(namespace);

  const { localQueues } = useProjectKueueInfo(project, namespace);
  const pageName = 'project details';

  const filterTokens = React.useCallback(
    (servingRuntimeName?: string): SecretKind[] => {
      if (!namespace || !servingRuntimeName) {
        return [];
      }
      const { serviceAccountName } = getTokenNames(servingRuntimeName, namespace);

      const secrets = serverSecrets.data.filter(
        (secret) =>
          secret.metadata.annotations?.['kubernetes.io/service-account.name'] ===
          serviceAccountName,
      );

      return secrets;
    },
    [namespace, serverSecrets],
  );

  const projectsEnabled = useIsAreaAvailable(SupportedArea.DS_PROJECTS_VIEW).status;
  const pipelinesEnabled = useIsAreaAvailable(SupportedArea.DS_PIPELINES).status;

  const contextValue = React.useMemo(
    () =>
      project
        ? {
            currentProject: project,
            notebooks,
            pvcs,
            connections,
            servingRuntimes,
            servingRuntimeTemplates,
            servingRuntimeTemplateOrder,
            servingRuntimeTemplateDisablement,
            inferenceServices,
            filterTokens,
            serverSecrets,
            projectSharingRB,
            groups,
            projectHardwareProfiles,
            localQueues,
            kueueStatusByNotebookName,
            isKueueLoaded,
          }
        : null,
    [
      project,
      notebooks,
      kueueStatusByNotebookName,
      isKueueLoaded,
      pvcs,
      connections,
      servingRuntimes,
      servingRuntimeTemplates,
      servingRuntimeTemplateOrder,
      servingRuntimeTemplateDisablement,
      inferenceServices,
      filterTokens,
      serverSecrets,
      projectSharingRB,
      groups,
      projectHardwareProfiles,
      localQueues,
    ],
  );

  const currentProjectValue = React.useMemo(
    () => (project ? { currentProject: project } : undefined),
    [project],
  );

  const localQueuesValue = React.useMemo(() => ({ localQueues }), [localQueues]);

  const projectHardwareProfilesValue = React.useMemo(
    () => ({ projectHardwareProfiles }),
    [projectHardwareProfiles],
  );

  if (!project || !contextValue || !currentProjectValue) {
    if (projectsEnabled && projects.length === 0) {
      // No projects, but we do have the projects view -- navigate them so they can go through normal flows
      return <Navigate to="/projects" replace />;
    }

    return (
      <InvalidProject
        namespace={namespace}
        title={`Problem loading ${pageName}`}
        syncWorkingProject={false}
        getRedirectPath={(ns) => `/projects/${ns}`}
      />
    );
  }

  if (
    unifiedProjectSelectorEnabled &&
    !hasMountedRef.current &&
    activeProject &&
    activeProject.name !== project.metadata.name
  ) {
    return <Navigate to="/projects" replace />;
  }

  // Shared contexts (ui-core) expose individual fields so feature packages can consume
  // them without depending on the full ProjectDetailsContext from internal.
  return (
    <CurrentProjectContext.Provider value={currentProjectValue}>
      <LocalQueuesContext.Provider value={localQueuesValue}>
        <ProjectHardwareProfilesContext.Provider value={projectHardwareProfilesValue}>
          <ProjectDetailsContext.Provider value={contextValue}>
            {pipelinesEnabled ? (
              <PipelineContextProvider
                namespace={project.metadata.name}
                syncPreferredProject={!unifiedProjectSelectorEnabled}
              >
                <Outlet />
              </PipelineContextProvider>
            ) : (
              <Outlet />
            )}
          </ProjectDetailsContext.Provider>
        </ProjectHardwareProfilesContext.Provider>
      </LocalQueuesContext.Provider>
    </CurrentProjectContext.Provider>
  );
};

export default ProjectDetailsContextProvider;
