import type { PodKind } from '@odh-dashboard/k8s-core';

export const LLMD_STATUS_POD_LABELS = {
  partOf: { key: 'app.kubernetes.io/part-of', value: 'llminferenceservice' },
  name: { key: 'app.kubernetes.io/name' },
  component: { key: 'app.kubernetes.io/component', value: 'llminferenceservice-workload' },
} as const;

export const getLLMDStatusPodSelector = (name: string): string =>
  `${LLMD_STATUS_POD_LABELS.partOf.key}=${LLMD_STATUS_POD_LABELS.partOf.value},${LLMD_STATUS_POD_LABELS.name.key}=${name},${LLMD_STATUS_POD_LABELS.component.key}=${LLMD_STATUS_POD_LABELS.component.value}`;

export const isLLMDStatusPod = (pod: PodKind, name: string): boolean => {
  const { labels } = pod.metadata;
  return (
    labels?.[LLMD_STATUS_POD_LABELS.partOf.key] === LLMD_STATUS_POD_LABELS.partOf.value &&
    labels[LLMD_STATUS_POD_LABELS.name.key] === name &&
    labels[LLMD_STATUS_POD_LABELS.component.key] === LLMD_STATUS_POD_LABELS.component.value
  );
};
