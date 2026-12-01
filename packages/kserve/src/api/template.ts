import React from 'react';
import { TemplateModel } from '@odh-dashboard/k8s-core/api/models';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { useTemplates } from '@odh-dashboard/plugin-core/host-api';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';
import useFetch, { FetchStateObject, NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';

/**
 * List OpenShift templates without label filters so serving details can find unlabeled templates.
 * Hosts without Template support return the bridge result directly to avoid a fetch loop.
 */
export const useFetchTemplates = (namespace?: string): FetchStateObject<TemplateKind[]> => {
  const { deploymentPolicy } = React.useContext(ModelServingDataContext);
  const supportsTemplates = deploymentPolicy?.supportsTemplates ?? true;
  // Passing no namespace keeps the bridge from starting a watch.
  const [bridgedTemplates, bridgedLoaded, bridgedError] = useTemplates(
    supportsTemplates ? undefined : namespace,
  );

  const stubResult = React.useMemo(
    () => ({
      data: bridgedTemplates,
      loaded: bridgedLoaded,
      error: bridgedError,
      refresh: () => Promise.resolve(bridgedLoaded && !bridgedError ? bridgedTemplates : undefined),
    }),
    [bridgedTemplates, bridgedLoaded, bridgedError],
  );

  const fetchCallbackPromise = React.useCallback(async (): Promise<TemplateKind[]> => {
    if (!supportsTemplates) {
      return Promise.reject(new NotReadyError('Host does not support templates'));
    }
    if (!namespace) {
      return Promise.reject(new NotReadyError('Namespace required to fetch templates'));
    }
    return k8sListResourceItems<TemplateKind>({
      model: TemplateModel,
      queryOptions: { ns: namespace },
    });
  }, [namespace, supportsTemplates]);

  const fetchResult = useFetch<TemplateKind[]>(fetchCallbackPromise, []);

  return supportsTemplates ? fetchResult : stubResult;
};

/** Retrieve the project template by its exact object name on hosts with Template support. */
export const useFetchTemplate = (
  name?: string,
  namespace?: string,
  shouldFetch?: boolean,
): FetchStateObject<TemplateKind | undefined> => {
  const { deploymentPolicy } = React.useContext(ModelServingDataContext);
  const supportsTemplates = deploymentPolicy?.supportsTemplates ?? true;

  const fetchCallbackPromise = React.useCallback(async (): Promise<TemplateKind | undefined> => {
    if (!shouldFetch || !supportsTemplates || !name || !namespace) {
      return Promise.reject(new NotReadyError('Project template lookup is unavailable'));
    }
    return k8sGetResource<TemplateKind>({
      model: TemplateModel,
      queryOptions: { ns: namespace, name },
    });
  }, [shouldFetch, supportsTemplates, name, namespace]);

  // On hosts without Template support, `loaded: false` keeps the removal badge hidden.
  return useFetch<TemplateKind | undefined>(fetchCallbackPromise, undefined, {
    initialPromisePurity: true,
  });
};
