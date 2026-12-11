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
import type { AutoragConnectionOwnership } from './autoragTestFlows';
import type { AutoragTestData } from '../types';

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
export const resetAutoragEnvironment = (environment: AutoragEnvironment): void => {
  const state = environment;
  deleteAutoragPipelineRuns(state.projectName, state.ownedRunIds);

  for (const prefix of state.ownedS3Prefixes) {
    deleteAutoXS3TestFiles(state.projectName, state.awsBucket, `*${prefix}*`);
  }

  resetAutoragConnections(state.projectName, state.maasSecretName, state.vectorDbSecretName);
  if (state.provisionPgvector && state.ready) {
    resetAutoragPgvectorCollections(state.projectName);
  }

  state.ownedRunIds.clear();
  state.ownedS3Prefixes.clear();
  state.connectionOwnership.maasSecretCreated = false;
  state.connectionOwnership.vectorDbSecretCreated = false;
};

/**
 * Clean up a complete environment. The fast suite disables in-process retries;
 * a CI/spec rerun creates a fresh short-suffix environment.
 */
export const destroyAutoragEnvironment = (environment: AutoragEnvironment): void => {
  const state = environment;
  resetAutoragEnvironment(state);
  cleanupAutoragInfrastructure(
    state.projectName,
    state.maasSecretName,
    state.vectorDbSecretName,
    state.connectionOwnership,
  );
};
