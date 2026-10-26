/* eslint-disable cypress/no-unnecessary-waiting */
import { createDataConnection } from './dataConnection';
import { ensureAdminOcSession, getClusterArchitecture } from './baseCommands';
import { AWS_BUCKETS } from '../s3Buckets';
import type { CommandLineResult, DataConnectionReplacements } from '../../types';
import { createCleanProject } from '../projectChecker';
import { failOnDeploymentStatus } from '../failEarly';

/**
 * Provision (using oc) a Project in order to make it usable with model seving
 * (creates a Data Connection also)
 *
 * @param projectName Project Name
 * @param bucketKey AWS Bucket
 * @param customDataConnectionYamlPath DC Yaml Value
 */
export const provisionProjectForModelServing = (
  projectName: string,
  bucketKey: 'BUCKET_1' | 'BUCKET_3',
  customDataConnectionYamlPath?: string,
): void => {
  // Project provisioning requires admin privileges (create project, label namespace, apply secrets).
  // A previous test may have switched the oc session to a non-admin user via visitWithLogin.
  ensureAdminOcSession();
  cy.log(`Provisioning project with bucket key: ${bucketKey}`);

  const bucketConfig = AWS_BUCKETS[bucketKey];

  // Provision a Project
  createCleanProject(projectName);

  // Create a pipeline-compatible Data Connection
  const dataConnectionReplacements: DataConnectionReplacements = {
    NAMESPACE: projectName,
    AWS_ACCESS_KEY_ID: Buffer.from(AWS_BUCKETS.AWS_ACCESS_KEY_ID).toString('base64'),
    AWS_DEFAULT_REGION: Buffer.from(bucketConfig.REGION).toString('base64'),
    AWS_S3_BUCKET: Buffer.from(bucketConfig.NAME).toString('base64'),
    AWS_S3_ENDPOINT: Buffer.from(bucketConfig.ENDPOINT).toString('base64'),
    AWS_SECRET_ACCESS_KEY: Buffer.from(AWS_BUCKETS.AWS_SECRET_ACCESS_KEY).toString('base64'),
  };
  createDataConnection(dataConnectionReplacements, customDataConnectionYamlPath);
};

/**
 * Type for InferenceService Condition
 */
type InferenceServiceCondition = {
  type: string;
  status: string;
  reason?: string;
  message?: string;
  lastTransitionTime?: string;
  severity?: string;
};

/**
 * Type for InferenceService State
 */
type InferenceServiceState = {
  status?: {
    conditions?: InferenceServiceCondition[];
    modelStatus?: {
      states?: {
        activeModelState?: string;
        targetModelState?: string;
      };
      transitionStatus?: string;
      lastFailureInfo?: {
        reason?: string;
        message?: string;
        location?: string;
        modelRevisionName?: string;
        time?: string;
      };
    };
    deploymentMode?: string;
  };
};

/**
 * Type for LLMInferenceService State
 */
type LLMInferenceServiceState = {
  status?: {
    conditions?: InferenceServiceCondition[];
  };
};

/**
 * Type for Condition Check
 */
type ConditionCheck = {
  type: string;
  expectedStatus: string;
  check: (condition: InferenceServiceCondition) => boolean;
  name: string;
};

/**
 * Type for Condition Check Options
 */
type ConditionCheckOptions = {
  checkLatestDeploymentReady?: boolean;
  checkReady?: boolean;
  checkStopped?: boolean;
  requireLoadedState?: boolean;
  isLargeModel?: boolean;
};

/**
 * Gets the project-scoped ServingRuntime referenced by an InferenceService.
 */
export const getInferenceServiceServingRuntimeName = (
  inferenceServiceName: string,
  namespace: string,
): Cypress.Chainable<string> =>
  cy
    .exec(
      `oc get inferenceservice ${inferenceServiceName} -n ${namespace} -o jsonpath='{.spec.predictor.model.runtime}'`,
    )
    .then((result: CommandLineResult) => {
      const servingRuntimeName = result.stdout.trim();

      if (!servingRuntimeName) {
        throw new Error(
          `InferenceService ${inferenceServiceName} does not reference a project-scoped ServingRuntime`,
        );
      }

      return cy.wrap(servingRuntimeName);
    });

/**
 * Safely get a string value, defaulting to an empty string
 */
const safeString = (value: string | undefined | null): string => value ?? '';

/**
 * Check InferenceService active model state and additional conditions
 *
 * @param serviceName InferenceService name
 * @param namespace The namespace where the InferenceService is deployed
 * @param options Optional configuration for condition checks
 * @returns Result Object of the operation
 */
// KServe `reason` values on the Ready condition that indicate a terminal, non-recoverable
// failure. These will never self-heal regardless of how many pod restarts occur.
const TERMINAL_FAILURE_REASONS = new Set([
  'ModelLoadFailed',
  'InvalidStorageURI',
  'BlockedByFailedLoad',
  'RuntimeDisabled',
  'NoSupportingRuntime',
  'RuntimeNotRecognized',
]);

