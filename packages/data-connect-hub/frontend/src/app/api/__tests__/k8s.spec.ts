import { restCREATE, restGET } from 'mod-arch-core';
import { describe, expect, it, jest } from '@jest/globals';
import { getNamespaces, getNamespacesWithAccess } from '~/app/api/k8s';
import type { NamespaceAccessCheck, NamespaceAccessFailure, NamespaceKind } from '~/app/types';

jest.mock('mod-arch-core', () => {
  const { jest: jestMock } = require('@jest/globals') as typeof import('@jest/globals');
  return {
    ...jestMock.requireActual<typeof import('mod-arch-core')>('mod-arch-core'),
    handleRestFailures: jestMock.fn((request: Promise<unknown>) => request),
    restCREATE: jestMock.fn(),
    restGET: jestMock.fn(),
  };
});

const mockRestCREATE = jest.mocked(restCREATE);
const mockRestGET = jest.mocked(restGET);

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

describe('getNamespaces', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns a valid namespace list', async () => {
    mockRestGET.mockResolvedValue({ data: namespaces });

    await expect(getNamespaces('')({})).resolves.toEqual(namespaces);
  });

  it.each<{ name: string; data: unknown }>([
    { name: 'null data', data: null },
    { name: 'non-array data', data: {} },
    { name: 'a null entry', data: [null] },
    { name: 'an entry without a name', data: [{ displayName: 'X' }] },
    { name: 'an entry with a non-string name', data: [{ name: 5 }] },
    { name: 'an entry with a non-string displayName', data: [{ name: 'a', displayName: 5 }] },
  ])('rejects $name with the invalid response error', async ({ data }) => {
    mockRestGET.mockResolvedValue({ data });

    await expect(getNamespaces('')({})).rejects.toThrow('Invalid response format');
  });
});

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
    { name: 'metadata without failedChecks', metadata: {} },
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

  it.each<{ name: string; data: unknown }>([
    { name: 'null data', data: null },
    { name: 'non-array data', data: {} },
    { name: 'a null namespace entry', data: [null] },
    { name: 'a namespace without a name', data: [{ displayName: 'X' }] },
    { name: 'a namespace with a non-string name', data: [{ name: 5 }] },
    { name: 'a namespace with a non-string displayName', data: [{ name: 'a', displayName: 5 }] },
  ])('rejects $name with the invalid response error', async ({ data }) => {
    mockRestCREATE.mockResolvedValue({ data });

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
