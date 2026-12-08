import { GuardrailServer } from '~/app/types';

/** Matches DNS-1123 lowercase names up to 63 characters (mirrors the BFF). */
export const DNS1123_PATTERN = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/**
 * Whether a model endpoint is acceptable. Mirrors the BFF's Go net/url
 * validation rather than the WHATWG URL parser: the URL must be an
 * absolute http(s) URL with an authority (Go rejects scheme-opaque forms
 * like "https:example.com" that JavaScript accepts).
 */
export const isValidModelEndpoint = (value: string): boolean => {
  if (!/^https?:\/\//.test(value)) {
    return false;
  }
  try {
    const url = new URL(value);
    return url.hostname !== '';
  } catch {
    return false;
  }
};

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
  // Date only — consistent with the platform's table timestamps (no
  // seconds or timezone).
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
};