export const checkInferenceServiceState = (
  serviceName: string,
  namespace: string,
  options: ConditionCheckOptions = {},
): Cypress.Chainable<Cypress.Exec> => {
  const ocCommand = `oc get InferenceService ${serviceName} -n ${namespace} -o json`;
  const maxAttempts = 24; // 24 attempts × 10 s wait = ~4 minutes maximum OR ~8 minutes if LLM
  let attempts = 0;

  let waitTime = options.isLargeModel ? 20_000 : 10_000; // 20 seconds or 10 seconds

  const checkState = (): Cypress.Chainable<Cypress.Exec> =>
    cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
      attempts++;

      // Log raw command output for debugging
      cy.log(`Raw command output (attempt ${attempts}):
        Exit code: ${result.exitCode}
        Stdout length: ${result.stdout.length}
        Stderr: ${result.stderr || 'none'}`);

      // Check if the command failed
      if (result.exitCode !== 0) {
        const errorMsg = `Command failed with exit code ${result.exitCode}: ${result.stderr}`;
        cy.log(`❌ ${errorMsg}`);
        throw new Error(errorMsg);
      }

      // Check if stdout is empty
      if (!result.stdout.trim()) {
        const errorMsg = 'Command succeeded but returned empty output';
        cy.log(`❌ ${errorMsg}`);
        throw new Error(errorMsg);
      }

      let serviceState: InferenceServiceState;
      try {
        // Log the first 100 characters of stdout for debugging
        cy.log(`Attempting to parse JSON (first 100 chars): ${result.stdout.substring(0, 100)}...`);
        serviceState = JSON.parse(result.stdout) as InferenceServiceState;
      } catch (error) {
        const errorMsg = `Failed to parse InferenceService JSON: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`;
        cy.log(`❌ ${errorMsg}`);
        cy.log(`Raw stdout: ${result.stdout}`);
        throw new Error(errorMsg);
      }

      // Check active model state
      const activeModelState =
        serviceState.status?.modelStatus?.states?.activeModelState || 'EMPTY';
      const targetModelState =
        serviceState.status?.modelStatus?.states?.targetModelState || 'EMPTY';
      const transitionStatus = serviceState.status?.modelStatus?.transitionStatus || 'EMPTY';
      const lastFailureReason = serviceState.status?.modelStatus?.lastFailureInfo?.reason || '';
      const lastFailureMessage = serviceState.status?.modelStatus?.lastFailureInfo?.message || '';
      const conditions = serviceState.status?.conditions || [];

      // Check deployment mode — Standard mode does not populate activeModelState;
      // readiness is tracked through conditions only.
      const actualDeploymentMode = serviceState.status?.deploymentMode || 'EMPTY';
      const isStandardMode = actualDeploymentMode === 'Standard';

      // Detailed initial logging
      cy.log(`🧐 Attempt ${attempts}: Checking InferenceService state
        Service Name: ${serviceName}
        Active Model State: ${activeModelState}
        Target Model State: ${targetModelState}
        Transition Status: ${transitionStatus}
        Last Failure Reason: ${lastFailureReason || '(none)'}
        Last Failure Message: ${lastFailureMessage || '(none)'}
        Deployment Mode: ${actualDeploymentMode}
        Total Conditions: ${conditions.length}`);

      // Prepare condition checks with logging
      const conditionChecks: ConditionCheck[] = [];

      // Only add condition checks that are explicitly enabled
      if (options.checkLatestDeploymentReady) {
        conditionChecks.push({
          type: 'LatestDeploymentReady',
          expectedStatus: 'True',
          check: (condition) =>
            condition.type === 'LatestDeploymentReady' && condition.status === 'True',
          name: 'Latest Deployment Ready',
        });
      }

      if (options.checkReady) {
        conditionChecks.push({
          type: 'Ready',
          expectedStatus: 'True',
          check: (condition) => condition.type === 'Ready' && condition.status === 'True',
          name: 'Service Ready',
        });
      }

      if (options.checkStopped) {
        conditionChecks.push({
          type: 'Stopped',
          expectedStatus: 'True',
          check: (condition) => condition.type === 'Stopped' && condition.status === 'True',
          name: 'Service Stopped',
        });
      }

      // If no condition checks are specified, skip condition validation
      const shouldValidateConditions = conditionChecks.length > 0;

      // Perform condition checks with detailed logging
      const checkedConditions = conditionChecks.map((condCheck) => {
        const foundCondition = conditions.find((condition) => condition.type === condCheck.type);

        const isPassed = foundCondition ? condCheck.check(foundCondition) : false;

        // Detailed condition logging
        cy.log(`🔍 Condition Check: ${condCheck.name}
          Type: ${condCheck.type}
          Expected Status: ${condCheck.expectedStatus}
          Found Condition: ${foundCondition ? 'Yes' : 'No'}
          Status: ${safeString(foundCondition?.status)}
          Reason: ${safeString(foundCondition?.reason)}
          Passed: ${isPassed ? '✅' : '❌'}`);

        return {
          ...condCheck,
          foundCondition,
          isPassed,
        };
      });

      // activeModelState is only meaningful in RawDeployment mode.
      // Standard mode keeps it empty while using conditions for readiness tracking.
      const isModelLoaded = activeModelState === 'Loaded';
      const loadedCheckApplies = !isStandardMode && options.requireLoadedState !== false;

      cy.log(
        `Active Model State Check: ${
          isStandardMode
            ? '⏭ Skipped (Standard mode uses conditions)'
            : isModelLoaded
            ? '✅ Loaded'
            : '❌ Not Loaded'
        }`,
      );
      cy.log(`📋 InferenceService ${serviceName} deployment mode: ${actualDeploymentMode}`);

      // Build full condition detail string — used in all error messages below.
      const buildConditionDetails = (): string =>
        conditions
          .map(
            (c) =>
              `Type: ${safeString(c.type)}, Status: ${safeString(c.status)}, Reason: ${safeString(
                c.reason,
              )}, Message: ${safeString(c.message)}`,
          )
          .join('\n');

      // --- Terminal failure detection (KServe-specific, both Standard and RawDeployment) ---
      //
      // KServe writes failure state in this order:
      //   1. targetModelState  → 'FailedToLoad'         (set before activeModelState changes)
      //   2. transitionStatus  → 'BlockedByFailedLoad'  (set in both Standard and RawDeployment)
      //   3. activeModelState  → may remain '' or 'Loaded' from a prior successful load
      //
      // Checking only activeModelState === 'Failed' misses the common cases:
      //   • Standard mode: activeModelState is never written, it stays ''
      //   • RawDeployment first-load failure: activeModelState stays '' until KServe catches up
      //   • Redeployment failure: activeModelState still shows 'Loaded' for the old revision
      //
      // The authoritative terminal-failure signal is therefore targetModelState or transitionStatus.
      // lastFailureInfo.reason / .message carry the human-readable cause.
      const isTerminalLoadFailure =
        targetModelState === 'FailedToLoad' || transitionStatus === 'BlockedByFailedLoad';

      if (isTerminalLoadFailure) {
        const failureDetail =
          lastFailureReason || lastFailureMessage || 'no additional details available';
        const errorMessage =
          `❌ InferenceService ${serviceName} has a terminal load failure — stopping poll.\n` +
          `  targetModelState: ${targetModelState}\n` +
          `  transitionStatus: ${transitionStatus}\n` +
          `  lastFailureInfo.reason: ${lastFailureReason || '(none)'}\n` +
          `  lastFailureInfo.message: ${lastFailureMessage || '(none)'}\n` +
          `  Detail: ${failureDetail}\n` +
          `  Full Condition Details:\n  ${buildConditionDetails()}`;
        cy.log(errorMessage);
        throw new Error(errorMessage);
      }

      // --- Legacy activeModelState === 'Failed' guard ---
      // Catches the edge case where KServe sets activeModelState='Failed' directly
      // without setting targetModelState='FailedToLoad' (older controller versions).
      // Uses TERMINAL_FAILURE_REASONS to distinguish permanent failures from transient
      // pod restarts (e.g. RuntimeUnhealthy from OOMKill — those should keep polling).
      if (activeModelState === 'Failed') {
        const readyCondition = conditions.find((c) => c.type === 'Ready');
        const failReason = safeString(readyCondition?.reason);
        const isTerminal = TERMINAL_FAILURE_REASONS.has(failReason);

        cy.log(
          `⚠️ activeModelState is "Failed" — Ready condition reason: "${failReason}" — terminal: ${isTerminal}`,
        );

        if (isTerminal) {
          const terminalMsg =
            `❌ InferenceService ${serviceName} has a terminal failure (reason: ${failReason}) — aborting poll immediately\n` +
            `  Active Model State: ${activeModelState}\n` +
            `  Ready condition message: ${safeString(readyCondition?.message)}\n` +
            `  Full Condition Details:\n  ${buildConditionDetails()}`;
          cy.log(terminalMsg);
          throw new Error(terminalMsg);
        }
        // Non-terminal (e.g. RuntimeUnhealthy) — pod may recover, keep polling.
        cy.log(`ℹ️ Failure reason "${failReason}" is transient — continuing to poll`);
      }

      // Determine overall success
      const allConditionsPassed =
        !shouldValidateConditions || checkedConditions.every((check) => check.isPassed);

      if ((!loadedCheckApplies || isModelLoaded) && allConditionsPassed) {
        cy.log(
          `✅ InferenceService ${serviceName} meets all conditions after ${attempts} attempts`,
        );
        return cy.wrap(result);
      }

      // UI deployment status badge — only shows "Failed" when KServe has conclusively
      // marked the service as failed in the dashboard. Check before sleeping so a
      // genuine UI-level failure is caught without waiting the full interval.
      failOnDeploymentStatus(serviceName);

      if (attempts >= maxAttempts) {
        const errorMessage =
          `❌ InferenceService ${serviceName} did not meet all conditions within ~${
            (maxAttempts * waitTime) / 60_000
          } minutes\n` +
          `  Active Model State: ${activeModelState}\n` +
          `  Target Model State: ${targetModelState}\n` +
          `  Transition Status: ${transitionStatus}\n` +
          `  Last Failure Reason: ${lastFailureReason || '(none)'}\n` +
          `  Last Failure Message: ${lastFailureMessage || '(none)'}\n` +
          `  Condition Checks:\n  ${checkedConditions
            .map(
              (check) =>
                `${check.name}: ${check.isPassed ? '✅' : '❌'} (Status: ${safeString(
                  check.foundCondition?.status,
                )})`,
            )
            .join('\n  ')}\n` +
          `  Full Condition Details:\n  ${buildConditionDetails()}`;

        cy.log(errorMessage);
        throw new Error(errorMessage);
      } else {
        return cy.wait(waitTime).then(() => checkState());
      }
    });

  return getClusterArchitecture().then((clusterArchitectureResult) => {
    if (clusterArchitectureResult === 's390x') {
      waitTime = 40_000; // 40 seconds = 16 minutes total
      cy.log(
        `Arch "${clusterArchitectureResult}" detected — waiting ${
          waitTime / 1_000
        }s before next poll`,
      );
    }
    return checkState();
  });
};

