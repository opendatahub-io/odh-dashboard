import React from 'react';
import { TemplateModel } from '@odh-dashboard/k8s-core/api/models';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { findTemplateByName } from '@odh-dashboard/model-serving/shared';
import { useHostApi, useTemplates } from '@odh-dashboard/plugin-core/host-api';
import useFetch, { FetchStateObject, NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';

/**
 * List OpenShift templates without label filters so serving details can find unlabeled templates.
 * Hosts without Template support return the bridge result directly to avoid a fetch loop.
 */
export const useFetchTemplates = (namespace?: string): FetchStateObject<TemplateKind[]> => {
  const { supportsTemplates = true } = useHostApi();
  // Passing no namespace keeps the bridge from starting a watch.
  const [bridgedTemplates, bridgedLoaded] = useTemplates(supportsTemplates ? undefined : namespace);

  const stubResult = React.useMemo(
    () => ({
      data: bridgedTemplates,
      loaded: bridgedLoaded,
      error: undefined,
      refresh: () => Promise.resolve(bridgedTemplates),
    }),
    [bridgedTemplates, bridgedLoaded],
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

/**
 * Check the bridged list first. On hosts with Template support, a direct GET can
 * find templates hidden by label filters or recover from a watch error.
 */
export const useFetchTemplate = (
  name?: string,
  namespace?: string,
  shouldFetch?: boolean,
): FetchStateObject<TemplateKind | undefined> => {
  const [templates, templatesLoaded, templatesError] = useTemplates(
    shouldFetch ? namespace : undefined,
  );
  const { supportsTemplates = true } = useHostApi();

  const bridgedTemplate = React.useMemo(
    () => (name ? findTemplateByName(templates, name) : undefined),
    [templates, name],
  );

  const needsDirectLookup =
    shouldFetch &&
    supportsTemplates &&
    !!name &&
    !!namespace &&
    (templatesLoaded || !!templatesError) &&
    !bridgedTemplate;

  const fetchCallbackPromise = React.useCallback(async (): Promise<TemplateKind | undefined> => {
    if (bridgedTemplate) {
      return bridgedTemplate;
    }
    if (!needsDirectLookup) {
      return Promise.reject(new NotReadyError('Template not in bridged list or host is a stub'));
    }
    return k8sGetResource<TemplateKind>({
      model: TemplateModel,
      queryOptions: { ns: namespace, name },
    });
  }, [bridgedTemplate, needsDirectLookup, namespace, name]);

  // On hosts without Template support, `loaded: false` keeps the removal badge hidden.
  return useFetch<TemplateKind | undefined>(fetchCallbackPromise, bridgedTemplate);
};
