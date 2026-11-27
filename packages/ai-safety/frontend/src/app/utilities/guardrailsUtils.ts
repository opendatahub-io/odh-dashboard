import { GuardrailServer } from '~/app/types';

/**
 * Whether a rail flow calls the main LLM (mirrors the BFF's
 * railFlowRequiresModel): self-check flows prompt the model, while
 * classifier, detection, and masking rails run without one.
 */
export const railFlowRequiresModel = (flow: string): boolean =>
  flow.trim().startsWith('self check');

/** Whether a configuration's rails can run without model wiring. */
export const configurationIsChecksOnly = (summary?: {
  modelCount: number;
  railFlows: { category: string; flow: string }[];
}): boolean => !(summary?.railFlows ?? []).some((railFlow) => railFlowRequiresModel(railFlow.flow));

/** Strips the operator template prefix for display purposes. */
export const getTemplateDisplayName = (name: string): string =>
  name.replace(/^trustyai-service-operator-nemo-guardrails-/, '');

export type GuardrailStatus = {
  label: string;
  isReady: boolean;
  isFailed: boolean;
};

export const getDeploymentStatus = (server: GuardrailServer): GuardrailStatus => {
  // A freshly created CR has no phase until the operator reconciles it.
  const phase = server.phase || 'Pending';
  if (server.ready) {
    return { label: phase, isReady: true, isFailed: false };
  }
  const isFailed = /fail|error|degrad|unknown/i.test(phase);
  return { label: phase, isReady: false, isFailed };
};

export const formatDate = (iso: string): string => {
  if (!iso) {
    return 'Unknown';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString();
};
