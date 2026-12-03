import * as z from 'zod';
import {
  APIOptions,
  handleRestFailures,
  UserSettings,
  isModArchResponse,
  restGET,
} from 'mod-arch-core';
import { registryApiErrorFromResponse } from '~/app/api/dataRegistry';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import { ConnectionsResponse, NamespaceKind } from '~/app/types';
import { connectionsResponseSchema } from '~/app/schemas/connection.schema';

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

export type RegistryPermissions = {
  create: boolean;
  patch: boolean;
  delete: boolean;
};

const registryAccessResponseSchema = z.object({
  data: z.object({
    create: z.boolean(),
    patch: z.boolean(),
    delete: z.boolean(),
  }),
});

export const getRegistryAccess =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string): Promise<RegistryPermissions> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/registry-access?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    if (!response.ok) {
      throw await registryApiErrorFromResponse(response);
    }
    const body = await response.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    const result = registryAccessResponseSchema.safeParse(parsed);
    if (!result.success) {
      throw new Error('Invalid response format');
    }
    return result.data.data;
  };

export const getConnections =
  (hostPath: string) =>
  (opts: APIOptions, namespace: string): Promise<ConnectionsResponse> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(namespace)}`,
        {},
        opts,
      ),
    ).then((response) => {
      const result = connectionsResponseSchema.safeParse(response);
      if (result.success) {
        return result.data;
      }
      throw new Error('Invalid response format');
    });
