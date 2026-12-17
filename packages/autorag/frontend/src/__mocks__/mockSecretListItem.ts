import type { DatabaseProvider } from '@odh-dashboard/autox-core/ui/api/k8s/types';
import { SecretListItem } from '~/app/types';

type MockSecretListItemOptions = {
  uuid?: string;
  name?: string;
  type?: string;
  data?: Record<string, string>;
  databaseProviders?: DatabaseProvider[];
  displayName?: string;
  description?: string;
  generatedBy?: string;
  maasSubscription?: string;
};

export const mockSecretListItem = ({
  uuid = 'secret-uuid-123',
  name = 'test-secret',
  type,
  data = {
    AWS_ACCESS_KEY_ID: '[REDACTED]',
    AWS_SECRET_ACCESS_KEY: '[REDACTED]',
    AWS_DEFAULT_REGION: '[REDACTED]',
    AWS_S3_ENDPOINT: '[REDACTED]',
  },
  databaseProviders,
  displayName,
  description,
  generatedBy,
  maasSubscription,
}: MockSecretListItemOptions = {}): SecretListItem => ({
  uuid,
  name,
  ...(type && { type }),
  data,
  ...(databaseProviders && { databaseProviders }),
  ...(displayName && { displayName }),
  ...(description && { description }),
  ...(generatedBy && { generatedBy }),
  ...(maasSubscription && { maasSubscription }),
});

export const mockStorageSecret = (overrides: MockSecretListItemOptions = {}): SecretListItem =>
  mockSecretListItem({
    type: 's3',
    data: {
      AWS_ACCESS_KEY_ID: '[REDACTED]',
      AWS_SECRET_ACCESS_KEY: '[REDACTED]',
      AWS_DEFAULT_REGION: '[REDACTED]',
      AWS_S3_ENDPOINT: '[REDACTED]',
    },
    ...overrides,
  });

export const mockOGXSecret = (overrides: MockSecretListItemOptions = {}): SecretListItem =>
  mockSecretListItem({
    type: 'ogx',
    data: {
      OGX_CLIENT_API_KEY: '[REDACTED]',
      OGX_CLIENT_BASE_URL: '[REDACTED]',
    },
    ...overrides,
  });

export const mockMaaSSecret = (overrides: MockSecretListItemOptions = {}): SecretListItem =>
  mockSecretListItem({
    type: 'maas',
    data: {
      MAAS_API_KEY: '[REDACTED]',
      MAAS_BASE_URL: '[REDACTED]',
    },
    ...overrides,
  });

export const mockVectorDbSecret = (overrides: MockSecretListItemOptions = {}): SecretListItem =>
  mockSecretListItem({
    type: 'vector-db',
    databaseProviders: ['milvus'],
    data: {
      MILVUS_URI: '[REDACTED]',
    },
    ...overrides,
  });

export const mockPgvectorSecret = (overrides: MockSecretListItemOptions = {}): SecretListItem =>
  mockSecretListItem({
    type: 'vector-db',
    databaseProviders: ['pgvector'],
    data: {
      PGVECTOR_HOST: '[REDACTED]',
      PGVECTOR_PORT: '[REDACTED]',
      PGVECTOR_DB: '[REDACTED]',
      PGVECTOR_USER: '[REDACTED]',
      PGVECTOR_PASSWORD: '[REDACTED]',
    },
    ...overrides,
  });
