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
        return response.data;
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
        const failedChecks = Array.isArray(response.metadata?.failedChecks)
          ? // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
            (response.metadata.failedChecks as NamespaceAccessFailure[])
          : [];
        return { namespaces: response.data, failedChecks };
      }
      throw new Error('Invalid response format');
    });
