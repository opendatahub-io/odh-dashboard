import type { Connection } from '~/app/types';

export const statusVariant: Record<Connection['status']['state'], 'success' | 'danger'> = {
  ready: 'success',
  ingestion_not_ready: 'danger',
  not_ready: 'danger',
};

export const isValidTimestamp = (timestamp?: string): timestamp is string =>
  Boolean(timestamp && !Number.isNaN(new Date(timestamp).getTime()));

export const hasVerificationOutcome = (connection: Connection): boolean =>
  connection.status.state !== 'not_ready' || Boolean(connection.status.message);

/**
 * A connection is considered unverified when it was modified after the last
 * recorded verification result.
 */
export const VERIFICATION_TIMESTAMP_TOLERANCE_MS = 1000;

export const isVerificationStale = (connection: Connection): boolean => {
  if (
    !isValidTimestamp(connection.metadata.updated_at) ||
    !isValidTimestamp(connection.status.updated_at)
  ) {
    return false;
  }
  const metadataUpdatedAt = new Date(connection.metadata.updated_at).getTime();
  const statusUpdatedAt = new Date(connection.status.updated_at).getTime();
  // DCH updates status.updated_at and metadata.updated_at separately during a
  // readiness check. With second-precision timestamps, the metadata timestamp
  // can be up to one second later even though no resource edit occurred.
  return metadataUpdatedAt - statusUpdatedAt > VERIFICATION_TIMESTAMP_TOLERANCE_MS;
};
