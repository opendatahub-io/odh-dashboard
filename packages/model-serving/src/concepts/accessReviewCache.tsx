import * as React from 'react';
import { HostApiCoreContext } from '@odh-dashboard/plugin-core/host-api';
import type { HostApiCoreServices } from '@odh-dashboard/plugin-core/host-api';
import type { AccessReviewResourceAttributes } from '@odh-dashboard/k8s-core';

/** How long a settled access-review result is reused before the review re-runs. */
const ACCESS_REVIEW_CACHE_TTL_MS = 30_000;

type CacheEntry = { timestamp: number; value: boolean } | { promise: Promise<boolean> };

/**
 * Deduplicates SelfSubjectAccessReview traffic for the subtree it wraps. Hooks based on
 * `useAccessReview` fire one review per component instance (e.g. one per table row), all
 * with identical attributes; this provider makes concurrent identical reviews share one
 * request. Settled initial reviews are reused for a short window. Strict rechecks
 * share only in-flight requests, and attribute or identity changes start a new review.
 */
export const AccessReviewCacheProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const core = React.useContext(HostApiCoreContext);
  const cacheRef = React.useRef(new Map<string, CacheEntry>());
  const lastSweepRef = React.useRef(0);
  const currentCoreRef = React.useRef(core);
  const generationRef = React.useRef(0);

  // A new host core value (different identity or transport) invalidates cached grants.
  // Layout effect: it must run before the children's review effects (passive) re-run on the
  // same commit, otherwise a row could be served a settled grant from the previous identity.
  React.useLayoutEffect(() => {
    currentCoreRef.current = core;
    generationRef.current += 1;
    cacheRef.current.clear();
  }, [core]);

  const reviewAccess = React.useCallback(
    async (
      attributes: Required<AccessReviewResourceAttributes>,
      review: HostApiCoreServices['checkAccess'],
      recheck: boolean,
    ) => {
      if (currentCoreRef.current !== core) {
        throw new Error('Access review host has changed');
      }
      // Rechecks must use the fresh, strict host operation. An initial review may fail open.
      const key = JSON.stringify([recheck, attributes]);
      const cache = cacheRef.current;
      const now = Date.now();
      const cached = cache.get(key);
      if (cached) {
        if ('timestamp' in cached) {
          if (now - cached.timestamp < ACCESS_REVIEW_CACHE_TTL_MS) {
            return cached.value;
          }
          cache.delete(key);
        } else {
          // An identical review is already in flight; share it.
          return cached.promise;
        }
      }
      // Prune entries for rows that will never remount. Limit sweeps to once per
      // TTL so a burst of new row reviews does not repeatedly scan the cache.
      if (now - lastSweepRef.current >= ACCESS_REVIEW_CACHE_TTL_MS) {
        lastSweepRef.current = now;
        for (const [cachedKey, entry] of cache) {
          if ('timestamp' in entry && now - entry.timestamp >= ACCESS_REVIEW_CACHE_TTL_MS) {
            cache.delete(cachedKey);
          }
        }
      }
      const generation = generationRef.current;
      const promise = review
        .call(core, attributes)
        .then((value) => {
          // An identity change invalidates in-flight results: writing back would
          // seed the cleared cache with the previous identity's grant.
          if (generationRef.current === generation) {
            if (recheck) {
              cache.delete(key);
            } else {
              cache.set(key, { timestamp: Date.now(), value });
            }
          }
          return value;
        })
        .catch((error) => {
          // Failed reviews are not cached; the next call retries.
          // Same guard: don't touch the new identity's entry.
          if (generationRef.current === generation) {
            cache.delete(key);
          }
          throw error;
        });
      cache.set(key, { promise });
      return promise;
    },
    [core],
  );

  const value = React.useMemo<HostApiCoreServices>(() => {
    const { checkAccess, recheckAccess } = core;
    return {
      ...core,
      checkAccess: (attributes) => reviewAccess(attributes, checkAccess, false),
      recheckAccess: recheckAccess
        ? (attributes) => reviewAccess(attributes, recheckAccess, true)
        : undefined,
    };
  }, [core, reviewAccess]);

  return <HostApiCoreContext.Provider value={value}>{children}</HostApiCoreContext.Provider>;
};
