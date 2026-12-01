import * as React from 'react';
import type { K8sAPIOptions } from '@odh-dashboard/k8s-core';
import type { GatewayOption } from '../api/gatewayDiscovery';

/** Only the Visibility API fields needed to enrich deployment queue positions. */
export type PendingDeploymentWorkloads = {
  items: { metadata: { name: string }; positionInLocalQueue: number }[];
};

/** Serving API discovery supplied by the host. */
export type ModelResourceApi = {
  platformId?: string;
  group: string;
  resource: string;
  resources: Readonly<Partial<Record<string, readonly string[]>>>;
  /** Present while discovery is pending or cannot supply the API's verbs. */
  discovery?:
    | { status: 'pending' | 'disabled' }
    | { status: 'missing' | 'denied' | 'failed'; message: string };
  retryDiscovery?: () => void;
};

/** Optional serving services supplied by the host, never by a serving spoke. */
export type ModelServingDataServices = {
  modelResourceApi?: ModelResourceApi;
  getGatewayOptions?: (namespace: string, opts?: K8sAPIOptions) => Promise<GatewayOption[]>;
  getPendingWorkloads?: (
    namespace: string,
    localQueueName: string,
    opts?: K8sAPIOptions,
  ) => Promise<PendingDeploymentWorkloads>;
};

export const ModelServingDataContext = React.createContext<ModelServingDataServices>({});

export const useModelResourceApi = (): ModelResourceApi | undefined =>
  React.useContext(ModelServingDataContext).modelResourceApi;