/**
 * Deletes an LLMInferenceService from the cluster.
 * Must be called before deleteOpenShiftProject to avoid KServe finalizer hangs
 * that would time out the after() hook
 *
 * @param serviceName - The metadata.name of the LLMInferenceService to delete.
 * @param namespace - The namespace where the service is deployed.
 */
export const cleanupLLMInferenceService = (
  serviceName: string,
  namespace: string,
): Cypress.Chainable<Cypress.Exec> => {
  const ocCommand = `oc delete LLMInferenceService ${serviceName} -n ${namespace} --ignore-not-found`;
  cy.log(`Executing delete LLMInferenceService command: ${ocCommand}`);
  return cy.exec(ocCommand, { failOnNonZeroExit: false });
};

export const checkLLMInferenceServiceState = (
  serviceName: string,
  namespace: string,
  options: ConditionCheckOptions = {},
): Cypress.Chainable<Cypress.Exec> => {
  const ocCommand = `oc get LLMInferenceService ${serviceName} -n ${namespace} -o json`;
  const maxAttempts = 96; // 8 minutes / 5 seconds = 96 attempts
  let attempts = 0;

  const checkState = (): Cypress.Chainable<Cypress.Exec> =>
    cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
      attempts++;

      // Log raw command output for debugging
      cy.log(`Raw command output (attempt ${attempts}):
        Exit code: ${result.exitCode}
        Stdout length: ${result.stdout.length}
        Stderr: ${result.stderr || 'none'}`);

      // Check if the command failed
      if (result.exitCode !== 0) {
        const errorMsg = `Command failed with exit code ${result.exitCode}: ${result.stderr}`;
        cy.log(`❌ ${errorMsg}`);
        throw new Error(errorMsg);
      }

      // Check if stdout is empty
      if (!result.stdout.trim()) {
        const errorMsg = 'Command succeeded but returned empty output';
        cy.log(`❌ ${errorMsg}`);
        throw new Error(errorMsg);
      }

      let serviceState: LLMInferenceServiceState;
      try {
        // Log the first 100 characters of stdout for debugging
        cy.log(`Attempting to parse JSON (first 100 chars): ${result.stdout.substring(0, 100)}...`);
        serviceState = JSON.parse(result.stdout) as LLMInferenceServiceState;
      } catch (error) {
        const errorMsg = `Failed to parse LLMInferenceService JSON: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`;
        cy.log(`❌ ${errorMsg}`);
        cy.log(`Raw stdout: ${result.stdout}`);
        throw new Error(errorMsg);
      }
      const conditions = serviceState.status?.conditions || [];

      // Detailed initial logging
      cy.log(`🧐 Attempt ${attempts}: Checking LLMInferenceService state
        Service Name: ${serviceName}
        Total Conditions: ${conditions.length}`);

      // Prepare condition checks with logging
      const conditionChecks: ConditionCheck[] = [];

      // Only add condition checks that are explicitly enabled
      if (options.checkLatestDeploymentReady) {
        conditionChecks.push({
          type: 'LatestDeploymentReady',
          expectedStatus: 'True',
          check: (condition) =>
            condition.type === 'LatestDeploymentReady' && condition.status === 'True',
          name: 'Latest Deployment Ready',
        });
      }

      if (options.checkReady) {
        conditionChecks.push({
          type: 'Ready',
          expectedStatus: 'True',
          check: (condition) => condition.type === 'Ready' && condition.status === 'True',
          name: 'Service Ready',
        });
      }

      // If no condition checks are specified, skip condition validation
      const shouldValidateConditions = conditionChecks.length > 0;

      // Perform condition checks with detailed logging
      const checkedConditions = conditionChecks.map((condCheck) => {
        const foundCondition = conditions.find((condition) => condition.type === condCheck.type);

        const isPassed = foundCondition ? condCheck.check(foundCondition) : false;

        // Detailed condition logging
        cy.log(`🔍 Condition Check: ${condCheck.name}
          Type: ${condCheck.type}
          Expected Status: ${condCheck.expectedStatus}
          Found Condition: ${foundCondition ? 'Yes' : 'No'}
          Status: ${safeString(foundCondition?.status)}
          Reason: ${safeString(foundCondition?.reason)}
          Passed: ${isPassed ? '✅' : '❌'}`);

        return {
          ...condCheck,
          foundCondition,
          isPassed,
        };
      });

      // Determine overall success
      const allConditionsPassed =
        !shouldValidateConditions || checkedConditions.every((check) => check.isPassed);

      if (allConditionsPassed) {
        cy.log(
          `✅ LLMInferenceService ${serviceName} meets all conditions after ${attempts} attempts`,
        );
        return cy.wrap(result);
      }

      if (attempts >= maxAttempts) {
        // Prepare detailed error message with full condition details
        const conditionDetails = conditions
          .map(
            (condition) =>
              `Type: ${safeString(condition.type)}, Status: ${safeString(
                condition.status,
              )}, Reason: ${safeString(condition.reason)}, Message: ${safeString(
                condition.message,
              )}`,
          )
          .join('\n');

        const errorMessage = `❌ LLMInferenceService ${serviceName} did not meet all conditions within 8 minutes
          Condition Checks:
          ${checkedConditions
            .map(
              (check) =>
                `${check.name}: ${check.isPassed ? '✅' : '❌'} (Status: ${safeString(
                  check.foundCondition?.status,
                )})`,
            )
            .join('\n')}

          Full Condition Details:
          ${conditionDetails}`;

        cy.log(errorMessage);
        throw new Error(errorMessage);
      } else {
        return cy.wait(5000).then(() => {
          failOnDeploymentStatus(serviceName);
          return checkState();
        });
      }
    });

  return checkState();
};
/**
 * Validates tolerations in a workbench pod
 *
 * @param namespace The namespace where the workbench pod is running
 * @param modelName The prefix or partial name of the Model pod
 * @param expectedToleration The toleration to check for, or null if no toleration is expected
 * @param expectPodRunning Whether the pod is expected to be running
 * @returns Cypress.Chainable<string> that resolves to the result of the validation or pod name
 */
