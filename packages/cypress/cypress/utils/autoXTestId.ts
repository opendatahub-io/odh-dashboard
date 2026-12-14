/**
 * Scope AutoX resources to the spec, build, and browser job. CY_RESULTS_DIR is
 * already injected into Cypress config and differs between concurrent CI jobs.
 * Deterministic inputs keep setup and cleanup aligned across spec re-evaluations.
 */
export const generateAutoXTestId = (): string => {
  const build = Cypress.env('BUILD_NUMBER') || Cypress.env('GITHUB_RUN_ID') || '0';
  const resultsDir = Cypress.env('CY_RESULTS_DIR') || 'local';
  const input = `${Cypress.spec.relative}:${build}:${resultsDir}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index++) {
    hash = Math.imul(hash ^ input.charCodeAt(index), 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
};
