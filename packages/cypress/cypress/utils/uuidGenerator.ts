/**
 * Generates a deterministic unique identifier for test runs.
 *
 * The identifier is derived from the spec file path, CI build number, and the
 * Cypress results directory. CI assigns a different results directory to each
 * browser matrix lane, so the same spec can run concurrently without sharing
 * project or resource names. The deterministic inputs keep setup and cleanup
 * aligned across cross-origin spec re-evaluations and reruns.
 *
 * Jenkins provides BUILD_NUMBER, GitHub Actions provides GITHUB_RUN_ID.
 * CY_RESULTS_DIR is injected by the Cypress CI workflow and falls back to a
 * stable local value when it is not configured.
 * Falls back to '0' for local dev.
 */
export const generateTestUUID = (): string => {
  const spec = Cypress.spec.relative;
  const build = Cypress.env('BUILD_NUMBER') || Cypress.env('GITHUB_RUN_ID') || '0';
  const resultsDir = Cypress.env('CY_RESULTS_DIR') || 'local';
  const input = `${spec}:${build}:${resultsDir}`;
  let hash = 0;
  for (let i = 0; i < input.length; i++) {
    hash = ((hash << 5) - hash + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash).toString().slice(0, 6).padStart(6, '0');
};
