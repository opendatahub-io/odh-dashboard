import { APIOptions, handleRestFailures, isModArchResponse, restGET } from 'mod-arch-core';
import { BFF_API_VERSION, URL_PREFIX } from '~/app/utilities/const';
import {
  Connection,
  ConnectedAsset,
  ConnectionType,
  ConnectionNameAvailability,
  CreateConnectionRequest,
  ConnectionCredentials,
  TestCredentialsRequest,
  UpdateConnectionRequest,
} from '~/app/types';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getResponseErrorMessage = (body: string, status: number): string => {
  try {
    const parsed: unknown = JSON.parse(body);
    if (isRecord(parsed)) {
      if (isRecord(parsed.error) && typeof parsed.error.message === 'string') {
        return parsed.error.message;
      }
      if (typeof parsed.message === 'string') {
        return parsed.message;
      }
    }
  } catch {
    // Fall back to the raw response for non-JSON errors.
  }
  return body || `Request failed with status ${status}`;
};

export class ConnectionApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ConnectionApiError';
    this.status = status;
  }
}

export const isConnectionAccessForbidden = (error?: Error): error is ConnectionApiError =>
  error instanceof ConnectionApiError && error.status === 403;

const requireNoContent = async (response: Response): Promise<void> => {
  if (response.status === 204) {
    return;
  }
  const body = await response.text();
  throw new Error(getResponseErrorMessage(body, response.status));
};

const isConnection = (value: unknown): value is Connection => {
  if (
    !isRecord(value) ||
    !isRecord(value.metadata) ||
    !isRecord(value.resource) ||
    !isRecord(value.status)
  ) {
    return false;
  }
  return (
    typeof value.metadata.id === 'string' &&
    value.metadata.id.length > 0 &&
    (value.metadata.tenant_id === undefined || typeof value.metadata.tenant_id === 'string') &&
    (value.metadata.created_at === undefined || typeof value.metadata.created_at === 'string') &&
    (value.metadata.updated_at === undefined || typeof value.metadata.updated_at === 'string') &&
    typeof value.resource.name === 'string' &&
    (value.resource.description === undefined ||
      value.resource.description === null ||
      typeof value.resource.description === 'string') &&
    typeof value.resource.data_connection_type_id === 'string' &&
    (value.resource.data_connection_type === undefined ||
      isConnectionType(value.resource.data_connection_type)) &&
    (value.resource.format === 'tabular' || value.resource.format === 'binary') &&
    isRecord(value.resource.credentials_ref) &&
    typeof value.resource.credentials_ref.secret === 'string' &&
    (value.resource.properties === undefined ||
      (isRecord(value.resource.properties) &&
        Object.entries(value.resource.properties).every(
          ([key, propertyValue]) => typeof key === 'string' && typeof propertyValue === 'string',
        ))) &&
    (value.status.state === 'ready' ||
      value.status.state === 'ingestion_not_ready' ||
      value.status.state === 'not_ready') &&
    (value.status.message === undefined || typeof value.status.message === 'string') &&
    (value.status.updated_at === undefined || typeof value.status.updated_at === 'string')
  );
};

const isConnectionTypeField = (value: unknown): boolean =>
  isRecord(value) &&
  typeof value.name === 'string' &&
  typeof value.label === 'string' &&
  typeof value.required === 'boolean' &&
  typeof value.type === 'string' &&
  (value.description === undefined || typeof value.description === 'string') &&
  (value.default_value === undefined || typeof value.default_value === 'string') &&
  (value.sensitive === undefined || typeof value.sensitive === 'boolean') &&
  (value.multiple === undefined || typeof value.multiple === 'boolean') &&
  (value.enum_values === undefined ||
    value.enum_values === null ||
    (Array.isArray(value.enum_values) &&
      value.enum_values.every(
        (item) =>
          isRecord(item) && typeof item.value === 'string' && typeof item.label === 'string',
      )));

const isConnectionType = (value: unknown): value is ConnectionType =>
  isRecord(value) &&
  isRecord(value.metadata) &&
  isRecord(value.resource) &&
  typeof value.metadata.id === 'string' &&
  (value.metadata.tenant_id === undefined || typeof value.metadata.tenant_id === 'string') &&
  typeof value.resource.name === 'string' &&
  typeof value.resource.provider === 'string' &&
  (value.resource.description === undefined || typeof value.resource.description === 'string') &&
  Array.isArray(value.resource.credentials_fields) &&
  value.resource.credentials_fields.every(isConnectionTypeField) &&
  (value.status === undefined ||
    (isRecord(value.status) && typeof value.status.flight_ready === 'boolean'));

