import * as React from 'react';

/** Serving discovery and watch transport supplied by single-backend hosts. */
export type DeploymentApi = {
  group: string;
  resource: string;
  resources: Readonly<Partial<Record<string, readonly string[]>>>;
  /** Present while discovery is pending or cannot supply the API's verbs. */
  discovery?:
    | { status: 'pending' | 'disabled' }
    | { status: 'missing' | 'denied' | 'failed'; message: string };
  /** Fetches Kubernetes lists and HTTP watch streams through the host transport. */
  watchFetch?: (path: string, options: RequestInit) => Promise<Response>;
  /** Changes when discovery is retried so stopped watches start a fresh list and watch. */
  discoveryAttempt?: number;
  retryDiscovery?: () => void;
};

export const DeploymentApiContext = React.createContext<DeploymentApi | undefined>(undefined);

export const useDeploymentApi = (): DeploymentApi | undefined =>
  React.useContext(DeploymentApiContext);
