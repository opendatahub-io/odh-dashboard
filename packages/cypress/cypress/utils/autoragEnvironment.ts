import { provisionProjectForAutoX, waitForAutoragManagedPipelines } from './autoXPipelines';
import {
  cleanupAutoragInfrastructure,
  resetAutoragConnections,
  resetAutoragPgvectorCollections,
  provisionAutoragPgvector,
} from './oc_commands/autoragInfra';
import { deleteAutoragPipelineRuns } from './oc_commands/autoragRuns';
import { deleteAutoXS3TestFiles } from './oc_commands/autoXS3Cleanup';
import { waitForAutoXDspaReady } from './oc_commands/autoX';
import { deleteOpenShiftProject, verifyOpenShiftProjectExists } from './oc_commands/project';
import type { AutoragConnectionOwnership } from './autoragTestFlows';
import type { AutoragTestData } from '../types';

const AUTORAG_PROJECT_DELETE_TIMEOUT_MS = 300_000;
const AUTORAG_PROJECT_DELETE_POLL_INTERVAL_MS = 2_000;
const AUTORAG_PROJECT_DELETE_MAX_ATTEMPTS =
  Math.floor(AUTORAG_PROJECT_DELETE_TIMEOUT_MS / AUTORAG_PROJECT_DELETE_POLL_INTERVAL_MS) + 1;

const waitForOpenShiftProjectDeleted = (
  projectName: string,
  maxAttempts = AUTORAG_PROJECT_DELETE_MAX_ATTEMPTS,
  pollIntervalMs = AUTORAG_PROJECT_DELETE_POLL_INTERVAL_MS,
): Cypress.Chainable<void> => {
  const check = (attempt: number): Cypress.Chainable<void> =>
    verifyOpenShiftProjectExists(projectName).then((exists) => {
      if (!exists) {
        return cy.wrap(undefined as void);
      }
      if (attempt >= maxAttempts) {
        Cypress.log({
          name: 'AutoRAG cleanup',
          message:
            `Project ${projectName} is still terminating after ` +
            `${Math.round(((maxAttempts - 1) * pollIntervalMs) / 1000)} seconds; ` +
            'continuing teardown.',
        });
        return cy.wrap(undefined as void);
      }
      cy.log(
        `Waiting for project ${projectName} to be fully deleted ` +
          `(attempt ${attempt}/${maxAttempts})`,
      );
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      return cy.wait(pollIntervalMs).then(() => check(attempt + 1));
    });

  return check(1);
};

/**
 * Keep teardown sequencing alive after synchronous setup errors.
 *
 * AutoRAG cleanup operations convert child-process and browser-network failures into result
 * values before reaching this boundary; Cypress command failures cannot be recovered by this
 * synchronous catch.
 */
const runBestEffortCleanup = <T>(
  label: string,
  operation: () => Cypress.Chainable<T>,
): Cypress.Chainable<void> =>
  cy.then(() => {
    try {
      return operation();
    } catch {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message: `${label} cleanup failed; continuing with remaining teardown.`,
      });
      return undefined as void;
    }
  }) as unknown as Cypress.Chainable<void>;

export type AutoragEnvironment = {
  projectName: string;
  projectProvisioned: boolean;
  dspaSecretName: string;
  s3SecretName: string;
  maasSecretName: string;
  vectorDbSecretName: string;
  awsBucket: AutoragTestData['awsBucket'];
  provisionPgvector: boolean;
  ready: boolean;
  connectionOwnership: AutoragConnectionOwnership;
  ownedRunIds: Set<string>;
  ownedS3Prefixes: Set<string>;
};

export const createAutoragEnvironment = (
  testData: AutoragTestData,
  projectName: string,
  options: { provisionPgvector?: boolean } = {},
): AutoragEnvironment => ({
  projectName,
  projectProvisioned: false,
  dspaSecretName: testData.dspaSecretName,
  s3SecretName: testData.s3SecretName,
  maasSecretName: testData.maasSecretName,
  vectorDbSecretName: testData.vectorDbSecretName,
  awsBucket: testData.awsBucket,
  provisionPgvector: options.provisionPgvector ?? true,
  ready: false,
  connectionOwnership: {
    maasSecretCreated: false,
    vectorDbSecretCreated: false,
  },
  ownedRunIds: new Set<string>(),
  ownedS3Prefixes: new Set<string>(),
});

/**
 * Provision the namespace-scoped AutoX environment exactly once per suite.
 *
 * The readiness waits are deliberately kept here instead of in every page
 * flow. This is the primary CI runtime optimization: page tests reuse a
 * ready DSPA and managed-pipeline set.
 */
export const ensureAutoragEnvironmentReady = (environment: AutoragEnvironment): void => {
  const state = environment;
  if (state.ready) {
    return;
  }

  // Only destroy a project when this invocation reached project provisioning. A skipped
  // completion lane must not delete a same-named project that it did not create or reclaim.
  state.projectProvisioned = true;
  provisionProjectForAutoX(state.projectName, state.dspaSecretName, state.awsBucket);
  if (state.provisionPgvector) {
    provisionAutoragPgvector(state.projectName);
  }
  waitForAutoXDspaReady(state.projectName);
  waitForAutoragManagedPipelines(state.projectName);
  state.ready = true;
};

