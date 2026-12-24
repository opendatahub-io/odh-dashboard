/* eslint-disable camelcase */
import type { DchConnection, DchConnectionType } from '@odh-dashboard/data-connect-hub/types';

export const mockDchConnectionType = (
  namespace: string,
  overrides: Partial<DchConnectionType> = {},
): DchConnectionType => ({
  metadata: {
    id: '550e8400-e29b-41d4-a716-446655440003',
    tenant_id: namespace,
    created_at: '2026-09-08T16:00:00Z',
    updated_at: '2026-09-08T16:00:00Z',
  },
  resource: {
    name: 'PostgreSQL',
    provider: 'postgresql',
    description: 'Connect to a PostgreSQL database.',
    credentials_fields: [],
  },
  status: { flight_ready: false },
  ...overrides,
});

export const mockDchConnection = (
  namespace: string,
  overrides: Partial<DchConnection> = {},
): DchConnection => ({
  metadata: { id: `${namespace}-connection`, tenant_id: namespace },
  resource: {
    name: `${namespace} warehouse`,
    data_connection_type_id: mockDchConnectionType(namespace).metadata.id,
    data_connection_type: mockDchConnectionType(namespace),
    format: 'tabular',
    credentials_ref: { secret: `${namespace}-credentials` },
    properties: {},
  },
  status: { state: 'not_ready' },
  ...overrides,
});
