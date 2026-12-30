import type { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import { MaaSModelRefSummary, MaaSSubscription } from '~/app/types/subscriptions';
import { DEFAULT_MODEL_KIND } from './authpolicies';

export const convertSubscriptionToK8sResource = (
  subscription: MaaSSubscription,
): K8sResourceCommon => ({
  apiVersion: 'maas.opendatahub.io/v1alpha1',
  kind: 'MaaSSubscription',
  metadata: { name: subscription.name },
});

/**
 * An empty kind is unknown: the model was deleted, or the user may not read it. It counts as internal,
 * because saving a subscription without internal models removes its inference priority.
 */
export const isInternalModel = ({ modelRef }: MaaSModelRefSummary): boolean =>
  modelRef.kind === DEFAULT_MODEL_KIND || modelRef.kind === '';

export const hasInternalModelKind = (entries: MaaSModelRefSummary[]): boolean =>
  entries.some(isInternalModel);
