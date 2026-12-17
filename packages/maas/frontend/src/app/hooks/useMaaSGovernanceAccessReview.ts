import * as React from 'react';
import { checkAccess as k8sCheckAccess } from '@odh-dashboard/k8s-core/api/accessReview';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { DeploymentMode, ModularArchContext } from 'mod-arch-core';
import { checkAccessViaBFF } from '~/app/api/accessReview';

/**
 * MaaS governance access review with fail-closed semantics.
 *
 * - Non-federated (standalone/kubeflow/xks): check via BFF POST /access-review
 *   which performs a SelfSubjectAccessReview with the caller's token. This gives
 *   resource-specific Edit/Delete gating; BFF + operator still enforce mutations.
 *   Only explicit non-federated modes call the BFF; missing or unrecognized
 *   deploymentMode denies.
 * - Federated: call k8s SSAR with failureMode: 'reject' so request errors and
 *   missing status.allowed deny rather than allow (host wrapper defaults to allow).
 *
 * Coalesces concurrent checks for the same {group,resource,name,namespace,verb} to
 * avoid 160 calls on Expand all when models share subscriptions/policies.
 */
const pendingChecks = new Map<string, Promise<boolean>>();

const cacheKey = (attrs: Required<AccessReviewResourceAttributes>): string =>
  `${attrs.group}|${attrs.resource}|${attrs.subresource}|${attrs.verb}|${attrs.namespace}|${attrs.name}`;

export const useMaaSGovernanceAccessReview = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
): [boolean, boolean] => {
  const modularArch = React.useContext(ModularArchContext);
  const deploymentMode = modularArch?.config.deploymentMode;
  const isFederated = deploymentMode === DeploymentMode.Federated;
  const isKnownNonFederated =
    deploymentMode === DeploymentMode.Standalone ||
    deploymentMode === DeploymentMode.Kubeflow ||
    deploymentMode === DeploymentMode.XKS;

  const {
    group = '',
    resource = '',
    subresource = '',
    verb,
    name = '',
    namespace = '',
  } = resourceAttributes;

  const attrs: Required<AccessReviewResourceAttributes> = React.useMemo(
    () => ({
      group,
      resource,
      subresource,
      verb,
      name,
      namespace,
    }),
    [group, resource, subresource, verb, name, namespace],
  );

  const requestKey = React.useMemo(() => cacheKey(attrs), [attrs]);

  const [result, setResult] = React.useState<{ key: string; allowed: boolean }>();

  React.useEffect(() => {
    if (!shouldRunCheck) {
      setResult(undefined);
      return undefined;
    }
    if (!isFederated && !isKnownNonFederated) {
      setResult({ key: requestKey, allowed: false });
      return undefined;
    }

    let active = true;

    const doCheck = async () => {
      let allowed = false;
      try {
        const cached = pendingChecks.get(requestKey);
        const checkPromise =
          cached ??
          (isFederated
            ? k8sCheckAccess(attrs, { failureMode: 'reject' }).finally(() => {
                pendingChecks.delete(requestKey);
              })
            : checkAccessViaBFF()({}, attrs)
                .then((res) => res.allowed === true)
                .finally(() => {
                  pendingChecks.delete(requestKey);
                }));
        if (!cached) {
          pendingChecks.set(requestKey, checkPromise);
        }

        allowed = (await checkPromise) === true;
      } catch {
        allowed = false;
      }
      if (active) {
        setResult({ key: requestKey, allowed });
      }
    };

    void doCheck();
    return () => {
      active = false;
    };
  }, [shouldRunCheck, isFederated, isKnownNonFederated, requestKey, attrs]);

  if (!shouldRunCheck) {
    return [false, false];
  }
  if (!isFederated && !isKnownNonFederated) {
    return [false, true];
  }
  return result?.key === requestKey ? [result.allowed, true] : [false, false];
};

// Test helper — do not use in production code
export const pendingChecksForTest = {
  clear: () => pendingChecks.clear(),
  get size() {
    return pendingChecks.size;
  },
} as const;
