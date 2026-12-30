/* eslint-disable prefer-destructuring */
// We need to disable the prefer-destructuring rule here due to an issue with how environment variables are handled in the build process with rspack.
import { KnownLabels } from '@odh-dashboard/k8s-core';
import { PAGE_BRANDING } from './branding';

function resolvePositivePollInterval(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

const POLL_INTERVAL_KEY = 'POLL_INTERVAL';
const FAST_POLL_INTERVAL_KEY = 'FAST_POLL_INTERVAL';

function getPollIntervalFromWindow(
  key: typeof POLL_INTERVAL_KEY | typeof FAST_POLL_INTERVAL_KEY,
): number | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }

  return resolvePositivePollInterval(Reflect.get(window, key));
}

const POLL_INTERVAL =
  getPollIntervalFromWindow(POLL_INTERVAL_KEY) ??
  resolvePositivePollInterval(Number(process.env.POLL_INTERVAL)) ??
  30000;

const FAST_POLL_INTERVAL =
  getPollIntervalFromWindow(FAST_POLL_INTERVAL_KEY) ??
  resolvePositivePollInterval(Number(process.env.FAST_POLL_INTERVAL)) ??
  3000;

/**
 * The build's product name, never branded. Use it where code compares the name to decide behavior, and
 * in statements that only hold for the build, such as "certified and supported" or a versioned document.
 */
const PRODUCT_IDENTITY_NAME = process.env.ODH_PRODUCT_NAME ?? '';

/** The product name to show: the brand's name when the page has one, else the build's name. */
const ODH_PRODUCT_NAME = PAGE_BRANDING?.appName ?? PRODUCT_IDENTITY_NAME;

const LABEL_SELECTOR_DASHBOARD_RESOURCE = `${KnownLabels.DASHBOARD_RESOURCE}=true`;

export {
  POLL_INTERVAL,
  FAST_POLL_INTERVAL,
  ODH_PRODUCT_NAME,
  PRODUCT_IDENTITY_NAME,
  LABEL_SELECTOR_DASHBOARD_RESOURCE,
};
