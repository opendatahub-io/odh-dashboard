import { describe, expect, it } from '@jest/globals';
import { isVerificationStale } from '~/app/utilities/connectionStatus';
import type { Connection } from '~/app/types';

const connection: Connection = {
  metadata: {
    id: '550e8400-e29b-41d4-a716-446655440001',
    updated_at: '2026-09-08T16:00:00Z',
  },
  resource: {
    name: 'warehouse',
    data_connection_type_id: '550e8400-e29b-41d4-a716-446655440003',
    format: 'tabular',
    credentials_ref: { secret: 'warehouse' },
  },
  status: { state: 'ready', updated_at: '2026-09-08T16:00:00Z' },
};

describe('isVerificationStale', () => {
  it('is false when the verification is newer than the connection update', () => {
    expect(
      isVerificationStale({
        ...connection,
        metadata: { ...connection.metadata, updated_at: '2026-09-07T16:00:00Z' },
      }),
    ).toBe(false);
  });

  it('is false when the timestamps match', () => {
    expect(isVerificationStale(connection)).toBe(false);
  });

  it('is false when the metadata timestamp trails verification by one second', () => {
    expect(
      isVerificationStale({
        ...connection,
        metadata: { ...connection.metadata, updated_at: '2026-09-08T16:00:01Z' },
      }),
    ).toBe(false);
  });

  it('is true when the connection was updated after the verification', () => {
    expect(
      isVerificationStale({
        ...connection,
        metadata: { ...connection.metadata, updated_at: '2026-09-08T16:00:02Z' },
      }),
    ).toBe(true);
  });

  it('is false when either timestamp is missing or invalid', () => {
    expect(isVerificationStale({ ...connection, status: { state: 'ready' } })).toBe(false);
    expect(
      isVerificationStale({
        ...connection,
        metadata: { ...connection.metadata, updated_at: 'not-a-date' },
      }),
    ).toBe(false);
  });
});
