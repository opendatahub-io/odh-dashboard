/**
 * Utility functions for conditionally skipping tests based on cluster configuration.
 */

import {
  SupportedArea,
  type SupportedAreasState,
  type SupportedComponentFlagValue,
} from '@odh-dashboard/plugin-core/areas';
import { SupportedAreasStateMap } from '@odh-dashboard/internal/concepts/areas/const';
import { getClusterArchitecture, type ClusterArchitecture } from './oc_commands/baseCommands';

/** Skips the entire suite (including its setup hooks) when the cluster is ARM. */
export const skipOnArm = (): void => {
  before(function skipSuiteOnArm() {
    const cachedArch = Cypress.env('CLUSTER_ARCH') as ClusterArchitecture | undefined;
    const archChain = cachedArch
      ? cy.wrap(cachedArch)
      : getClusterArchitecture({ strict: true }).then((arch) => {
          Cypress.env('CLUSTER_ARCH', arch);
          return arch;
        });

    return archChain.then((architecture) => {
      if (architecture === 'arm64') {
        this.skip();
      }
    });
  });
};

/**
 * Checks if the current cluster is a BYOIDC (Bring Your Own Identity Provider) cluster.
 * BYOIDC clusters use external identity providers (like Keycloak) instead of LDAP/htpasswd.
 *
 * @returns boolean indicating if CLUSTER_AUTH is set to 'oidc'
 */
export const isBYOIDCCluster = (): boolean => Cypress.env('CLUSTER_AUTH') === 'oidc';

/**
 * Skips all tests in a describe block if running on a BYOIDC cluster.
 * Call this at the top level of your describe block (not inside before/beforeEach).
 *
 * IMPORTANT: This must be called BEFORE any before() hooks in your describe block
 * to ensure the before() setup is also skipped.
 *
 * @param reason - Optional custom reason for skipping
 *
 * @example
 * describe('Tests requiring LDAP', () => {
 *   skipSuiteIfBYOIDC();
 *
 *   before(() => { ... });
 *   it('test 1', () => { ... });
 *   it('test 2', () => { ... });
 * });
 */
export const skipSuiteIfBYOIDC = (
  reason = 'This test suite is not supported on BYOIDC clusters.',
): void => {
  // Skip the before() hook setup on BYOIDC clusters
  // IMPORTANT: Do NOT use any cy commands before this.skip() - it causes promise conflicts
  before(function skipSetupOnBYOIDC() {
    if (isBYOIDCCluster()) {
      // eslint-disable-next-line no-console
      console.log(`[SKIP] ${reason}`);
      this.skip();
    }
  });

  // Skip each individual test on BYOIDC clusters
  beforeEach(function skipOnBYOIDC() {
    if (isBYOIDCCluster()) {
      this.skip();
    }
  });
};

/**
 * Skips the current test if running on a BYOIDC cluster.
 * Must be called at the beginning of a test function (not an arrow function).
 *
 * @param context - The Mocha test context (`this` from within a test function)
 * @param reason - Optional custom reason for skipping (defaults to LDAP users message)
 *
 * @example
 * it('Test that requires LDAP users', function () {
 *   skipIfBYOIDC(this);
 *   // ... test code
 * });
 *
 * @example
 * it('Test with custom skip reason', function () {
 *   skipIfBYOIDC(this, 'Custom OIDC-related skip reason');
 *   // ... test code
 * });
 */
export const skipIfBYOIDC = (
  context: Mocha.Context,
  reason = 'This test is not fully supported on BYOIDC clusters.',
): void => {
  if (isBYOIDCCluster()) {
    // IMPORTANT: Do NOT use any cy commands before context.skip() - it causes promise conflicts
    // eslint-disable-next-line no-console
    console.log(`[SKIP] ${reason}`);
    context.skip();
  }
};

/**
 * TEMPORARY — delete once the `unifiedProjectSelector` dev flag leaves the areas state map
 * (tracked by epic RHAI-135387).
 *
 * Answers one build-time question: does this build still ship the dev flag?
 * `true` means the flag is still declared, so the legacy project selector is still in the
 * DOM and the legacy suites must run. `false` means it is gone and they must not.
 *
 * @param map - injectable for unit tests; defaults to the real areas state map.
 */