/**
 * Validates tolerations in an InferenceService resource.
 *
 * @param namespace The namespace where the InferenceService is deployed.
 * @param inferenceServiceName The name of the InferenceService resource.
 * @param expectedToleration The toleration object to check for, or null if no toleration is expected.
 * @returns Cypress.Chainable<void> that resolves after validation.
 */
export const validateInferenceServiceTolerations = (
  namespace: string,
  inferenceServiceName: string,
  expectedToleration: { key: string; operator: string; effect: string } | null,
): Cypress.Chainable<Cypress.Exec> => {
  // Construct the `oc` command to retrieve the InferenceService JSON
  const getInferenceServiceCmd = `oc get inferenceService ${inferenceServiceName} -n ${namespace} -o json`;

  // Log the command being executed for debugging purposes
  cy.log(`Executing command: ${getInferenceServiceCmd}`);

  return cy.exec(getInferenceServiceCmd, { failOnNonZeroExit: false }).then((result) => {
    // Handle command failure
    if (result.exitCode !== 0) {
      const errorMsg = result.stderr.includes('NotFound')
        ? `InferenceService "${inferenceServiceName}" not found in namespace "${namespace}".`
        : `Command failed: ${result.stderr}`;
      cy.log(`❌ Error executing command:\n${errorMsg}`);
      throw new Error(errorMsg);
    }

    // Parse JSON output to extract tolerations
    const inferenceService = JSON.parse(result.stdout);
    const tolerations = inferenceService.spec.predictor.tolerations || [];
    cy.log(`Found tolerations: ${JSON.stringify(tolerations)}`);

    if (expectedToleration) {
      // Validate that the expected toleration exists in the list
      const exists = tolerations.some(
        (t: { key: string; operator: string; effect: string }) =>
          t.key === expectedToleration.key &&
          t.operator === expectedToleration.operator &&
          t.effect === expectedToleration.effect,
      );

      if (!exists) {
        throw new Error(
          `Expected toleration ${JSON.stringify(
            expectedToleration,
          )} not found in InferenceService "${inferenceServiceName}".\n` +
            `Found tolerations: ${JSON.stringify(tolerations)}`,
        );
      }

      cy.log(
        `✅ Verified expected toleration exists in InferenceService "${inferenceServiceName}".`,
      );
    } else {
      // Validate that no tolerations exist
      if (tolerations.length > 0) {
        throw new Error(
          `Unexpected tolerations found in InferenceService "${inferenceServiceName}":\n${JSON.stringify(
            tolerations,
          )}`,
        );
      }

      cy.log(`✅ No tolerations found as expected in InferenceService "${inferenceServiceName}".`);
    }
  });
};

