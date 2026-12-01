import { type ModelResourceApi } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import * as React from 'react';
import { K8sStatusError } from '@openshift/dynamic-plugin-sdk-utils';

import { LLMInferenceServiceModel } from '@odh-dashboard/llmd-serving/types';
import { k8sFetch } from './k8sFetch';

const { apiGroup, apiVersion, plural } = LLMInferenceServiceModel;
const groupVersion = `${apiGroup}/${apiVersion}`;

export type LLMdDiscovery =
  | NonNullable<ModelResourceApi['discovery']>
  | { status: 'available'; resources: Record<string, string[]> };

const pendingDiscovery: LLMdDiscovery = { status: 'pending' };
const disabledDiscovery: LLMdDiscovery = { status: 'disabled' };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const discover = async (signal: AbortSignal): Promise<LLMdDiscovery> => {
  const missing = {
    status: 'missing',
    message: `Kubernetes does not serve ${groupVersion}/${plural}.`,
  } as const;
  let response: Response;
  try {
    response = await k8sFetch(`/apis/${groupVersion}`, { signal });
  } catch (error) {
    if (error instanceof K8sStatusError) {
      if (error.status.code === 404) {
        return missing;
      }
      if (error.status.code === 401 || error.status.code === 403) {
        return { status: 'denied', message: `Access to discovery for ${groupVersion} was denied.` };
      }
    }
    throw error;
  }
  const list: unknown = await response.json();
  if (!isRecord(list) || list.groupVersion !== groupVersion || !Array.isArray(list.resources)) {
    throw new Error(`Invalid Kubernetes discovery response for ${groupVersion}.`);
  }
  const resources: Record<string, string[]> = {};
  const items: unknown[] = list.resources;
  for (const item of items) {
    if (!isRecord(item) || item.namespaced !== true || typeof item.name !== 'string') {
      continue;
    }
    if (
      Array.isArray(item.verbs) &&
      item.verbs.every((verb: unknown) => typeof verb === 'string')
    ) {
      resources[item.name] = item.verbs;
    } else if (item.name === plural) {
      throw new Error(`Invalid verbs in Kubernetes discovery for ${plural}.`);
    } else {
      // Keep deployment discovery usable while omitting this optional resource.
      console.warn(`Ignoring invalid Kubernetes discovery verbs for ${groupVersion}/${item.name}.`);
    }
  }
  return Object.hasOwn(resources, plural) ? { status: 'available', resources } : missing;
};

export const useLLMdDiscovery = (
  enabled: boolean,
): { discovery: LLMdDiscovery; attempt: number; refresh: () => void } => {
  const [attempt, refresh] = React.useReducer((value: number) => value + 1, 0);
  // A new request immediately hides the previous result, even before its effect starts.
  const request = React.useMemo(() => ({ enabled, attempt }), [enabled, attempt]);
  const [result, setResult] = React.useState<{
    request: typeof request;
    discovery: LLMdDiscovery;
  }>();

  React.useEffect(() => {
    if (!request.enabled) {
      return undefined;
    }
    let active = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30_000);
    const load = async () => {
      let discovery: LLMdDiscovery;
      try {
        discovery = await discover(controller.signal);
      } catch (error) {
        discovery = {
          status: 'failed',
          message: controller.signal.aborted
            ? 'Kubernetes discovery timed out.'
            : error instanceof Error
            ? error.message
            : String(error),
        };
      } finally {
        clearTimeout(timeout);
      }
      if (active) {
        setResult({ request, discovery });
      }
    };
    void load();
    return () => {
      active = false;
      clearTimeout(timeout);
      controller.abort();
    };
  }, [request]);

  const discovery: LLMdDiscovery = !enabled
    ? disabledDiscovery
    : result?.request === request
    ? result.discovery
    : pendingDiscovery;
  return { discovery, attempt, refresh };
};
