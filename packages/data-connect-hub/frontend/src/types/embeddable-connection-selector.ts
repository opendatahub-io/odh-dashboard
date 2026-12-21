import type { ReactNode } from 'react';
import type { Connection } from './connection';

export type ConnectionSelectorAvailability =
  | { status: 'checking' }
  | { status: 'available' }
  | {
      status: 'unavailable';
      reason: 'feature-flag' | 'remote' | 'backend' | 'permissions';
    };

/** Props shared by the host loader and the federated connection selector. */
export type EmbeddableConnectionSelectorProps = {
  /** Namespace from which connections are listed. */
  namespace: string;
  /** Whether the menu is rendered. Defaults to true. */
  isOpen?: boolean;
  /** Connection ID whose menu item is marked as selected. */
  selectedConnectionId?: string;
  /** Reports the selected connection and its namespace to the host. */
  onSelect?: (connection: Connection, namespace: string) => void;
  /** Rendered when the selector is unavailable. */
  unavailableFallback?: ReactNode;
  /** Receives feature, remote, permissions, and backend availability updates. */
  onAvailabilityChange?: (availability: ConnectionSelectorAvailability) => void;
};
