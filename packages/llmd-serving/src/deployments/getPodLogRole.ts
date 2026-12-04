import type { PodKind } from '@odh-dashboard/k8s-core';

type PodLogRole = 'Prefill' | 'Decode' | 'Leader' | 'Worker' | 'EPP';

const roleByLabel: Record<string, PodLogRole> = {
  prefill: 'Prefill',
  decode: 'Decode',
  leader: 'Leader',
  worker: 'Worker',
  epp: 'EPP',
  'llminferenceservice-workload-prefill': 'Prefill',
  'llminferenceservice-workload-decode': 'Decode',
  'llminferenceservice-workload-leader': 'Leader',
  'llminferenceservice-workload-worker': 'Worker',
  'llminferenceservice-router-scheduler': 'EPP',
};

export const getPodLogRole = (labels: PodKind['metadata']['labels']): PodLogRole | undefined => {
  for (const key of ['llm-d.ai/role', 'app.kubernetes.io/component', 'component']) {
    const value = labels?.[key];
    if (typeof value === 'string' && Object.hasOwn(roleByLabel, value)) {
      return roleByLabel[value];
    }
  }
  return undefined;
};
