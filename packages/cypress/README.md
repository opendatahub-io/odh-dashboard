# Open Data Hub Dashboard Cypress Tests

For directions on running End-to-End (e2e) tests, see the [E2E guide](cypress/tests/e2e/README.md).

## AutoML Dataset-Split Coverage

`automl/testAutomlDatasetSplit.cy.ts` keeps the `@AutoML` tag. The recurring
`@AutoMLCI` smoke selection runs only binary classification.

Run both dataset-split cases manually each week and before merging changes to
AutoML dataset selection, uploads, sampling, or the shared `configureAutomlRun`
helper. Record the command, tested revision, cluster version, and result in the
relevant PR or test report. From the repository root, with `CY_TEST_CONFIG` set
and `oc` logged in to the configured cluster, run:

```bash
BUILD_NUMBER="$(uuidgen)" pnpm run test:cypress:e2e \
  --spec "../packages/cypress/cypress/tests/e2e/automl/testAutomlDatasetSplit.cy.ts" \
  --env grepTags=@AutoML
```

Each case stops its submitted run and waits for a terminal state before the next
case starts. If termination cannot be confirmed, the suite blocks further runs
and retains the project and S3 inputs for investigation; remove those resources
manually after confirming the run has stopped.
