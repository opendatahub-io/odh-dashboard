import axios from '@odh-dashboard/ui-core/utilities/axios';
import { ClusterQueueKind } from '#~/k8sTypes';

export const fetchProjectClusterQueues = (namespace: string): Promise<ClusterQueueKind[]> =>
  axios.get(`/api/clusterqueues/${namespace}`).then((response) => response.data);