export const isUnifiedProjectSelectorShipped = (
  map: SupportedAreasState = SupportedAreasStateMap,
): boolean => {
  // Cast on purpose: SupportedAreasState is an index signature, so TS believes this lookup
  // is never undefined. It is, once the area entry is deleted from the state map.
  const area = map[SupportedArea.UNIFIED_PROJECT_SELECTOR] as
    | SupportedComponentFlagValue
    | undefined;
  return area?.devFlags?.includes('unifiedProjectSelector') ?? false;
};

/** `it` while the dev flag ships, `it.skip` once it is gone. */
export const legacyIt = isUnifiedProjectSelectorShipped() ? it : it.skip;

/** `describe` while the dev flag ships, `describe.skip` once it is gone. */
export const legacyDescribe = isUnifiedProjectSelectorShipped() ? describe : describe.skip;

const DEV_FLAGS_PARAM = 'devFeatureFlags';
const UNIFIED_PROJECT_SELECTOR_FLAG = 'unifiedProjectSelector';
/**
 * Appends the unified project selector dev flag to `path`, keeping any existing flags.
 * A `devFeatureFlags` already present is merged into a single parameter, and the fragment is
 * preserved at the end of the URL. `devFeatureFlags=true` is the all-flags shorthand, so the
 * path is returned untouched; `devFeatureFlags=false` throws, because the helper can only
 * enable one flag and the full flag list lives in the app.
 */
const addUnifiedProjectSelectorFlag = (path: string): string => {
  const hashIndex = path.indexOf('#');
  const beforeHash = hashIndex === -1 ? path : path.slice(0, hashIndex);
  const hash = hashIndex === -1 ? '' : path.slice(hashIndex);

  const queryIndex = beforeHash.indexOf('?');
  const pathname = queryIndex === -1 ? beforeHash : beforeHash.slice(0, queryIndex);
  const params =
    queryIndex === -1
      ? []
      : beforeHash
          .slice(queryIndex + 1)
          .split('&')
          .filter(Boolean);

  const isDevFlagsParam = (param: string): boolean =>
    param === DEV_FLAGS_PARAM || param.startsWith(`${DEV_FLAGS_PARAM}=`);

  const devFlagEntries = params
    .filter(isDevFlagsParam)
    .flatMap((param) =>
      param.includes('=') ? param.slice(param.indexOf('=') + 1).split(',') : [],
    );

  // `true` / `false` on its own is a shorthand for every known flag, not a flag name.
  if (devFlagEntries.length === 1 && devFlagEntries[0] === 'true') {
    return path;
  }
  if (devFlagEntries.length === 1 && devFlagEntries[0] === 'false') {
    throw new Error(
      'visitWithUnifiedProjectSelector cannot be used with devFeatureFlags=false: the helper can only enable one flag, not all of them off.',
    );
  }

  const existingFlags = devFlagEntries.filter(
    (entry) =>
      entry !== UNIFIED_PROJECT_SELECTOR_FLAG &&
      !entry.startsWith(`${UNIFIED_PROJECT_SELECTOR_FLAG}=`) &&
      entry !== 'true' &&
      entry !== 'false',
  );

  const query = [
    ...params.filter((param) => !isDevFlagsParam(param)),
    `${DEV_FLAGS_PARAM}=${[...existingFlags, `${UNIFIED_PROJECT_SELECTOR_FLAG}=true`].join(',')}`,
  ].join('&');

  return `${pathname}?${query}${hash}`;
};

/**
 * Visits `path` with the unified project selector dev flag turned on.
 * While the flag exists the query parameter is applied, merging any `devFeatureFlags` already
 * on the path into a single parameter and keeping the fragment intact. `devFeatureFlags=true`
 * already enables every flag, so the path is visited untouched; `devFeatureFlags=false`
 * throws, since the helper cannot express every flag off. Once the flag is gone the path is
 * visited untouched, so no call site changes on the day the flag is removed.
 */
export const visitWithUnifiedProjectSelector = (path: string): void => {
  cy.visitWithLogin(isUnifiedProjectSelectorShipped() ? addUnifiedProjectSelectorFlag(path) : path);
};
