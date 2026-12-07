import { useContext } from 'react';
import type { K8sVerb } from '@odh-dashboard/k8s-core';
import { useAccessReviewResult } from '@odh-dashboard/plugin-core/host-api';
import { ModelServingDataContext } from '@odh-dashboard/model-serving/shared/contexts/ModelServingDataContext';

type ModelResourceAccessOptions = {
  verb: K8sVerb;
  platformId?: string;
  namespace?: string;
  name?: string;
  /** Defer a review until the action is needed. An enabled action still needs a project. */
  enabled?: boolean;
  /** Set to false when the resource request reports authorization failures itself. */
  reviewAccess?: boolean;
};

/**
 * Gate the UI for hosts with a discovered deployment API. Other hosts use their existing action
 * flow. Kubernetes authorizes the request in either case.
 */
export const useModelResourceAccess = ({
  verb,
  platformId,
  namespace,
  name,
  enabled = true,
  reviewAccess = true,
}: ModelResourceAccessOptions): {
  allowed: boolean;
  loaded: boolean;
  denied?: boolean;
  reason?: string;
  retry?: () => void;
} => {
  const { modelResourceApi: api, requireModelResourceAccessReview } =
    useContext(ModelServingDataContext);
  const deploymentApi =
    api?.platformId && platformId && api.platformId !== platformId ? undefined : api;
  const supported = deploymentApi?.resources[deploymentApi.resource]?.includes(verb) === true;
  const review = useAccessReviewResult(
    {
      group: deploymentApi?.group,
      resource: deploymentApi?.resource,
      verb,
      namespace,
      name,
    },
    enabled && reviewAccess && !deploymentApi?.discovery && supported && !!namespace,
  );
  if (!deploymentApi) {
    return requireModelResourceAccessReview
      ? {
          allowed: false,
          loaded: true,
          reason: 'Deployment access review is unavailable for this serving platform.',
        }
      : { allowed: true, loaded: true };
  }
  if (!enabled) {
    return { allowed: false, loaded: false };
  }
  if (!namespace) {
    return { allowed: false, loaded: true, reason: 'Select a project to check deployment access.' };
  }
  if (deploymentApi.discovery?.status === 'pending') {
    return { allowed: false, loaded: false, reason: 'Checking deployment API availability.' };
  }
  if (deploymentApi.discovery) {
    const reason =
      'message' in deploymentApi.discovery
        ? deploymentApi.discovery.message
        : 'Deployment API discovery is disabled.';
    return { allowed: false, loaded: true, reason };
  }
  if (!supported) {
    return { allowed: false, loaded: true, reason: `The deployment API does not support ${verb}.` };
  }
  if (!reviewAccess) {
    return { allowed: true, loaded: true };
  }
  const target = `${verb} ${deploymentApi.resource} in project ${namespace}`;
  const reason = !review.loaded
    ? `Checking access to ${target}.`
    : review.error
    ? `Could not check access to ${target}: ${review.error.message}`
    : !review.allowed
    ? `Access denied to ${target}.`
    : undefined;
  return {
    allowed: review.allowed,
    loaded: review.loaded,
    denied: review.loaded && !review.allowed && !review.error,
    reason,
    retry: review.retry,
  };
};
