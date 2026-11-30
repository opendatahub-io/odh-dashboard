import { isK8sStatus, K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';

const optionalMissingResources = [
  '/apis/template.openshift.io/v1/namespaces/',
  '/apis/infrastructure.opendatahub.io/v1/namespaces/',
];

/**
 * Same-origin Kubernetes transport. HTTP failures carry a Kubernetes status so watches can
 * act on the response code. Network failures and aborts preserve the fetch rejection.
 */
export const k8sFetch = async (url: string, options?: RequestInit): Promise<Response> => {
  const response = await fetch(`/api/k8s${url}`, options);
  if (
    response.status === 404 &&
    (!options?.method || options.method.toUpperCase() === 'GET') &&
    optionalMissingResources.some((resourcePath) => url.startsWith(resourcePath))
  ) {
    return new Response(JSON.stringify({ apiVersion: 'v1', kind: 'List', items: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => undefined);
    if (isK8sStatus(body)) {
      throw new K8sStatusError({ ...body, code: response.status });
    }
    throw new K8sStatusError({
      apiVersion: 'v1',
      kind: 'Status',
      status: 'Failure',
      code: response.status,
      reason: response.statusText,
      message: `Kubernetes request failed (HTTP ${response.status})`,
    });
  }
  return response;
};
