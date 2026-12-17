import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';

export const pendingChecks = new Map<string, Promise<boolean>>();

export const cacheKey = (attrs: Required<AccessReviewResourceAttributes>): string =>
  `${attrs.group}|${attrs.resource}|${attrs.subresource}|${attrs.verb}|${attrs.namespace}|${attrs.name}`;
