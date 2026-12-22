/**
 * A `describe` for suites that are too slow to run on every pull request. They are listed in the
 * Cypress app and run in any local run, and are skipped in the GitHub CI, which is where
 * `GITHUB_RUN_ID` is set.
 *
 * Keep at least one suite that always runs in the same spec file: the CI runs a large spec on its
 * own and fails when that run has no tests, because there is no coverage report to collect.
 */
export const describeOffline: Mocha.PendingSuiteFunction = Cypress.env('GITHUB_RUN_ID')
  ? describe.skip
  : describe;
