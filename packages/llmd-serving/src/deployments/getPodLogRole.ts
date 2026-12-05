import type { PodKind } from '@odh-dashboard/k8s-core';

type PodLogRole = 'Prefill' | 'Decode' | 'Leader' | 'Worker' | 'EPP';

const explicitRoles: Record<string, PodLogRole> = {
  prefill: 'Prefill',
  decode: 'Decode',
  leader: 'Leader',
  worker: 'Worker',
  epp: 'EPP',
};

const componentRoles: Record<string, PodLogRole> = {
  'llminferenceservice-workload-prefill': 'Prefill',
  'llminferenceservice-workload-decode': 'Decode',
  'llminferenceservice-workload-leader': 'Leader',
  'llminferenceservice-workload-worker': 'Worker',
  'llminferenceservice-router-scheduler': 'EPP',
};

export const getPodLogRole = (labels: PodKind['metadata']['labels']): PodLogRole | undefined => {
  const role = labels?.['llm-d.ai/role'];
  if (typeof role === 'string' && Object.hasOwn(explicitRoles, role)) {
    return explicitRoles[role];
  }

  for (const key of ['app.kubernetes.io/component', 'component']) {
    const value = labels?.[key];
    if (typeof value === 'string' && Object.hasOwn(componentRoles, value)) {
      return componentRoles[value];
    }
  }
  return undefined;
};
