import * as React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext } from '../HostApiCoreContext';

/** Re-run an errored review after this delay, so transient failures (gateway hiccup,
 * SSAR backend 500) don't permanently disable gated actions for the session. Only
 * applies when the host opted in via `retryFailedAccessReviews`. */
const ACCESS_REVIEW_RETRY_MS = 30_000;

/** Max retry attempts before settling to a terminal state. After this many
 * consecutive errored reviews (~5 min at the 30s retry interval), the hook
 * stops retrying and reports a terminal denial, disarming the retry timer.
 * Both exhaustion and genuine denial produce the same [false, true] return —
 * the retryExhausted flag is available in the internal result state for
 * future consumers that need to distinguish them, but the current 2-tuple
 * return shape does not expose it. */
const ACCESS_REVIEW_MAX_RETRIES = 10;

/**
 * Non-cached access review for the current host and resource attributes.
 * Returns [allowed, loaded]. Pending and disabled checks deny access; failed
 * checks settle as denied. Results from superseded requests are discarded.
 *
 * A genuine RBAC denial (the SSAR succeeded and returned `allowed: false`) is
 * never retried and reports `[false, true]` immediately.
 *
 * When the host does not opt into `retryFailedAccessReviews` (the default —
 * e.g. the OpenShift frontend), an errored review also settles immediately as
 * `[false, true]`, preserving the base contract that data-fetch gates rely on:
 * during a checkAccess outage they degrade to read-only rather than blocking
 * the page pending.
 *
 * When the host opts in (`retryFailedAccessReviews: true`, e.g. RHAII), errored
 * reviews report `[false, false]` (pending/"checking") and are retried after
 * {@link ACCESS_REVIEW_RETRY_MS}. After {@link ACCESS_REVIEW_MAX_RETRIES}
 * consecutive errored attempts, the review settles to terminal `[false, true]`
 * with the retry timer disarmed — no more background SSAR churn. Note: terminal
 * exhaustion and genuine denial are indistinguishable through the 2-tuple
 * return — both produce `[false, true]`. The retryExhausted flag in the
 * internal result state is available for future consumers that need to
 * differentiate them.
 */
export const useAccessReview = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
): [boolean, boolean] => {
  const { checkAccess, userName, retryFailedAccessReviews } = React.useContext(HostApiCoreContext);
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
      retryFailedAccessReviews: retryFailedAccessReviews === true,
    }),
    [
      checkAccess,
      shouldRunCheck,
      group,
      resource,
      subresource,
      verb,
      name,
      namespace,
      userName,
      retryFailedAccessReviews,
    ],
  );
  const [result, setResult] = React.useState<{
    request: typeof request;
    allowed: boolean;
    errored: boolean;
    /** True when the retry budget was exhausted — terminal, no further retries. */
    retryExhausted: boolean;
  }>();

  React.useEffect(() => {
    if (!request.shouldRunCheck) {
      return undefined;
    }
    let active = true;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retryCount = 0;

    const review = async () => {
      let allowed = false;
      let errored = false;
      try {
        allowed = (await request.checkAccess(request.attributes)) === true;
      } catch {
        // Missing host services and failed reviews never grant permission, but
        // flag the error so the retry path (opt-in hosts) can re-attempt.
        errored = true;
      }
      if (active) {
        if (errored && request.retryFailedAccessReviews) {
          retryCount += 1;
          if (retryCount >= ACCESS_REVIEW_MAX_RETRIES) {
            // Retry budget exhausted: settle to terminal denial and stop the
            // retry timer — no more background SSAR churn.
            setResult({ request, allowed: false, errored: false, retryExhausted: true });
            return;
          }
          setResult({ request, allowed, errored, retryExhausted: false });
          retryTimer = setTimeout(() => {
            if (active) {
              void review();
            }
          }, ACCESS_REVIEW_RETRY_MS);
        } else {
          // Success, genuine denial, or a host that did not opt into retries:
          // settle with the real verdict, no retry.
          setResult({ request, allowed, errored: false, retryExhausted: false });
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

  // When the review errored (opt-in hosts only), report loaded: false so
  // consumers render their pending/"checking" state instead of a terminal
  // "not available" message — the retry will settle it to a real verdict.
  // A genuine RBAC denial (errored: false, allowed: false) reports loaded: true.
  // Retry exhaustion also reports loaded: true (terminal) with allowed: false.
  return request.shouldRunCheck && result?.request === request
    ? [result.allowed, !result.errored]
    : [false, false];
};
