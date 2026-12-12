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

const AUTORAG_PROJECT_DELETE_TIMEOUT_MS = 300000;

const waitForOpenShiftProjectDeleted = (
  projectName: string,
  maxAttempts = 150,
  pollIntervalMs = 2000,
): Cypress.Chainable<void> => {
  const check = (attempt: number): Cypress.Chainable<void> =>
    verifyOpenShiftProjectExists(projectName).then((exists) => {
      if (!exists) {
        return cy.wrap(undefined as void);
      }
      if (attempt >= maxAttempts) {
        throw new Error(
          `Project ${projectName} still exists after ${maxAttempts} deletion checks.`,
        );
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

  provisionProjectForAutoX(state.projectName, state.dspaSecretName, state.awsBucket);
  if (state.provisionPgvector) {
    provisionAutoragPgvector(state.projectName);
  }
  waitForAutoXDspaReady(state.projectName);
  waitForAutoragManagedPipelines(state.projectName);
  state.ready = true;
};

/**
 * Reset mutable test-owned state while preserving the project, DSPA, and
 * (when enabled) PGVector deployment.
 */
export const resetAutoragEnvironment = (
  environment: AutoragEnvironment,
): Cypress.Chainable<void> => {
  const state = environment;
  const cleanupSteps: Array<{
    label: string;
    operation: () => Cypress.Chainable<void>;
  }> = [
    {
      label: 'pipeline run',
      operation: () => deleteAutoragPipelineRuns(state.projectName, state.ownedRunIds),
    },
  ];

  for (const prefix of state.ownedS3Prefixes) {
    cleanupSteps.push({
      label: 'S3 object',
      operation: () =>
        deleteAutoXS3TestFiles(
          state.projectName,
          state.awsBucket,
          `*${prefix}*`,
        ) as unknown as Cypress.Chainable<void>,
    });
  }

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

  return cleanupSteps
    .reduce<Cypress.Chainable<void>>(
      (chain, step) =>
        chain.then(() =>
          runBestEffortCleanup(step.label, step.operation),
        ) as unknown as Cypress.Chainable<void>,
      cy.wrap(undefined as void),
    )
    .then(() => {
      state.ownedRunIds.clear();
      state.ownedS3Prefixes.clear();
      state.connectionOwnership.maasSecretCreated = false;
      state.connectionOwnership.vectorDbSecretCreated = false;
    }) as unknown as Cypress.Chainable<void>;
};

/**
 * Clean up a complete environment. Project deletion is part of this chain so
 * the caller cannot finish while the namespace is still terminating.
 */
export const destroyAutoragEnvironment = (
  environment: AutoragEnvironment,
): Cypress.Chainable<void> => {
  const state = environment;
  return resetAutoragEnvironment(state)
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
        timeout: AUTORAG_PROJECT_DELETE_TIMEOUT_MS,
        wait: true,
        ignoreNotFound: true,
      }),
    )
    .then(() => waitForOpenShiftProjectDeleted(state.projectName))
    .then(() => {
      state.ready = false;
    }) as unknown as Cypress.Chainable<void>;
};