const VLLM_ADDITIONAL_ARGS = 'VLLM_ADDITIONAL_ARGS';

/**
 * Verifies a runtime arg was applied via VLLM_ADDITIONAL_ARGS on an LLMInferenceService.
 */
export const verifyLLMInferenceServiceRuntimeArgs = (
  namespace: string,
  llmInferenceServiceName: string,
  expectedArg: string,
): Cypress.Chainable<Cypress.Exec> => {
  const ocCommand = `oc get LLMInferenceService ${llmInferenceServiceName} -n ${namespace} -o json`;
  cy.log(`Executing command: ${ocCommand}`);

  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      throw new Error(
        `LLMInferenceService "${llmInferenceServiceName}" not found in namespace "${namespace}": ${result.stderr}`,
      );
    }

    const env: { name: string; value?: string }[] =
      JSON.parse(result.stdout).spec?.template?.containers?.find(
        (container: { name: string }) => container.name === 'main',
      )?.env ?? [];
    const additionalArgs = env.find((entry) => entry.name === VLLM_ADDITIONAL_ARGS)?.value;
    const args =
      typeof additionalArgs === 'string' ? additionalArgs.split(' ').filter(Boolean) : [];

    if (!args.includes(expectedArg)) {
      throw new Error(
        `Expected runtime arg "${expectedArg}" on LLMInferenceService "${llmInferenceServiceName}", got: ${JSON.stringify(
          args,
        )}`,
      );
    }

    cy.log(
      `✅ Verified runtime arg "${expectedArg}" on LLMInferenceService "${llmInferenceServiceName}"`,
    );
  });
};

