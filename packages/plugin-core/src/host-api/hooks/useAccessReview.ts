import * as React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext } from '../HostApiCoreContext';

/** Re-run an errored review after this delay, so transient failures (gateway hiccup,
 * SSAR backend 500) don't permanently disable gated actions for the session. */
const ACCESS_REVIEW_RETRY_MS = 30_000;

/**
 * Non-cached access review for the current host and resource attributes.
 * Returns [allowed, loaded]. Pending and disabled checks deny access; failed
 * checks settle as denied. Results from superseded requests are discarded.
 *
 * Errored reviews (transport failure, backend 500) also settle as denied but are
 * retried after {@link ACCESS_REVIEW_RETRY_MS} — a genuine RBAC denial (the SSAR
 * succeeded and returned `allowed: false`) is not retried. This prevents a single
 * transient failure from permanently disabling Deploy/Start/Stop on hosts whose
 * checkAccess rejects on error (e.g. RHAII's `failureMode: 'reject'`), while
 * preserving fail-closed semantics: the action stays disabled until the retry
 * succeeds.
 */
export const useAccessReview = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
): [boolean, boolean] => {
  const { checkAccess, userName } = React.useContext(HostApiCoreContext);
  const {
    group = '',
    resource = '',
    subresource = '',
    verb,
    name = '',
    namespace = '',
  } = resourceAttributes;

  const request = React.useMemo(
    () => ({
      checkAccess,
      shouldRunCheck,
      attributes: { group, resource, subresource, verb, name, namespace },
      // Key on the host-reported identity so reviews re-run when the caller changes
      userName,
    }),
    [checkAccess, shouldRunCheck, group, resource, subresource, verb, name, namespace, userName],
  );
  const [result, setResult] = React.useState<{
    request: typeof request;
    allowed: boolean;
    errored: boolean;
  }>();

  React.useEffect(() => {
    if (!request.shouldRunCheck) {
      return undefined;
    }
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const review = async () => {
      let allowed = false;
      let errored = false;
      try {
        allowed = (await request.checkAccess(request.attributes)) === true;
      } catch {
        // Missing host services and failed reviews never grant permission, but
        // flag the error so the retry timer can re-attempt after a cooldown.
        errored = true;
      }
      if (active) {
        setResult({ request, allowed, errored });
        if (errored) {
          retryTimer = setTimeout(() => {
            if (active) {
              void review();
            }
          }, ACCESS_REVIEW_RETRY_MS);
        }
      }
    };
    void review();
    return () => {
      active = false;
      if (retryTimer !== undefined) {
        clearTimeout(retryTimer);
      }
    };
  }, [request]);

  // When the review errored (transport failure, backend 500), report loaded: false
  // so consumers render their pending/“checking” state instead of a terminal
  // “not available” message — the retry will settle it to a real verdict.
  // A genuine RBAC denial (errored: false, allowed: false) reports loaded: true.
  return request.shouldRunCheck && result?.request === request
    ? [result.allowed, !result.errored]
    : [false, false];
};
