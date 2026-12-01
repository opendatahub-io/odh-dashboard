import * as React from 'react';
import type { AccessReviewResourceAttributes, K8sVerb } from '@odh-dashboard/k8s-core';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { useAccessReviewStatus } from '@odh-dashboard/plugin-core';

/**
 * Model resources deployed by the known model serving platforms, keyed by platform id.
 * Used to build SelfSubjectAccessReview attributes for permission-gating UI actions.
 */
const DEPLOYMENT_MODEL_RESOURCES: Partial<Record<string, { group: string; resource: string }>> = {
  [SupportedArea.K_SERVE]: { group: 'serving.kserve.io', resource: 'inferenceservices' },
  [SupportedArea.LLMD_SERVING]: { group: 'serving.kserve.io', resource: 'llminferenceservices' },
};

/** Platforms with SSAR-based gating. Rules of hooks force per-platform review call
 * sites to be unrolled, so adding a platform here requires updating them. */
export const GATED_DEPLOYMENT_PLATFORMS = new Set(Object.keys(DEPLOYMENT_MODEL_RESOURCES));

export const getDeploymentResourceAttributes = (
  platform: string,
  verb: K8sVerb,
  namespace?: string,
  name?: string,
): AccessReviewResourceAttributes | undefined => {
  const resource = DEPLOYMENT_MODEL_RESOURCES[platform];
  if (!resource) {
    return undefined;
  }
  // A name scopes the review to that resource, so resourceNames-scoped grants match;
  // create reviews must stay unnamed (the resource does not exist yet).
  return name ? { ...resource, verb, namespace, name } : { ...resource, verb, namespace };
};

/** Placeholder attributes for disabled reviews; never sent while `enabled` is false. */
const DISABLED_ATTRIBUTES: AccessReviewResourceAttributes = { verb: 'get' };
export const DENIED_ACCESS_REFRESH_MS = 30_000;

/**
 * Access review for acting on a platform's model deployment resource. Keyed on the
 * namespace and resource name so reviews re-run whenever the effective project or
 * target resource changes. Unknown platforms (no registered model resource) are not
 * gated: `[true, true, false]`.
 *
 * Returns `[allowed, loaded, errored]`; pending reviews report `allowed=false,
 * loaded=false`. `errored` distinguishes an unverifiable review (checkAccess failure
 * or retry exhaustion) from a genuine denial, so gating copy does not assert a
 * permissions problem during an outage.
 */
export const useDeploymentModelAccess = (
  platform: string,
  verb: K8sVerb,
  namespace?: string,
  name?: string,
  enabled = true,
): [allowed: boolean, loaded: boolean, errored: boolean] => {
  const attributes = React.useMemo(
    () => getDeploymentResourceAttributes(platform, verb, namespace, name),
    [platform, verb, namespace, name],
  );
  const shouldRun = enabled && attributes != null;
  const { allowed, loaded, errored } = useAccessReviewStatus(
    attributes ?? DISABLED_ATTRIBUTES,
    shouldRun,
    DENIED_ACCESS_REFRESH_MS,
  );
  return attributes != null ? [allowed, loaded, errored] : [true, true, false];
};
