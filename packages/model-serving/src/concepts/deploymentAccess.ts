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

/** Platforms that have SSAR-based create/patch gating. Exported so consumers (e.g.
 * useCanMakeNewDeployment) can derive the ungated set from the same source of
 * truth, avoiding a hardcoded exemption list that silently drifts. */
export const GATED_DEPLOYMENT_PLATFORMS = new Set(Object.keys(DEPLOYMENT_MODEL_RESOURCES));

export const getDeploymentResourceAttributes = (
  platform: string,
  verb: K8sVerb,
  namespace?: string,
): AccessReviewResourceAttributes | undefined => {
  const resource = DEPLOYMENT_MODEL_RESOURCES[platform];
  if (!resource) {
    return undefined;
  }
  return { ...resource, verb, namespace };
};

/** Placeholder attributes for disabled reviews; never sent while `enabled` is false. */
const DISABLED_ATTRIBUTES: AccessReviewResourceAttributes = { verb: 'get' };

/**
 * Access review for acting on a platform's model deployment resource. Keyed on the
 * namespace so reviews re-run whenever the effective project changes. Unknown platforms
 * (no registered model resource) are not gated: `[true, true, false]`.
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
  enabled = true,
): [allowed: boolean, loaded: boolean, errored: boolean] => {
  const attributes = React.useMemo(
    () => getDeploymentResourceAttributes(platform, verb, namespace),
    [platform, verb, namespace],
  );
  const shouldRun = enabled && attributes != null;
  const { allowed, loaded, errored } = useAccessReviewStatus(
    attributes ?? DISABLED_ATTRIBUTES,
    shouldRun,
  );
  // Unknown platforms have no registered model resource and are deliberately ungated.
  return attributes != null ? [allowed, loaded, errored] : [true, true, false];
};
