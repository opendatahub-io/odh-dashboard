/**
 * A `describe` for specs that are too slow to run on every pull request. They are listed in the
 * Cypress app and run in any local run, and are skipped (reported as pending) in the GitHub CI,
 * which is where `GITHUB_RUN_ID` is set.
 */
export const describeOffline: Mocha.PendingSuiteFunction = Cypress.env('GITHUB_RUN_ID')
  ? describe.skip
  : describe;