const cleanupAutoragS3Prefixes = (environment: AutoragEnvironment): Cypress.Chainable<void> =>
  Array.from(environment.ownedS3Prefixes).reduce<Cypress.Chainable<void>>(
    (chain, prefix) =>
      chain.then(
        () =>
          deleteAutoXS3TestFiles(environment.projectName, environment.awsBucket, `*${prefix}*`)
            .then((result) => {
              if (result.exitCode === 0) {
                environment.ownedS3Prefixes.delete(prefix);
                return;
              }
              Cypress.log({
                name: 'AutoRAG cleanup',
                message:
                  `AutoRAG S3 cleanup was incomplete for ${prefix} in ${environment.projectName}; ` +
                  'retaining the prefix for a final teardown attempt.',
              });
            })
            .then(() => undefined) as unknown as Cypress.Chainable<void>,
      ) as unknown as Cypress.Chainable<void>,
    cy.wrap(undefined as void),
  );

/**
 * Reset mutable test-owned state while preserving the project, DSPA, and
 * (when enabled) PGVector deployment.
 */
export const resetAutoragEnvironment = (
  environment: AutoragEnvironment,
  options: { allowIncompleteRuns?: boolean } = {},
): Cypress.Chainable<void> => {
  const state = environment;
  const cleanupSteps: Array<{
    label: string;
    operation: () => Cypress.Chainable<void>;
  }> = [];

  cleanupSteps.push({
    label: 'S3 object',
    operation: () => cleanupAutoragS3Prefixes(state),
  });

  cleanupSteps.push({
    label: 'AutoRAG connection',
    operation: () =>
      resetAutoragConnections(state.projectName, state.maasSecretName, state.vectorDbSecretName),
  });
  if (state.provisionPgvector && state.ready) {
    cleanupSteps.push({
      label: 'PGVector collection',
      operation: () => resetAutoragPgvectorCollections(state.projectName),
    });
  }

  return deleteAutoragPipelineRuns(state.projectName, state.ownedRunIds)
    .then((runsCleaned) => {
      if (!runsCleaned) {
        // Shared-project reset must not clear S3, connection, or PGVector state while an
        // owned run remains active; full teardown may continue to project deletion.
        Cypress.log({
          name: 'AutoRAG cleanup',
          message:
            `AutoRAG run cleanup did not finish in ${state.projectName}; ` +
            'skipping shared-state reset until the run is terminal.',
        });
        if (!options.allowIncompleteRuns) {
          throw new Error(
            `AutoRAG run cleanup did not finish in ${state.projectName}; refusing to reset shared state.`,
          );
        }
        return false;
      }

      return cleanupSteps
        .reduce<Cypress.Chainable<void>>(
          (chain, step) =>
            chain.then(() =>
              runBestEffortCleanup(step.label, step.operation),
            ) as unknown as Cypress.Chainable<void>,
          cy.wrap(undefined as void),
        )
        .then(() => true);
    })
    .then((runsCleaned) => {
      if (runsCleaned) {
        state.ownedRunIds.clear();
        state.connectionOwnership.maasSecretCreated = false;
        state.connectionOwnership.vectorDbSecretCreated = false;
      }
    }) as unknown as Cypress.Chainable<void>;
};

/**
 * Clean up a complete environment. Project deletion is part of this chain so
 * the caller observes the normal deletion path; a slow namespace is logged as a warning after the
 * bounded poll rather than failing the suite.
 */
export const destroyAutoragEnvironment = (
  environment: AutoragEnvironment,
): Cypress.Chainable<void> => {
  const state = environment;
  if (!state.projectProvisioned) {
    Cypress.log({
      name: 'AutoRAG cleanup',
      message: `Skipping teardown for ${state.projectName}; this invocation did not provision it.`,
    });
    return cy.wrap(undefined as void);
  }

  return resetAutoragEnvironment(state, { allowIncompleteRuns: true })
    .then(() =>
      runBestEffortCleanup('AutoRAG S3 final retry', () => cleanupAutoragS3Prefixes(state)),
    )
    .then(() =>
      runBestEffortCleanup('AutoRAG infrastructure', () =>
        cleanupAutoragInfrastructure(
          state.projectName,
          state.maasSecretName,
          state.vectorDbSecretName,
          state.connectionOwnership,
        ),
      ),
    )
    .then(() =>
      deleteOpenShiftProject(state.projectName, {
        // The delete request is synchronous only up to acceptance; namespace finalizers may
        // continue asynchronously, so the bounded poll below owns the wait and timeout policy.
        wait: false,
        ignoreNotFound: true,
      }),
    )
    .then(() => waitForOpenShiftProjectDeleted(state.projectName))
    .then(() => {
      state.ready = false;
      state.projectProvisioned = false;
    }) as unknown as Cypress.Chainable<void>;
};
