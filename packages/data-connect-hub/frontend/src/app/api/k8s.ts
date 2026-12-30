import {
  APIOptions,
  handleRestFailures,
  UserSettings,
  isModArchResponse,
  restCREATE,
  restGET,
} from 'mod-arch-core';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import {
  NamespaceAccessCheck,
  NamespaceAccessFailure,
  NamespaceKind,
  NamespacesWithAccess,
} from '~/app/types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const isNamespaceKind = (value: unknown): value is NamespaceKind =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  (value.displayName === undefined || typeof value.displayName === 'string');

/**
 * Validates the namespace list returned by the BFF. The wizard and connection pages call `.find()`
 * and read `name`/`displayName` while rendering, so a null list or a null/malformed entry must be
 * rejected here rather than thrown during render.
 */
const parseNamespaces = (data: unknown): NamespaceKind[] => {
  if (!Array.isArray(data) || !data.every(isNamespaceKind)) {
    throw new Error('Invalid response format');
  }
  return data;
};

const isNamespaceAccessFailure = (value: unknown): value is NamespaceAccessFailure =>
  isRecord(value) &&
  typeof value.namespace === 'string' &&
  typeof value.verb === 'string' &&
  typeof value.group === 'string' &&
  typeof value.resource === 'string' &&
  typeof value.message === 'string';

/**
 * Validates the `metadata.failedChecks` payload. Absent metadata means no failures were reported;
 * when metadata is present, `failedChecks` must be an array of fully-formed failure records.
 * Rejecting malformed metadata keeps the wizard from silently dropping its incomplete-list warning.
 */
const parseFailedChecks = (
  metadata: Record<string, unknown> | undefined,
): NamespaceAccessFailure[] => {
  if (metadata === undefined) {
    return [];
  }
  const failedChecks = metadata.failedChecks;
  if (!Array.isArray(failedChecks) || !failedChecks.every(isNamespaceAccessFailure)) {
    throw new Error('Invalid response format');
  }
  return failedChecks;
};

export const getUser =
  (hostPath: string) =>
  (opts: APIOptions): Promise<UserSettings> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/user`, {}, opts),
    ).then((response) => {
      if (isModArchResponse<UserSettings>(response)) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const getNamespaces =
  (hostPath: string) =>
  (opts: APIOptions): Promise<NamespaceKind[]> =>
    handleRestFailures(
      restGET(hostPath, `${URL_PREFIX}/api/${BFF_API_VERSION}/namespaces`, {}, opts),
    ).then((response) => {
      if (isModArchResponse<NamespaceKind[]>(response)) {
        return parseNamespaces(response.data);
      }
      throw new Error('Invalid response format');
    });

export const getNamespacesWithAccess =
  (hostPath: string) =>
  (opts: APIOptions, checks: NamespaceAccessCheck[]): Promise<NamespacesWithAccess> =>
    handleRestFailures(
      restCREATE(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/namespaces/access`,
        { checks },
        {},
        opts,
      ),
    ).then((response) => {
      if (isModArchResponse<NamespaceKind[]>(response)) {
        const namespaces = parseNamespaces(response.data);
        const failedChecks = parseFailedChecks(response.metadata);
        return { namespaces, failedChecks };
      }
      throw new Error('Invalid response format');
    });