export type LLMInferenceServiceGatewayRef = {
  name: string;
  namespace: string;
};

const gatewayRefKey = (ref: LLMInferenceServiceGatewayRef): string =>
  `${ref.namespace}/${ref.name}`;

/** Single-quote for safe inclusion in cy.exec shell strings. */
const shQuote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;

/**
 * Creates a project-scoped Gateway selectable in the llm-d wizard (non-MaaS).
 * Copies gatewayClassName from openshift-ai-inference so it matches the cluster.
 */
export const createProjectGatewayForLlmdTest = (
  projectNamespace: string,
  gatewayName: string,
  fixturePath = 'resources/yaml/llmd-project-gateway.yaml',
): Cypress.Chainable<Cypress.Exec> => {
  const getClassCmd = `oc get gateway openshift-ai-inference -n openshift-ingress -o jsonpath='{.spec.gatewayClassName}'`;
  return cy.exec(getClassCmd, { failOnNonZeroExit: false }).then((classResult) => {
    const gatewayClassName = classResult.stdout.trim();
    if (classResult.exitCode !== 0 || !gatewayClassName) {
      throw new Error(
        `Unable to resolve gatewayClassName from openshift-ai-inference: ${classResult.stderr}`,
      );
    }

    return cy.fixture(fixturePath).then((yamlContent: string) => {
      const resourceYaml = yamlContent
        .replace(/name:\s*cypress-llmd-multi-gw/, `name: ${gatewayName}`)
        .replace('PLACEHOLDER_GATEWAY_CLASS', gatewayClassName);
      const tempFilePath = `/tmp/temp_llmd_gw_${Date.now()}.yaml`;
      cy.writeFile(tempFilePath, resourceYaml);
      const applyCmd = `oc apply -f ${shQuote(tempFilePath)} -n ${shQuote(projectNamespace)}`;
      cy.log(`Creating project Gateway: ${applyCmd}`);
      return cy.exec(applyCmd, { failOnNonZeroExit: false }).then((result) => {
        cy.exec(`rm -f ${shQuote(tempFilePath)}`, { failOnNonZeroExit: false });
        if (result.exitCode !== 0) {
          throw new Error(
            `Failed to create Gateway "${gatewayName}" in "${projectNamespace}": ${result.stderr}`,
          );
        }
        cy.log(`✅ Created Gateway "${gatewayName}" in "${projectNamespace}"`);
      });
    });
  });
};

/**
 * Sets the main container image on an LLMInferenceService (CPU workaround for non-GPU clusters).
 * Prefer this over the YAML viewer when subsequent form fields (e.g. gateway) must be applied —
 * editing YAML locks submit to the editor snapshot and drops later form field applies.
 */
