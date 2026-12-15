import React from 'react';
import { APIOptions, FetchStateCallbackPromise, useFetchState } from 'mod-arch-core';
import {
  getGuardrailConfiguration,
  getGuardrailConfigurations,
  getGuardrailServer,
  getGuardrailServers,
  getGuardrailTemplate,
  getGuardrailTemplates,
  getServingModels,
} from '~/app/api/guardrails';
import {
  GuardrailConfiguration,
  GuardrailConfigurationDetail,
  GuardrailServer,
  GuardrailServerDetail,
  GuardrailTemplate,
  GuardrailTemplateDetail,
  ServingModel,
} from '~/app/types';

export const useGuardrailTemplates = (): [
  GuardrailTemplate[],
  boolean,
  Error | undefined,
  () => void,
] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailTemplate[]>>(
    (opts: APIOptions) => getGuardrailTemplates('')(opts),
    [],
  );
  return useFetchState<GuardrailTemplate[]>(callback, []);
};

export const useGuardrailTemplate = (
  name: string | null,
  namespace?: string,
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
  return useFetchState<GuardrailTemplateDetail | null>(callback, null, {
    // A stale detail must not flash when the identity (name/namespace)
    // changes before the new fetch resolves.
    initialPromisePurity: true,
  });
};

export const useGuardrailConfigurations = (
  namespace: string,
): [GuardrailConfiguration[], boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<FetchStateCallbackPromise<GuardrailConfiguration[]>>(
    (opts: APIOptions) => {
      if (!namespace) {
        return Promise.resolve([]);
      }
      return getGuardrailConfigurations('', namespace)(opts);
    },
    [namespace],
  );
  return useFetchState<GuardrailConfiguration[]>(callback, [], {
    initialPromisePurity: true,
  });
};

export const useGuardrailConfiguration = (
  namespace: string,
  name: string | null,
): [GuardrailConfigurationDetail | null, boolean, Error | undefined, () => void] => {
  const callback = React.useCallback<
    FetchStateCallbackPromise<GuardrailConfigurationDetail | null>
  >(
    async (opts: APIOptions) => {
      if (!namespace || !name) {
        return Promise.resolve(null);
      }
      return getGuardrailConfiguration('', namespace, name)(opts);
    },
    [namespace, name],
  );
  return useFetchState<GuardrailConfigurationDetail | null>(callback, null, {
    // A stale detail must not flash when the identity (name/namespace)
    // changes before the new fetch resolves.
    initialPromisePurity: true,
  });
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
  // initialPromisePurity resets to the loading state when the namespace
  // changes (from empty to resolved), preventing a flash of the empty
  // list before the real data arrives.
  return useFetchState<GuardrailServer[]>(callback, [], { initialPromisePurity: true });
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
  return useFetchState<GuardrailServerDetail | null>(callback, null, {
    // A stale detail must not flash when the identity (name/namespace)
    // changes before the new fetch resolves.
    initialPromisePurity: true,
  });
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
  return useFetchState<ServingModel[]>(callback, [], {
    // A stale model list must not leak across a project switch: the
    // picker builds its options from the previous namespace's models
    // while the new request loads, and a selection from it would submit
    // an endpoint that does not exist in the new project.
    initialPromisePurity: true,
  });
};