export const getConnections =
  (hostPath: string) =>
  async (
    opts: APIOptions,
    namespace: string,
    options?: { resolveConnectionTypes: boolean },
  ): Promise<Connection[]> => {
    const searchParams = new URLSearchParams({ namespace });
    if (options?.resolveConnectionTypes) {
      searchParams.set('resolve_connection_types', 'true');
    }
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (
      isModArchResponse<unknown>(parsed) &&
      Array.isArray(parsed.data) &&
      parsed.data.every(isConnection)
    ) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const getConnectionNameAvailability =
  (hostPath: string) =>
  async (
    opts: APIOptions,
    namespace: string,
    name: string,
    checkSecretNames = true,
  ): Promise<ConnectionNameAvailability> => {
    const searchParams = new URLSearchParams({ namespace, name });
    if (!checkSecretNames) {
      searchParams.set('check_secret_names', 'false');
    }
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connection-name-availability?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (
      isModArchResponse<unknown>(parsed) &&
      isRecord(parsed.data) &&
      typeof parsed.data.available === 'boolean' &&
      Array.isArray(parsed.data.conflicts_with) &&
      parsed.data.conflicts_with.every((conflict) => typeof conflict === 'string')
    ) {
      return parsed.data as ConnectionNameAvailability;
    }
    throw new Error('Invalid response format');
  };

const isConnectedAsset = (value: unknown): value is ConnectedAsset =>
  isRecord(value) &&
  typeof value.uuid === 'string' &&
  value.uuid.length > 0 &&
  typeof value.name === 'string' &&
  value.name.length > 0 &&
  typeof value.display_name === 'string' &&
  value.display_name.length > 0 &&
  (value.description === undefined || typeof value.description === 'string') &&
  (value.owner === undefined || typeof value.owner === 'string') &&
  (value.asset_type === 'table' || value.asset_type === 'volume') &&
  typeof value.format === 'string' &&
  value.format.length > 0 &&
  typeof value.collection === 'string' &&
  value.collection.length > 0;

export const getConnectionAssets =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string, connectionId: string): Promise<ConnectedAsset[]> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}/assets?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (
      isModArchResponse<unknown>(parsed) &&
      Array.isArray(parsed.data) &&
      parsed.data.every(isConnectedAsset)
    ) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const getConnection =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string, connectionId: string): Promise<Connection | null> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (response.status === 404) {
      return null;
    }
    if (!response.ok) {
      throw new Error(getResponseErrorMessage(body, response.status));
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (isModArchResponse<unknown>(parsed) && isConnection(parsed.data)) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const getConnectionCredentials =
  (hostPath: string) =>
  async (
    opts: APIOptions,
    namespace: string,
    connectionId: string,
  ): Promise<ConnectionCredentials> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}/credentials?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
        cache: 'no-store',
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (
      isModArchResponse<unknown>(parsed) &&
      isRecord(parsed.data) &&
      isRecord(parsed.data.credentials) &&
      !Array.isArray(parsed.data.credentials) &&
      Object.entries(parsed.data.credentials).every(
        ([key, value]) => typeof key === 'string' && typeof value === 'string',
      )
    ) {
      return { credentials: parsed.data.credentials as Record<string, string> };
    }
    throw new Error('Invalid response format');
  };

export const getConnectionTypes =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string): Promise<ConnectionType[]> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connection-types?${searchParams.toString()}`,
      {
        method: 'GET',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (
      isModArchResponse<unknown>(parsed) &&
      Array.isArray(parsed.data) &&
      parsed.data.every(isConnectionType)
    ) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const createConnection =
  (hostPath: string) =>
  async (
    opts: APIOptions,
    namespace: string,
    request: CreateConnectionRequest,
  ): Promise<Connection> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections?${searchParams.toString()}`,
      {
        method: 'POST',
        headers: {
          ...opts.headers,
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: JSON.stringify(request),
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (isModArchResponse<unknown>(parsed) && isConnection(parsed.data)) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const updateConnection =
  (hostPath: string) =>
  async (
    opts: APIOptions,
    namespace: string,
    connectionId: string,
    request: UpdateConnectionRequest,
  ): Promise<Connection> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}?${searchParams.toString()}`,
      {
        method: 'PATCH',
        headers: {
          ...opts.headers,
          'Content-Type': 'application/json;charset=UTF-8',
        },
        body: JSON.stringify(request),
        signal: opts.signal,
      },
    );
    const body = await response.text();

    if (!response.ok) {
      throw new ConnectionApiError(getResponseErrorMessage(body, response.status), response.status);
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      throw new Error('Invalid response format');
    }
    if (isModArchResponse<unknown>(parsed) && isConnection(parsed.data)) {
      return parsed.data;
    }
    throw new Error('Invalid response format');
  };

export const getConnectionType =
  (hostPath: string) =>
  (opts: APIOptions, namespace: string, connectionTypeId: string): Promise<ConnectionType> =>
    handleRestFailures(
      restGET(
        hostPath,
        `${URL_PREFIX}/api/${BFF_API_VERSION}/connection-types/${encodeURIComponent(connectionTypeId)}`,
        { namespace },
        opts,
      ),
    ).then((response) => {
      if (
        isModArchResponse<unknown>(response) &&
        response.data &&
        isConnectionType(response.data)
      ) {
        return response.data;
      }
      throw new Error('Invalid response format');
    });

export const verifyConnection =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string, connectionId: string): Promise<void> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}/readiness?${searchParams.toString()}`,
      {
        method: 'POST',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    await requireNoContent(response);
  };

export const testCredentials =
  (hostPath: string) =>
  (opts: APIOptions, namespace: string, request: TestCredentialsRequest): Promise<void> =>
    fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/test/credentials?${new URLSearchParams({
        namespace,
      }).toString()}`,
      {
        method: 'POST',
        headers: {
          ...opts.headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
        signal: opts.signal,
      },
    ).then(requireNoContent);

export const deleteConnection =
  (hostPath: string) =>
  async (opts: APIOptions, namespace: string, connectionId: string): Promise<void> => {
    const searchParams = new URLSearchParams({ namespace });
    const response = await fetch(
      `${hostPath}${URL_PREFIX}/api/${BFF_API_VERSION}/connections/${encodeURIComponent(
        connectionId,
      )}?${searchParams.toString()}`,
      {
        method: 'DELETE',
        headers: opts.headers,
        signal: opts.signal,
      },
    );
    await requireNoContent(response);
  };
