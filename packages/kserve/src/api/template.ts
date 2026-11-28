import React from 'react';
import { TemplateModel } from '@odh-dashboard/k8s-core/api/models';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { findTemplateByName } from '@odh-dashboard/model-serving/shared';
import { useHostApiCore, useTemplates } from '@odh-dashboard/plugin-core/host-api';
import useFetch, { FetchStateObject, NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource } from '@openshift/dynamic-plugin-sdk-utils';

/**
 * List templates through the host bridge rather than the SDK directly. Hosts that do not
 * support templates (e.g. RHAII) stub the bridge and never issue template.openshift.io
 * requests; an undefined namespace starts no watch in hosts that do.
 */
export const useFetchTemplates = (namespace?: string): FetchStateObject<TemplateKind[]> => {
  const [templates, loaded, error] = useTemplates(namespace);
  return React.useMemo(
    () => ({
      data: templates,
      loaded,
      error,
      refresh: () => Promise.resolve(templates),
    }),
    [templates, loaded, error],
  );
};

/**
 * Fetch a single template by name. Two paths:
 *
 * 1. The host bridge's template list (label-filtered on ODH) — checked first, no
 *    extra API call.
 * 2. A direct `k8sGetResource` by name, as a fallback when the host supports
 *    templates (per the `supportsTemplates` host capability) and the bridged list
 *    has loaded but doesn't contain the template. On ODH, the bridged list filters
 *    by the dashboard label and (when custom-serving-runtimes is off) by ootb —
 *    the direct lookup restores the pre-bridge behavior for templates that don't
 *    match those filters, including in namespaces whose filtered list is empty.
 *
 *    On RHAII, `supportsTemplates` is false, so the fallback never fires and no
 *    template.openshift.io request is issued.
 */
export const useFetchTemplate = (
  name?: string,
  namespace?: string,
  shouldFetch?: boolean,
): FetchStateObject<TemplateKind | undefined> => {
  const [templates, templatesLoaded, templatesError] = useTemplates(
    shouldFetch ? namespace : undefined,
  );
  const { supportsTemplates = true } = useHostApiCore();

  const bridgedTemplate = React.useMemo(
    () => (name ? findTemplateByName(templates, name) : undefined),
    [templates, name],
  );

  const needsDirectLookup =
    shouldFetch &&
    supportsTemplates &&
    !!name &&
    !!namespace &&
    templatesLoaded &&
    !templatesError &&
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

  return useFetch<TemplateKind | undefined>(fetchCallbackPromise, bridgedTemplate);
};
