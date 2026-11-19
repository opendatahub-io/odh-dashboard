import React from 'react';
import { APIOptions, FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import {
  getGuardrailServer,
  getGuardrailServers,
  getGuardrailTemplate,
  getGuardrailTemplates,
  getServingModels,
} from '~/app/api/guardrails';
import {
  GuardrailServer,
  GuardrailServerDetail,
  GuardrailTemplate,
  GuardrailTemplateDetail,
  ServingModel,
} from '~/app/types';

export const useGuardrailTemplates = (
  namespace: string,
): [GuardrailTemplate[], boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailTemplate[]>>(
    (opts: APIOptions) => getGuardrailTemplates('', namespace)(opts),
    [namespace],
  );
  return useFetchState<GuardrailTemplate[]>(callback, []);
};

export const useGuardrailTemplate = (
  name: string | null,
  namespace: string,
): [GuardrailTemplateDetail | null, boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailTemplateDetail | null>>(
    async (opts: APIOptions) => {
      if (!name) {
        return Promise.resolve(null);
      }
      return getGuardrailTemplate('', name, namespace)(opts);
    },
    [name, namespace],
  );
  return useFetchState<GuardrailTemplateDetail | null>(callback, null);
};

export const useGuardrailServers = (
  namespace: string,
): [GuardrailServer[], boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailServer[]>>(
    (opts: APIOptions) => {
      if (!namespace) {
        return Promise.resolve([]);
      }
      return getGuardrailServers('', namespace)(opts);
    },
    [namespace],
  );
  return useFetchState<GuardrailServer[]>(callback, []);
};

export const useGuardrailServer = (
  namespace: string,
  name: string | null,
): [GuardrailServerDetail | null, boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailServerDetail | null>>(
    async (opts: APIOptions) => {
      if (!namespace || !name) {
        return Promise.resolve(null);
      }
      return getGuardrailServer('', namespace, name)(opts);
    },
    [namespace, name],
  );
  return useFetchState<GuardrailServerDetail | null>(callback, null);
};

export const useServingModels = (
  namespace: string,
): [ServingModel[], boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<ServingModel[]>>(
    (opts: APIOptions) => {
      if (!namespace) {
        return Promise.resolve([]);
      }
      return getServingModels('', namespace)(opts);
    },
    [namespace],
  );
  return useFetchState<ServingModel[]>(callback, []);
};