export const patchLLMInferenceServiceContainerImage = (
  namespace: string,
  llmInferenceServiceName: string,
  image: string,
): Cypress.Chainable<Cypress.Exec> => {
  const imageArg = JSON.stringify(image);
  const jqFilter =
    '.spec.template.containers = ((.spec.template.containers // [{name:"main"}]) | map(if .name == "main" then . + {image: $img} else . end))';
  const ocCommand = [
    `oc get LLMInferenceService ${shQuote(llmInferenceServiceName)} -n ${shQuote(
      namespace,
    )} -o json`,
    `jq --arg img ${imageArg} '${jqFilter}'`,
    `oc apply -f -`,
  ].join(' | ');
  cy.log(`Patching LLMInferenceService container image: ${ocCommand}`);
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      throw new Error(
        `Failed to patch image on LLMInferenceService "${llmInferenceServiceName}": ${result.stderr}`,
      );
    }
    cy.log(`✅ Patched image on LLMInferenceService "${llmInferenceServiceName}" to ${image}`);
  });
};

/**
 * Verifies `spec.router.gateway` on an LLMInferenceService.
 * Pass an empty array to assert the optional empty shape (`gateway: {}` / no refs).
 */
export const verifyLLMInferenceServiceGatewayRefs = (
  namespace: string,
  llmInferenceServiceName: string,
  expectedRefs: LLMInferenceServiceGatewayRef[],
): Cypress.Chainable<Cypress.Exec> => {
  const ocCommand = `oc get LLMInferenceService ${shQuote(llmInferenceServiceName)} -n ${shQuote(
    namespace,
  )} -o json`;
  cy.log(`Executing command: ${ocCommand}`);

  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      throw new Error(
        `LLMInferenceService "${llmInferenceServiceName}" not found in namespace "${namespace}": ${result.stderr}`,
      );
    }

    const parsed = JSON.parse(result.stdout);
    const hasGatewayProperty =
      parsed.spec?.router != null &&
      Object.prototype.hasOwnProperty.call(parsed.spec.router, 'gateway');
    const gateway: { refs?: LLMInferenceServiceGatewayRef[] } = parsed.spec?.router?.gateway ?? {};
    const actualRefs = Array.isArray(gateway.refs) ? gateway.refs : [];

    if (expectedRefs.length === 0) {
      // Require an explicit gateway: {} — omitting gateway entirely is the wrong shape.
      if (!hasGatewayProperty || actualRefs.length > 0 || Object.keys(gateway).length > 0) {
        throw new Error(
          `Expected empty gateway ({}) on LLMInferenceService "${llmInferenceServiceName}", got: ${JSON.stringify(
            hasGatewayProperty ? gateway : parsed.spec?.router,
          )}`,
        );
      }
      cy.log(`✅ Verified empty gateway on LLMInferenceService "${llmInferenceServiceName}"`);
      return;
    }

    const actualKeys = actualRefs.map(gatewayRefKey).toSorted();
    const expectedKeys = expectedRefs.map(gatewayRefKey).toSorted();
    if (
      actualKeys.length !== expectedKeys.length ||
      actualKeys.some((key, index) => key !== expectedKeys[index])
    ) {
      throw new Error(
        `Expected gateway refs ${JSON.stringify(
          expectedRefs,
        )} on LLMInferenceService "${llmInferenceServiceName}", got: ${JSON.stringify(actualRefs)}`,
      );
    }

    cy.log(
      `✅ Verified gateway refs on LLMInferenceService "${llmInferenceServiceName}": ${expectedKeys.join(
        ', ',
      )}`,
    );
  });
};

export const verifyS3CopyCompleted = (
  podName: string,
  namespace: string,
): Cypress.Chainable<Cypress.Exec> =>
  cy.exec(`oc logs ${podName} -n ${namespace}`, { failOnNonZeroExit: false }).then((result) => {
    if (!result.stdout.includes('S3 copy completed successfully')) {
      throw new Error('S3 copy did not complete successfully');
    }
  });

/**
 * Retrieve the token for a given service account and model
 *
 * @param namespace The namespace where the InferenceService is deployed.
 * @param serviceAccountName The name of the service account to get the token for.
 * @param modelName The name of the model to get the token for.
 * @returns Cypress.Chainable<string> that resolves after validation.
 */
export const getModelExternalToken = (
  namespace: string,
  serviceAccountName: string,
  modelName: string,
): Cypress.Chainable<string> =>
  cy
    .exec(
      `oc get secret ${serviceAccountName}-${modelName}-sa -n ${namespace} -o jsonpath='{.data.token}' | base64 -d`,
    )
    .then((result) => result.stdout);

/**
 * Verify the model is accessible with a token
 *
 * @param modelName The name of the model to test.
 * @param namespace The namespace where the model is deployed.
 * @param token The (optional) token to use for the request.
 * @returns Cypress.Chainable<{ url: string; response: Cypress.Response<unknown> }> that resolves after validation.
 */
