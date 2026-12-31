import * as React from 'react';
import useFetchState, {
  FetchState,
  NotReadyError,
} from '@odh-dashboard/ui-core/hooks/useFetchState';
import { ClusterQueueKind } from '#~/k8sTypes';
import useDistributedWorkloadsEnabled from '#~/concepts/distributedWorkloads/useDistributedWorkloadsEnabled';
import { listClusterQueues } from '#~/api';
import { fetchProjectClusterQueues } from '#~/services/clusterQueuesService';

const useClusterQueues = (
  namespace: string,
  canListAll: boolean,
  accessLoaded: boolean,
  refreshRate = 0,
): FetchState<ClusterQueueKind[]> => {
  const dwEnabled = useDistributedWorkloadsEnabled();
  const projectNamespace = canListAll ? undefined : namespace;
  return useFetchState<ClusterQueueKind[]>(
    React.useCallback(() => {
      if (!dwEnabled) {
        return Promise.reject(new NotReadyError('Workload metrics is not enabled'));
      }
      if (!accessLoaded) {
        return Promise.reject(new NotReadyError('Access review is not loaded'));
      }
      return projectNamespace ? fetchProjectClusterQueues(projectNamespace) : listClusterQueues();
    }, [dwEnabled, accessLoaded, projectNamespace]),
    [],
    { refreshRate, initialPromisePurity: true },
  );
};

export default useClusterQueues;
