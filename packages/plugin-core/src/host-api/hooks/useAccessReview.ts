import * as React from 'react';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';
import { HostApiCoreContext } from '../HostApiCoreContext';
import type { HostApiCoreServices } from '../types';

const ACCESS_REVIEW_RETRY_MS = 30_000;
/** Includes the initial attempt. */
const ACCESS_REVIEW_MAX_RETRIES = 10;
const ACCESS_REVIEW_MAX_DENIED_RECHECKS = 3;

type AccessReviewRequest = {
  checkAccess: HostApiCoreServices['checkAccess'];
  recheckAccess: HostApiCoreServices['recheckAccess'];
  shouldRunCheck: boolean;
  attributes: Required<AccessReviewResourceAttributes>;
  // Start a fresh review when the host-reported caller changes.
  userName: string | undefined;
  retryFailedAccessReviews: boolean;
};

type AccessReviewResult = {
  request: AccessReviewRequest;
  allowed: boolean;
  /** True while a failed check is awaiting a retry. */
  errored: boolean;
  retryExhausted: boolean;
  /** True when `checkAccess` rejected, including while retries are pending. */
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

const useAccessReviewResult = (
  resourceAttributes: AccessReviewResourceAttributes,
  shouldRunCheck: boolean,
  refreshDeniedAfterMs?: number,
): AccessReviewResult | undefined => {
  const hostServices = React.useContext(HostApiCoreContext);
  const request = React.useMemo(
    () => buildRequest(resourceAttributes, shouldRunCheck, hostServices),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- Depend on request fields so recreated input objects do not restart reviews.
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
  const deniedRechecks = React.useRef(0);

  React.useEffect(() => {
    deniedRechecks.current = 0;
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
        errored = true;
      }
      if (active) {
        if (errored && request.retryFailedAccessReviews) {
          retryCount += 1;
          if (retryCount >= ACCESS_REVIEW_MAX_RETRIES) {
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

  const currentResult = result?.request === request ? result : undefined;
  const hasVerifiedDenial =
    currentResult !== undefined && !currentResult.allowed && !currentResult.failed;

  React.useEffect(() => {
    const { recheckAccess } = request;
    if (!hasVerifiedDenial || recheckAccess === undefined || refreshDeniedAfterMs === undefined) {
      return undefined;
    }

    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const scheduleRecheck = () => {
      if (active && deniedRechecks.current < ACCESS_REVIEW_MAX_DENIED_RECHECKS) {
        timer = setTimeout(() => void recheck(), refreshDeniedAfterMs);
      }
    };
    const recheck = async () => {
      let allowed = false;
      try {
        allowed = (await recheckAccess(request.attributes)) === true;
      } catch {
        // Keep the last verified denial when rechecking fails.
      }
      if (!active) {
        return;
      }
      deniedRechecks.current += 1;
      if (allowed) {
        setResult({ request, allowed, errored: false, retryExhausted: false, failed: false });
      } else {
        scheduleRecheck();
      }
    };
    scheduleRecheck();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [request, hasVerifiedDenial, refreshDeniedAfterMs]);

  return currentResult;
};

/**
 * Returns `[allowed, loaded]` for the current request. Pending and disabled
 * checks return `[false, false]`. A denial returns `[false, true]`.
 *
 * Rejected `checkAccess` calls settle as denied by default so read-only views
 * can load. With `retryFailedAccessReviews`, the review stays pending while
 * retrying and settles as denied if retries run out.
 *
 * Use {@link useAccessReviewStatus} to distinguish an unverified check from a denial.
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
 * Check `loaded` first. Once loaded, `errored` indicates a failed check, and
 * `allowed: false` with `errored: false` indicates a denial.
 * With `refreshDeniedAfterMs` and host support, recheck denials up to three
 * times at that interval. Access stays denied until a recheck grants it.
 * Use the individual booleans as effect dependencies. The object is new each render.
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
