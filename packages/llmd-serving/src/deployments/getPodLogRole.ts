import type { PodKind } from '@odh-dashboard/k8s-core';

type PodLogRole =
  | 'Prefill'
  | 'Decode'
  | 'Leader'
  | 'Worker'
  | 'Prefill leader'
  | 'Prefill worker'
  | 'EPP';

const explicitRoles: Record<string, PodLogRole> = {
  prefill: 'Prefill',
  decode: 'Decode',
};

const componentRoles: Record<string, PodLogRole> = {
  'llminferenceservice-workload-prefill': 'Prefill',
  'llminferenceservice-workload-decode': 'Decode',
  'llminferenceservice-workload-leader': 'Leader',
  'llminferenceservice-workload-worker': 'Worker',
  'llminferenceservice-workload-leader-prefill': 'Prefill leader',
  'llminferenceservice-workload-worker-prefill': 'Prefill worker',
  'llminferenceservice-router-scheduler': 'EPP',
};

export const getPodLogRole = (labels: PodKind['metadata']['labels']): PodLogRole | undefined => {
  // A phase label alone cannot distinguish leaders from workers in a multi-node workload.
  for (const key of ['app.kubernetes.io/component', 'component']) {
    const value = labels?.[key];
    if (value && Object.hasOwn(componentRoles, value)) {
      return componentRoles[value];
    }
  }

  const role = labels?.['llm-d.ai/role'];
  return role && Object.hasOwn(explicitRoles, role) ? explicitRoles[role] : undefined;
};
