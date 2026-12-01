import * as React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext } from '../HostApiCoreContext';
import type { HostApiCoreServices } from '../types';

/** Re-run an errored review after this delay, so transient failures (gateway hiccup,
 * SSAR backend 500) don't permanently disable gated actions for the session. Only
 * applies when the host opted in via `retryFailedAccessReviews`. */
const ACCESS_REVIEW_RETRY_MS = 30_000;

/** Total attempts (initial + retries) before settling to a terminal state — 9
 * retries after the initial attempt, ~4.5 min at the 30s retry interval. */
const ACCESS_REVIEW_MAX_RETRIES = 10;
const ACCESS_REVIEW_MAX_DENIED_RECHECKS = 3;

type AccessReviewRequest = {
  checkAccess: HostApiCoreServices['checkAccess'];
  recheckAccess: HostApiCoreServices['recheckAccess'];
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
    recheckAccess: hostServices.recheckAccess,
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
  refreshDeniedAfterMs?: number,
): AccessReviewResult | undefined => {
  const hostServices = React.useContext(HostApiCoreContext);
  const request = React.useMemo(
    () => buildRequest(resourceAttributes, shouldRunCheck, hostServices),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the memo dep array mirrors the request's own fields; hostServices identity churn re-runs only via its captured members
    [
      hostServices.checkAccess,
      hostServices.recheckAccess,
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
    let deniedRechecks = 0;

    const scheduleDeniedRecheck = () => {
      const { recheckAccess } = request;
      const canRecheck = recheckAccess !== undefined && refreshDeniedAfterMs !== undefined;
      const hasRechecksLeft = deniedRechecks < ACCESS_REVIEW_MAX_DENIED_RECHECKS;
      if (!active || !canRecheck || !hasRechecksLeft) {
        return;
      }
      const recheck = async () => {
        deniedRechecks += 1;
        try {
          if ((await recheckAccess(request.attributes)) === true) {
            if (active) {
              setResult({
                request,
                allowed: true,
                errored: false,
                retryExhausted: false,
                failed: false,
              });
            }
            return;
          }
        } catch {
          // Keep the last verified denial when rechecking fails.
        }
        scheduleDeniedRecheck();
      };
      retryTimer = setTimeout(() => void recheck(), refreshDeniedAfterMs);
    };

    const review = async () => {
      let allowed = false;
      let errored = false;
      try {
        allowed = (await request.checkAccess(request.attributes)) === true;
      } catch {
        // Failed reviews never grant permission; flag the error so the retry
        // path (opt-in hosts) can re-attempt.
        errored = true;
      }
      if (active) {
        if (errored && request.retryFailedAccessReviews) {
          retryCount += 1;
          if (retryCount >= ACCESS_REVIEW_MAX_RETRIES) {
            // Exhausted: settle terminal — no more background SSAR churn.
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
          // On non-retry hosts an errored attempt settles as a denial (base
          // contract) but keeps failed: true so useAccessReviewStatus can tell
          // it apart from a real denial.
          setResult({
            request,
            allowed,
            errored: false,
            retryExhausted: false,
            failed: errored,
          });
          if (!allowed && !errored) {
            scheduleDeniedRecheck();
          }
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
  }, [request, refreshDeniedAfterMs]);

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
 * When the host does not opt into `retryFailedAccessReviews` (the default), an
 * errored review also settles immediately as `[false, true]`, preserving the
 * base contract that data-fetch gates rely on: during a checkAccess outage they
 * degrade to read-only rather than blocking the page pending. (A host whose
 * checkAccess fails open — resolving transport errors as allowed, like the
 * OpenShift frontend's legacy adapter — never rejects, so this path and the
 * retry flag do not apply to it.)
 *
 * When the host opts in (`retryFailedAccessReviews: true`, e.g. RHAII), errored
 * reviews report `[false, false]` (pending/"checking") and are retried after
 * {@link ACCESS_REVIEW_RETRY_MS} for up to {@link ACCESS_REVIEW_MAX_RETRIES}
 * total attempts (9 retries after the initial), then settle to terminal
 * `[false, true]`.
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

/**
 * Check `loaded` first. Once settled, `allowed` means access was granted and
 * `errored` means access could not be verified. Both false means access was denied.
 * `refreshDeniedAfterMs` rechecks a denial up to three times while keeping it in effect.
 * Use the returned booleans as effect dependencies because the object is recreated each render.
 */
export const useAccessReviewStatus = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck = true,
  refreshDeniedAfterMs?: number,
): { allowed: boolean; loaded: boolean; errored: boolean } => {
  const result = useAccessReviewResult(resourceAttributes, shouldRunCheck, refreshDeniedAfterMs);
  if (!shouldRunCheck || result === undefined) {
    return { allowed: false, loaded: false, errored: false };
  }
  return { allowed: result.allowed, loaded: !result.errored, errored: result.failed };
};