export const verifyModelExternalToken = (
  modelName: string,
  namespace: string,
  token?: string,
): Cypress.Chainable<{ url: string; response: Cypress.Response<unknown> }> => {
  return cy.exec(`oc get inferenceService ${modelName} -n ${namespace} -o json`).then((result) => {
    const inferenceService = JSON.parse(result.stdout);
    const { url } = inferenceService.status;

    if (!url) {
      throw new Error('External URL not found in InferenceService');
    }

    const makeRequest = (
      attemptNumber = 1,
      maxAttempts = 7, // Initial attempt + 6 retries = 30 seconds total
      waitTime = 5000, // 5 seconds
    ): Cypress.Chainable<{ url: string; response: Cypress.Response<unknown> }> => {
      cy.log(`Request attempt ${attemptNumber} of ${maxAttempts}`);
      cy.log(`Request URL: ${url}/v2/models/${modelName}`);
      cy.log(`Request method: GET`);
      cy.log(
        `Request headers: ${JSON.stringify({
          'Content-Type': 'application/json',
          ...(token && { Authorization: `Bearer ${token}` }),
        })}`,
      );
      return cy
        .request({
          method: 'GET',
          url: `${url}/v2/models/${modelName}`,
          headers: {
            ...(token && { Authorization: `Bearer ${token}` }),
          },
          failOnStatusCode: false,
        })
        .then((response) => {
          cy.log(`Response status: ${response.status}`);
          cy.log(`Response body: ${JSON.stringify(response.body)}`);

          // If the request is successful (200 status), return the result
          if (response.status === 200) {
            return cy.wrap({ url, response });
          }

          // Retry on 503 (Service Unavailable), 502 (Bad Gateway), or 400 (Bad Request) - external route/model not ready yet
          if (
            (response.status === 503 ||
              response.status === 502 ||
              response.status === 400 ||
              response.status === 401) &&
            attemptNumber < maxAttempts
          ) {
            cy.log(
              `Service not ready (${response.status}), retrying in ${waitTime / 1000} seconds...`,
            );
            return cy
              .wait(waitTime)
              .then(() => makeRequest(attemptNumber + 1, maxAttempts, waitTime));
          }

          // If we've reached the maximum number of attempts, return the last response
          if (attemptNumber >= maxAttempts) {
            cy.log(`Maximum retry attempts (${maxAttempts}) reached, returning last response`);
            return cy.wrap({ url, response });
          }

          // For other status codes, return immediately
          return cy.wrap({ url, response });
        });
    };
    // Start the request chain with the first attempt
    return makeRequest();
  });
};

/**
 * Wait for a KServe InferenceService to exist on the cluster, then patch
 * `spec.predictor.model.storage.path` onto it.
 *
 * Only intended for s390x clusters where the running dashboard image pre-dates
 * the storage.path fix in deployUtils.ts.  Must always be called inside an
 * `if (isS390x)` guard so the x86 flow is never touched.
 *
 * Internally polls with `oc get` (same pattern as checkInferenceServiceState)
 * rather than relying on `oc wait --for=create` which is not available in all
 * oc/kubectl versions.
 *
 * @param inferenceServiceName  k8s resource name of the InferenceService.
 * @param namespace             Namespace it lives in.
 * @param storagePath           S3 prefix path (e.g. 'triton/model_repository').
 * @param maxWaitSeconds        How long to poll for IS creation (default 60 s).
 */
export const patchInferenceServiceStoragePath = (
  inferenceServiceName: string,
  namespace: string,
  storagePath: string,
  maxWaitSeconds = 60,
): Cypress.Chainable<Cypress.Exec> => {
  const pollInterval = 5000;
  const maxAttempts = Math.ceil((maxWaitSeconds * 1000) / pollInterval);
  let attempts = 0;

  const waitForIS = (): Cypress.Chainable<null> =>
    cy
      .exec(`oc get inferenceservice ${inferenceServiceName} -n ${namespace}`, {
        failOnNonZeroExit: false,
        timeout: 10000,
      })
      .then((result): Cypress.Chainable<null> => {
        attempts++;
        if (result.exitCode === 0) {
          return cy.wrap<null>(null);
        }
        if (attempts >= maxAttempts) {
          throw new Error(
            `InferenceService ${inferenceServiceName} did not appear within ${maxWaitSeconds}s`,
          );
        }
        return cy.wait(pollInterval).then(() => waitForIS());
      });

  return waitForIS().then(() =>
    cy
      .exec(
        `oc patch inferenceservice ${inferenceServiceName} -n ${namespace} --type=json ` +
          `-p='[{"op":"add","path":"/spec/predictor/model/storage/path","value":"${storagePath}"}]'`,
        { failOnNonZeroExit: false, timeout: 30000 },
      )
      .then((result) => {
        if (result.exitCode !== 0) {
          throw new Error(`Failed to patch InferenceService storage path: ${result.stderr}`);
        }
        return result;
      }),
  );
};
