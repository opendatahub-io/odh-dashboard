import React from 'react';
import { TemplateKind } from '@odh-dashboard/k8s-core';
import { findTemplateByName } from '@odh-dashboard/model-serving/shared';
import { useTemplates } from '@odh-dashboard/plugin-core/host-api';
import { FetchStateObject } from '@odh-dashboard/ui-core/hooks/useFetch';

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
 * Fetch a single template by name through the same host bridge, filtering the bridged
 * list (mirroring the ODH frontend's useTemplateByName). This avoids issuing direct
 * template.openshift.io get requests in hosts that do not support templates.
 */
export const useFetchTemplate = (
  name?: string,
  namespace?: string,
  shouldFetch?: boolean,
): FetchStateObject<TemplateKind | undefined> => {
  const [templates, loaded, error] = useTemplates(shouldFetch ? namespace : undefined);
  const template = React.useMemo(
    () => (name ? findTemplateByName(templates, name) : undefined),
    [templates, name],
  );
  return React.useMemo(
    () => ({
      data: template,
      loaded,
      error,
      refresh: () => Promise.resolve(template),
    }),
    [template, loaded, error],
  );
};
