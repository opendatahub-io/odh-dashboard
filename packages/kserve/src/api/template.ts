import React from 'react';
import { TemplateModel } from '@odh-dashboard/k8s-core/api/models';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import { findTemplateByName } from '@odh-dashboard/model-serving/shared';
import { useHostApiCore, useTemplates } from '@odh-dashboard/plugin-core/host-api';
import useFetch, { FetchStateObject, NotReadyError } from '@odh-dashboard/ui-core/hooks/useFetch';
import { k8sGetResource, k8sListResourceItems } from '@openshift/dynamic-plugin-sdk-utils';

/**
 * List templates for a namespace. Two paths:
 *
 * 1. When the host supports templates (`supportsTemplates: true`, e.g. ODH on
 *    OpenShift), a direct unfiltered `k8sListResourceItems` — matching the
 *    pre-bridge behavior so globally-scoped templates without the dashboard
 *    label are still visible to the serving-details consumer. The host bridge's
 *    `useTemplates` label-filters on ODH (dashboard + ootb), which would hide
 *    unlabeled templates and produce false "template removed" badges.
 * 2. When the host does not support templates (`supportsTemplates: false`, e.g.
 *    RHAII on xKS), the host bridge's stub — no template.openshift.io request
 *    is issued. The stub result is returned directly without going through
 *    useFetch, so the bridge's per-render fresh arrays don't cause identity
 *    churn in the fetch effect.
 */
export const useFetchTemplates = (namespace?: string): FetchStateObject<TemplateKind[]> => {
  const { supportsTemplates = true } = useHostApiCore();
  // The bridge hook's result is only used when the host doesn't support templates;
  // otherwise the namespace is undefined (no watch starts) and the direct list
  // below is authoritative.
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
    // Allow the fallback when the bridged watch errored — the direct GET is a
    // different transport path that may succeed where the watch failed (e.g. a
    // transient RBAC issue on the watch that doesn't affect one-shot requests).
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

  // The suppressed fallback leaves `loaded: false` indefinitely by design: the only
  // consumer (deploymentServingDetails) relies on permanently-pending loaded to
  // suppress the "ServingRuntime template removed" badge on hosts without templates.
  // Do NOT gate a loading spinner on this hook's `loaded` without checking
  // `useHostApiCore().supportsTemplates` first.
  return useFetch<TemplateKind | undefined>(fetchCallbackPromise, bridgedTemplate);
};
