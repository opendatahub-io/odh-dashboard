import { mergeRequestInit, type K8sAPIOptions } from '@odh-dashboard/k8s-core';

export type GatewayOption = {
  name: string;
  namespace: string;
  listener?: string; // Listener should be available from API but not from a gateway Ref
  status?: 'Ready' | 'NotReady' | 'Unknown'; // Same deal as listener status ^
  displayName?: string;
  description?: string;
  maas?: boolean;
};

const gatewayDiscoveryPaths = [
  '/maas/api/v1/gateways',
  '/api/service/model-serving/api/v1/gateways',
] as const;

const isAbortError = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';

const fetchGatewayResponse = async (
  query: string,
  request: RequestInit,
  paths: readonly string[] = gatewayDiscoveryPaths,
): Promise<Response> => {
  for (const path of paths) {
    let response: Response;
    try {
      response = await fetch(`${path}${query}`, request);
    } catch (error: unknown) {
      if (isAbortError(error)) {
        throw error;
      }
      continue;
    }
    if (response.ok) {
      const contentType = response.headers.get('content-type');
      if (path === gatewayDiscoveryPaths[0] && contentType && !contentType.includes('json')) {
        continue;
      }
      return response;
    }
    // A 404 means this deployment does not expose the MaaS route yet. Server
    // errors can indicate that the optional MaaS BFF is unavailable. Do not
    // hide authentication or validation failures behind the legacy endpoint.
    if (response.status !== 404 && response.status < 500) {
      throw new Error('Gateway discovery failed.');
    }
  }
  throw new Error('Gateway discovery failed.');
};

export const isGatewayOption = (value: unknown): value is GatewayOption => {
  if (!value || typeof value !== 'object') {
    return false;
  }
  if (!('name' in value) || typeof value.name !== 'string' || !value.name.trim()) {
    return false;
  }
  if (!('namespace' in value) || typeof value.namespace !== 'string' || !value.namespace.trim()) {
    return false;
  }
  return (
    ['listener', 'displayName', 'description'].every(
      (key) => Reflect.get(value, key) === undefined || typeof Reflect.get(value, key) === 'string',
    ) &&
    (!('maas' in value) || typeof value.maas === 'boolean') &&
    (!('status' in value) ||
      value.status === undefined ||
      (typeof value.status === 'string' && ['Ready', 'NotReady', 'Unknown'].includes(value.status)))
  );
};

export const getGatewayOptions = async (
  namespace: string,
  opts?: K8sAPIOptions,
  useMaaSMultiTenancy = true,
): Promise<GatewayOption[]> => {
  if (!namespace.trim()) {
    throw new Error('Namespace is required for gateway discovery.');
  }
  const request = mergeRequestInit(opts, { method: 'GET' });
  const query = `?${new URLSearchParams({ namespace }).toString()}`;
  const httpResponse = await fetchGatewayResponse(
    query,
    request,
    useMaaSMultiTenancy ? gatewayDiscoveryPaths : [gatewayDiscoveryPaths[1]],
  );
  const response: unknown = await httpResponse.json().catch((error: unknown) => {
    if (
      typeof error === 'object' &&
      error !== null &&
      'name' in error &&
      error.name === 'AbortError'
    ) {
      throw error;
    }
    throw new Error('Invalid response from gateway discovery API.');
  });
  if (!response || typeof response !== 'object') {
    throw new Error('Invalid response from gateway discovery API.');
  }
  if ('statusCode' in response) {
    throw new Error('Gateway discovery failed.');
  }
  if (!('gateways' in response) || !Array.isArray(response.gateways)) {
    throw new Error('Invalid response from gateway discovery API.');
  }
  if (!response.gateways.every(isGatewayOption)) {
    throw new Error('Invalid response from gateway discovery API.');
  }
  return response.gateways;
};
