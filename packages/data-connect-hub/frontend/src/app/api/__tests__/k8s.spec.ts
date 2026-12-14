import { restCREATE } from 'mod-arch-core';
import { describe, expect, it, jest } from '@jest/globals';
import { getNamespacesWithAccess } from '~/app/api/k8s';
import type { NamespaceAccessCheck, NamespaceAccessFailure, NamespaceKind } from '~/app/types';

jest.mock('mod-arch-core', () => {
  const { jest: jestMock } = require('@jest/globals') as typeof import('@jest/globals');
  return {
    ...jestMock.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
    handleRestFailures: jestMock.fn((request: Promise<unknown>) => request),
    restCREATE: jestMock.fn(),
  };
});

const mockRestCREATE = jest.mocked(restCREATE);

const checks: NamespaceAccessCheck[] = [
  { verb: 'create', group: 'dataconnecthub.opendatahub.io', resource: 'data-connections' },
];

const namespaces: NamespaceKind[] = [
  { name: 'project-a' },
  { name: 'project-b', displayName: 'Project B' },
];

const failure: NamespaceAccessFailure = {
  namespace: 'project-a',
  verb: 'create',
  group: 'dataconnecthub.opendatahub.io',
  resource: 'data-connections',
  message: 'access checks did not complete before the timeout',
};

describe('getNamespacesWithAccess', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns no failures when metadata is absent', async () => {
    mockRestCREATE.mockResolvedValue({ data: namespaces });

    await expect(getNamespacesWithAccess('')({}, checks)).resolves.toEqual({
      namespaces,
      failedChecks: [],
    });
  });

  it('preserves a valid empty failedChecks array', async () => {
    mockRestCREATE.mockResolvedValue({ data: namespaces, metadata: { failedChecks: [] } });

    await expect(getNamespacesWithAccess('')({}, checks)).resolves.toEqual({
      namespaces,
      failedChecks: [],
    });
  });

  it('returns validated failures when present', async () => {
    mockRestCREATE.mockResolvedValue({ data: namespaces, metadata: { failedChecks: [failure] } });

    await expect(getNamespacesWithAccess('')({}, checks)).resolves.toEqual({
      namespaces,
      failedChecks: [failure],
    });
  });

  it.each<{ name: string; metadata: Record<string, unknown> }>([
    { name: 'a non-array failedChecks', metadata: { failedChecks: 'timeout' } },
    { name: 'an object failedChecks', metadata: { failedChecks: { message: 'boom' } } },
    { name: 'a null entry', metadata: { failedChecks: [null] } },
    {
      name: 'a non-string field',
      metadata: { failedChecks: [{ ...failure, message: 3 }] },
    },
    {
      name: 'a missing required field',
      metadata: { failedChecks: [{ namespace: 'project-a', verb: 'get', group: 'g' }] },
    },
  ])('rejects $name with the invalid response error', async ({ metadata }) => {
    mockRestCREATE.mockResolvedValue({ data: namespaces, metadata });

    await expect(getNamespacesWithAccess('')({}, checks)).rejects.toThrow(
      'Invalid response format',
    );
  });

  it('rejects a non-mod-arch response', async () => {
    mockRestCREATE.mockResolvedValue({});

    await expect(getNamespacesWithAccess('')({}, checks)).rejects.toThrow(
      'Invalid response format',
    );
  });
});
