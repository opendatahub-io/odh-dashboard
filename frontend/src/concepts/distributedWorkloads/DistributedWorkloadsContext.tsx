import * as React from 'react';
import { Bullseye, Alert, Spinner } from '@patternfly/react-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useAccessReview } from '@odh-dashboard/plugin-core/host-api';
import { getDisplayNameFromK8sResource } from '@odh-dashboard/k8s-core';
import { FetchStateObject } from '@odh-dashboard/ui-core/hooks/useFetch';
import { DEFAULT_LIST_FETCH_STATE } from '@odh-dashboard/ui-core/utilities/fetchState';
import { RefreshIntervalValue } from '@odh-dashboard/ui-core/utilities/metrics';
import { MetricsCommonContext } from '@odh-dashboard/ui-core/contexts/MetricsCommonContext';
import { conditionalArea } from '@odh-dashboard/ui-core/components/conditionalArea';
import { useMakeFetchObject } from '@odh-dashboard/ui-core/hooks/useMakeFetchObject';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { ClusterQueueModel } from '@odh-dashboard/k8s-core/api/models';
import { ClusterQueueKind, LocalQueueKind, WorkloadKind } from '#~/k8sTypes';
import useSyncPreferredProject from '#~/concepts/projects/useSyncPreferredProject';
import { verbModelAccess } from '#~/concepts/userSSAR/utils';
import { ProjectsContext, byName } from '#~/concepts/projects/ProjectsContext';
import {
  DEFAULT_DW_PROJECT_CURRENT_METRICS,
  DWProjectCurrentMetrics,
  useDWProjectCurrentMetrics,
} from '#~/api';
import PermissionsNotSet from './PermissionsNotSet';
import useClusterQueues from './useClusterQueues';
import useLocalQueues from './useLocalQueues';
import useWorkloads from './useWorkloads';

type DistributedWorkloadsContextType = {
  clusterQueues: FetchStateObject<ClusterQueueKind[]>;
  localQueues: FetchStateObject<LocalQueueKind[]>;
  workloads: FetchStateObject<WorkloadKind[]>;
  projectCurrentMetrics: DWProjectCurrentMetrics;
  refreshAllData: () => void;
  namespace: string;
  projectDisplayName: string;
  cqExists: boolean;
};

type DistributedWorkloadsContextProviderProps = {
  children: React.ReactNode;
  namespace: string;
};

export const DistributedWorkloadsContext = React.createContext<DistributedWorkloadsContextType>({
  clusterQueues: DEFAULT_LIST_FETCH_STATE,
  localQueues: DEFAULT_LIST_FETCH_STATE,
  workloads: DEFAULT_LIST_FETCH_STATE,
  projectCurrentMetrics: DEFAULT_DW_PROJECT_CURRENT_METRICS,
  refreshAllData: () => undefined,
  namespace: '',
  projectDisplayName: '',
  cqExists: false,
});

export const DistributedWorkloadsContextProvider =
  conditionalArea<DistributedWorkloadsContextProviderProps>(
    SupportedArea.DISTRIBUTED_WORKLOADS,
    true,
  )(({ children, namespace }) => {
    const { projects } = React.useContext(ProjectsContext);
    const project = projects.find(byName(namespace)) ?? null;
    useSyncPreferredProject(project);

    const { currentRefreshInterval } = React.useContext(MetricsCommonContext);

    const refreshRate = RefreshIntervalValue[currentRefreshInterval];

    // TODO mturley implement lazy loading, let the context consumers tell us what data they need and make the other ones throw a NotReadyError

    const localQueues = useMakeFetchObject<LocalQueueKind[]>(
      useLocalQueues(namespace, refreshRate),
    );

    const [canListClusterQueues, accessLoaded] = useAccessReview(
      verbModelAccess('list', ClusterQueueModel),
    );

    const allClusterQueues = useMakeFetchObject<ClusterQueueKind[]>(
      useClusterQueues(namespace, canListClusterQueues, accessLoaded, refreshRate),
    );

    const validCQExists =
      allClusterQueues.data.some((cq) => cq.spec.resourceGroups?.length) ||
      (!canListClusterQueues && localQueues.data.length === 0);

    const clusterQueues = {
      ...allClusterQueues,
      data: allClusterQueues.data.filter(
        (cq) =>
          localQueues.data.some((lq) => lq.spec.clusterQueue === cq.metadata?.name) &&
          cq.spec.resourceGroups?.length,
      ),
    };

    const workloads = useMakeFetchObject<WorkloadKind[]>(useWorkloads(namespace, refreshRate));

    const projectCurrentMetrics = useDWProjectCurrentMetrics(
      workloads.data,
      namespace,
      refreshRate,
    );

    const clusterQueuesRefresh = clusterQueues.refresh;
    const localQueuesRefresh = localQueues.refresh;
    const workloadsRefresh = workloads.refresh;
    const projectCurrentMetricsRefresh = projectCurrentMetrics.refresh;

    const refreshAllData = React.useCallback(() => {
      clusterQueuesRefresh();
      localQueuesRefresh();
      workloadsRefresh();
      projectCurrentMetricsRefresh();
    }, [clusterQueuesRefresh, localQueuesRefresh, workloadsRefresh, projectCurrentMetricsRefresh]);

    const fetchError = [clusterQueues, workloads, projectCurrentMetrics].find(
      ({ error }) => !!error,
    )?.error;

    if (fetchError) {
      const errorCode = getGenericErrorCode(fetchError);
      if (errorCode === 403) {
        return <PermissionsNotSet />;
      }

      return (
        <Bullseye>
          <Alert title="Workload metrics load error" variant="danger" isInline>
            {fetchError.message}
          </Alert>
        </Bullseye>
      );
    }

    if (!project) {
      return (
        <Bullseye>
          <Spinner />
        </Bullseye>
      );
    }

    return (
      <DistributedWorkloadsContext.Provider
        value={{
          clusterQueues,
          localQueues,
          workloads,
          projectCurrentMetrics,
          refreshAllData,
          namespace,
          projectDisplayName: getDisplayNameFromK8sResource(project),
          cqExists: validCQExists,
        }}
      >
        {children}
      </DistributedWorkloadsContext.Provider>
    );
  });
