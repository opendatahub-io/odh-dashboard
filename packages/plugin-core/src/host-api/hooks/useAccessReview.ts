import * as React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext } from '../HostApiCoreContext';
import type { HostApiCoreServices } from '../types';

/** Re-run an errored review after this delay, so transient failures (gateway hiccup,
 * SSAR backend 500) don't permanently disable gated actions for the session. Only
 * applies when the host opted in via `retryFailedAccessReviews`. */
const ACCESS_REVIEW_RETRY_MS = 30_000;

/** Max retry attempts before settling to a terminal state. After this many
 * consecutive errored reviews (~5 min at the 30s retry interval), the hook
 * stops retrying and reports a terminal denial, disarming the retry timer.
 * Both exhaustion and genuine denial produce the same [false, true] return —
 * useAccessReviewStatus distinguishes them for consumers that need to. */
const ACCESS_REVIEW_MAX_RETRIES = 10;

type AccessReviewRequest = {
  checkAccess: HostApiCoreServices['checkAccess'];
  shouldRunCheck: boolean;
  attributes: Required<AccessReviewResourceAttributes>;
  // Key on the host-reported identity so reviews re-run when the caller changes
  userName: string | undefined;
  retryFailedAccessReviews: boolean;
};

type AccessReviewResult = {
  request: AccessReviewRequest;
  allowed: boolean;
  /** True while an errored review is being retried (retry hosts only) — drives
   * loaded: false in the tuple/object returns. False on every terminal state. */
  errored: boolean;
  /** True when the retry budget was exhausted — terminal, no further retries. */
  retryExhausted: boolean;
  /** True when the settled state is not a real SSAR verdict: the check errored on
   * a non-retry host, or retries were exhausted on a retry host. Only exposed
   * through useAccessReviewStatus; the 2-tuple collapses it into denial. */
  failed: boolean;
};

const buildRequest = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck: boolean,
  hostServices: HostApiCoreServices,
): AccessReviewRequest => {
  const {
    group = '',
    resource = '',
    subresource = '',
    verb,
    name = '',
    namespace = '',
  } = resourceAttributes;
  return {
    checkAccess: hostServices.checkAccess,
    shouldRunCheck,
    attributes: { group, resource, subresource, verb, name, namespace },
    userName: hostServices.userName,
    retryFailedAccessReviews: hostServices.retryFailedAccessReviews === true,
  };
};

/** Shared review engine: runs the SSAR (with the host's retry policy) and returns
 * the settled result for the current request, or undefined while pending or when
 * a superseded request's result is still stored. */
const useAccessReviewResult = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck: boolean,
): AccessReviewResult | undefined => {
  const hostServices = React.useContext(HostApiCoreContext);
  const request = React.useMemo(
    () => buildRequest(resourceAttributes, shouldRunCheck, hostServices),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the memo dep array mirrors the request's own fields; hostServices identity churn re-runs only via its captured members
    [
      hostServices.checkAccess,
      hostServices.userName,
      hostServices.retryFailedAccessReviews,
      shouldRunCheck,
      resourceAttributes.group,
      resourceAttributes.resource,
      resourceAttributes.subresource,
      resourceAttributes.verb,
      resourceAttributes.name,
      resourceAttributes.namespace,
    ],
  );
  const [result, setResult] = React.useState<AccessReviewResult>();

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
            setResult({
              request,
              allowed: false,
              errored: false,
              retryExhausted: true,
              failed: true,
            });
            return;
          }
          setResult({ request, allowed, errored, retryExhausted: false, failed: true });
          retryTimer = setTimeout(() => {
            if (active) {
              void review();
            }
          }, ACCESS_REVIEW_RETRY_MS);
        } else {
          // Success, genuine denial, or a host that did not opt into retries:
          // settle with the real verdict, no retry. On non-retry hosts an errored
          // attempt settles as a denial (base contract) but keeps failed: true so
          // useAccessReviewStatus consumers can tell it apart from a real denial.
          setResult({
            request,
            allowed,
            errored: false,
            retryExhausted: false,
            failed: errored,
          });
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

  return result?.request === request ? result : undefined;
};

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
 * return — both produce `[false, true]`.
 *
 * Consumers that must distinguish "could not verify" from "denied" (e.g. action
 * gates whose copy asserts a permissions problem) should use
 * {@link useAccessReviewStatus} instead.
 */
export const useAccessReview = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
): [boolean, boolean] => {
  const result = useAccessReviewResult(resourceAttributes, shouldRunCheck);
  if (!shouldRunCheck || result === undefined) {
    return [false, false];
  }
  return [result.allowed, !result.errored];
};

/** Detailed outcome for consumers that must distinguish an unverifiable review
 * from a genuine denial — e.g. action gates whose disabled copy would otherwise
 * assert a permissions problem during a checkAccess outage.
 *
 * - `allowed`: the verdict allows the action (false while pending/errored/denied).
 * - `loaded`: a terminal state was reached — a real SSAR verdict, an errored
 *   review settled on a non-retry host, or the retry budget exhausted on a
 *   retry host. While retries are in flight (retry hosts), `loaded` is false.
 * - `errored`: the settled state is not a real SSAR verdict — the check failed
 *   (non-retry host) or retries were exhausted (retry host). On retry hosts it
 *   is also true while retries are in flight, so it is only meaningful once
 *   `loaded` is true; check `loaded` first.
 *
 * Returns a fresh object each render — destructure immediately, and do not put
 * the result itself in a dependency array (it would re-run the effect every
 * render); depend on the destructured booleans instead.
 */
export const useAccessReviewStatus = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
): { allowed: boolean; loaded: boolean; errored: boolean } => {
  const result = useAccessReviewResult(resourceAttributes, shouldRunCheck);
  if (!shouldRunCheck || result === undefined) {
    return { allowed: false, loaded: false, errored: false };
  }
  return { allowed: result.allowed, loaded: !result.errored, errored: result.failed };
};
