import type { AbsoluteTimeRange } from '@perses-dev/core';
import { PERSES_PROXY_BASE_PATH } from '../perses-client/perses-client';

const getPersesApiBasePath = (): string => {
  if (typeof window === 'undefined') {
    return PERSES_PROXY_BASE_PATH;
  }
  return (
    window.PERSES_APP_CONFIG?.api_prefix ||
    window.PERSES_PLUGIN_ASSETS_PATH ||
    PERSES_PROXY_BASE_PATH
  );
};

const toIsoDate = (timestampMs: number): string => new Date(timestampMs).toISOString().slice(0, 10);

export const addTimeRangeQuery = (
  query: Record<string, string>,
  timeRange: AbsoluteTimeRange,
): Record<string, string> => {
  if (query.range !== 'custom') {
    return query;
  }

  const startMs = timeRange.start.getTime();
  const endMs = timeRange.end.getTime();
  return {
    ...query,
    from: toIsoDate(startMs),
    // Metering treats `to` as an inclusive UTC date. Perses time ranges end exclusively.
    to: toIsoDate(Math.max(startMs, endMs - 1)),
  };
};

type BuildRequestUrlOptions = {
  path: string;
  query?: Record<string, string>;
};

const hasTraversalSegment = (path: string): boolean => {
  let decodedPath = path;
  for (let i = 0; i < 5; i += 1) {
    try {
      const nextPath = decodeURIComponent(decodedPath);
      if (nextPath === decodedPath) {
        break;
      }
      decodedPath = nextPath;
    } catch {
      return true;
    }
  }
  return decodedPath.split(/[\\/]/).some((segment) => segment === '.' || segment === '..');
};

/**
 * Builds a same-origin URL through the Perses proxy. `path` is expected to contain
 * the Perses proxy route and the upstream endpoint, as in the RestStatQuery POC.
 */
export const buildRestStatRequestUrl = ({ path, query }: BuildRequestUrlOptions): string => {
  if (path.startsWith('//') || /^[a-z][a-z\d+.-]*:/i.test(path)) {
    throw new Error('RestStatQuery path must be a same-origin Perses proxy path.');
  }

  const basePath = getPersesApiBasePath().replace(/\/+$/, '');
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (hasTraversalSegment(normalizedPath)) {
    throw new Error('RestStatQuery path must stay under the Perses datasource proxy path.');
  }
  const url = new URL(`${basePath}${normalizedPath}`, window.location.origin);
  const proxyPathPrefix = `${new URL(`${basePath}/`, window.location.origin).pathname.replace(
    /\/+$/,
    '',
  )}/proxy/`;

  if (url.origin !== window.location.origin) {
    throw new Error('RestStatQuery path must stay on the dashboard origin.');
  }
  if (!url.pathname.startsWith(proxyPathPrefix)) {
    throw new Error('RestStatQuery path must stay under the Perses datasource proxy path.');
  }

  for (const [key, value] of Object.entries(query ?? {})) {
    url.searchParams.set(key, value);
  }
  return `${url.pathname}${url.search}`;
};
