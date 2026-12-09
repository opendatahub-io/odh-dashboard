import { pollUntilSuccess, waitForNamespace } from './baseCommands';
import type { CommandLineResult, DashboardConfig } from '../../types';
import { handleOCCommandResult } from '../errorHandling';
import { maskSensitiveInfo } from '../maskSensitiveInfo';

/**
 * Create an OpenShift Project
 *
 * @param projectName Project Name
 * @param displayName Project Display Name
 * @param onProjectCreated Called after oc new-project succeeds, before readiness checks
 * @returns Result Object of the operation
 */
export const createOpenShiftProject = (
  projectName: string,
  displayName?: string,
  onProjectCreated?: () => void,
): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = displayName
    ? `oc new-project ${projectName} --display-name='${displayName}'`
    : `oc new-project ${projectName}`;

  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR provisioning ${projectName} Project
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    onProjectCreated?.();
    // Wait until the namespace is patchable, then require the dashboard label
    // and Active phase so the A.I. projects filter can see it.
    return waitForNamespace(projectName, 30, 1000).then(() => {
      const labelCommand = `oc label namespace ${projectName} opendatahub.io/dashboard=true --overwrite`;
      return cy.exec(labelCommand, { failOnNonZeroExit: false }).then((labelResult) => {
        if (labelResult.exitCode !== 0) {
          throw new Error(
            `Failed to add dashboard label to ${projectName}: ${
              labelResult.stderr || labelResult.stdout
            }`,
          );
        }
        return pollUntilSuccess(
          `oc get project ${projectName} -o json | jq -e '.metadata.labels["opendatahub.io/dashboard"] == "true" and .status.phase == "Active"'`,
          `project ${projectName} dashboard-ready`,
          { maxAttempts: 15, pollIntervalMs: 1000 },
        ).then(() => cy.wrap(result));
      });
    });
  });
};

/**
 * Delete an OpenShift Project given its name
 *
 * @param projectName OpenShift Project name
 * @param options Configuration options for the delete operation
 * @param options.timeout Timeout in milliseconds for the command (only used when wait is true)
 * @param options.wait Whether to wait for the deletion to complete (default: true)
 * @param options.ignoreNotFound Whether to ignore if the project doesn't exist (default: false)
 * @returns Result Object of the operation
 */
export const deleteOpenShiftProject = (
  projectName: string,
  options: { timeout?: number; wait?: boolean; ignoreNotFound?: boolean } = {},
): Cypress.Chainable<CommandLineResult> => {
  const { timeout = 180000, wait = true, ignoreNotFound = false } = options;
  const waitFlag = wait ? '--wait' : '--wait=false';
  const ignoreNotFoundFlag = ignoreNotFound ? '--ignore-not-found' : '';
  const ocCommand = `oc delete project ${projectName} ${waitFlag} ${ignoreNotFoundFlag}`.trim();

  // Only apply timeout if we're waiting for the deletion
  const execOptions = {
    failOnNonZeroExit: false,
    ...(wait && { timeout }),
  };

  return cy.exec(ocCommand, execOptions).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR deleting ${projectName} Project
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

/** Deletes a project without waiting; logs failures but does not throw (for after hooks). */
export const deleteOpenShiftProjectBestEffort = (
  projectName: string,
): Cypress.Chainable<CommandLineResult> =>
  cy
    .exec(`oc delete project ${projectName} --wait=false --ignore-not-found`, {
      failOnNonZeroExit: false,
    })
    .then((result) => {
      if (result.exitCode !== 0) {
        cy.log(
          `WARNING: best-effort delete of ${projectName} returned exit ${result.exitCode}: ${result.stderr}`,
        );
      }
      return cy.wrap(result);
    });

/** Deletes any existing project, waits until it is gone, then creates a fresh one. */
export const recreateOpenShiftProject = (
  projectName: string,
): Cypress.Chainable<CommandLineResult> => {
  const waitUntilGone = (attempt = 1): Cypress.Chainable<void> =>
    verifyOpenShiftProjectExists(projectName).then((exists): Cypress.Chainable<void> => {
      if (!exists) {
        return cy.wrap(undefined as void);
      }
      if (attempt >= 60) {
        throw new Error(`Project ${projectName} still exists after cleanup`);
      }
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      return cy.wait(2000).then(() => waitUntilGone(attempt + 1));
    });

  return cy
    .exec(`oc delete project ${projectName} --wait=false --ignore-not-found`, {
      failOnNonZeroExit: false,
    })
    .then(() => waitUntilGone())
    .then(() => createOpenShiftProject(projectName));
};

/**
 * Assign a role to a user for an specific Project
 *
 * @param projectName OpenShift Project name
 * @param userName User
 * @param role OpenShift Role (edit, admin, view)
 * @returns Result Object of the operation
 */
export const addUserToProject = (
  projectName: string,
  userName: string,
  role = 'edit',
): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc adm policy add-role-to-user ${role} ${userName} -n ${projectName}`;
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR Assigning role ${role} to user *** in ${projectName} Project
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

export const addClusterRoleToUser = (
  clusterRole: string,
  userName: string,
  projectName: string,
): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc adm policy add-cluster-role-to-user ${clusterRole} ${userName} -n ${projectName}`;
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR adding cluster role ${clusterRole} to user *** in ${projectName}
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
      throw new Error(`Command failed with code ${result.exitCode}`);
    }
    return result;
  });
};

export const removeClusterRoleFromUser = (
  clusterRole: string,
  userName: string,
  projectName: string,
): Cypress.Chainable<CommandLineResult> => {
  const ocCommand = `oc adm policy remove-cluster-role-from-user ${clusterRole} ${userName} -n ${projectName}`;
  return cy.exec(ocCommand, { failOnNonZeroExit: false }).then((result) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR removing cluster role ${clusterRole} from user *** in ${projectName}
                stdout: ${result.stdout}
                stderr: ${result.stderr}`);
    }
    return result;
  });
};

export const deleteInferenceService = (
  projectName: string,
  options: {
    ignoreNotFound?: boolean;
  } = {},
): Cypress.Chainable<CommandLineResult> => {
  const { ignoreNotFound = true } = options;

  const ignoreFlag = ignoreNotFound ? '--ignore-not-found' : '';

  return cy
    .exec(`oc delete isvc --all -n ${projectName} --wait=false ${ignoreFlag}`, {
      failOnNonZeroExit: false,
    })
    .then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(result.stderr);
      }

      return {
        exitCode: result.exitCode,
        stdout: result.stdout,
        stderr: result.stderr,
      };
    });
};

export const waitForInferenceServiceDeletion = (
  projectName: string,
  timeout = 180000,
): Cypress.Chainable<CommandLineResult> => {
  return cy
    .exec(
      `oc wait --for=delete isvc --all -n ${projectName} --timeout=${Math.floor(timeout / 1000)}s`,
      {
        failOnNonZeroExit: false,
        timeout,
      },
    )
    .then((result) => ({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    }));
};
/**
 * Wait until a user can actually see a project after being granted access.
 *
 * @param project OpenShift Project name
 * @param user User whose access to verify
 * @param attempts Maximum polling attempts (default: 15)
 * @param interval Interval between attempts in ms (default: 2000)
 */
export const waitForUserProjectAccess = (
  project: string,
  user: string,
  attempts = 15,
  interval = 2000,
): Cypress.Chainable<Cypress.Exec> =>
  pollUntilSuccess(
    `oc get projects --as=${user} -o name | grep -qxF 'project.project.openshift.io/${project}'`,
    `${user} access to ${project}`,
    {
      maxAttempts: attempts,
      pollIntervalMs: interval,
    },
  );

export const patchInferenceServiceFinalizers = (
  projectName: string,
): Cypress.Chainable<CommandLineResult> => {
  return cy
    .exec(
      `for isvc in $(oc get isvc -n ${projectName} -o name); do
         oc patch $isvc -n ${projectName} --type=merge \
         -p '{"metadata":{"finalizers":[]}}' || true;
       done`,
      {
        failOnNonZeroExit: false,
        timeout: 60000,
      },
    )
    .then((result) => ({
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
    }));
};

/**
 * Get OpenShift Project
 *
 * @param projectName OpenShift Project name to get (in the format like 'cypress-test-project')
 * @returns A Cypress chainable with the project information or null if not found
 */
export const getOpenShiftProject = (projectName: string): Cypress.Chainable<string | null> => {
  if (!projectName || typeof projectName !== 'string') {
    cy.log(`ERROR: Invalid project name provided: ${projectName}`);
    throw new Error(`Invalid project name: ${projectName}`);
  }
  const checkCommand = `oc get project "${projectName}" -o name`;
  cy.log(`Executing command: ${checkCommand}`);
  return cy.exec(checkCommand, { failOnNonZeroExit: false }).then((result: Cypress.Exec) => {
    // Mask usernames in error messages before logging
    const maskedResult = {
      ...result,
      stderr: maskSensitiveInfo(result.stderr || ''),
    };
    cy.log(`Command result: ${JSON.stringify(maskedResult)}`);
    // Use the utility function to handle command result
    handleOCCommandResult(result);
    // Use cy.wrap to ensure we're returning a Cypress chainable
    return cy.wrap(result.exitCode === 0 ? result.stdout.trim() : null);
  });
};

/**
 * Verify if an OpenShift Project exists
 *
 * @param projectName OpenShift Project name to verify (in the format like 'cypress-test-project')
 * @returns A Cypress chainable boolean indicating whether the project exists (true) or not (false)
 */
export const verifyOpenShiftProjectExists = (projectName: string): Cypress.Chainable<boolean> =>
  getOpenShiftProject(projectName).then((projectInfo) => {
    const projectExists = projectInfo === `project.project.openshift.io/${projectName}`;
    if (projectExists) {
      cy.log(`Project '${projectName}' exists.`);
    } else {
      cy.log(`Project '${projectName}' does not exist.`);
    }
    return cy.wrap(projectExists);
  });

/**
 * Retrieves the DashboardConfig from OpenShift and returns either the full config or a specific value.
 *
 * @param key Optional. The specific config key to retrieve (use dot notation for nested properties).
 * @returns A Cypress.Chainable that resolves to the requested config value or the full config object.
 */
export const getDashboardConfig = (key?: string): Cypress.Chainable<unknown> => {
  const command = `oc get OdhDashboardConfig -A -o json | jq '.items[].spec'`;

  return cy.exec(command).then((result) => {
    if (result.exitCode !== 0) {
      const maskedStderr = maskSensitiveInfo(result.stderr || '');
      throw new Error(`Failed to get DashboardConfig: ${maskedStderr}`);
    }
    const config = JSON.parse(result.stdout) as DashboardConfig;

    if (key) {
      // If a specific key is requested, return that value
      return Cypress.Promise.resolve(getNestedProperty(config, key));
    }
    // Otherwise, return the full config
    return Cypress.Promise.resolve(config);
  });
};

/**
 * Retrieves the Notebook Controller Config from OpenShift and returns either the full config or a specific value.
 *
 * @param key Optional. The specific config key to retrieve (use dot notation for nested properties).
 * @returns A Cypress.Chainable that resolves to the requested config value or the full config object.
 */
export const getNotebookControllerConfig = (key?: string): Cypress.Chainable<unknown> => {
  const command = `oc get configmaps -l app=notebook-controller -A -o jsonpath='{.items[0].data}' | jq .`;

  return cy.exec(command).then((result) => {
    if (result.exitCode !== 0) {
      const maskedStderr = maskSensitiveInfo(result.stderr || '');
      throw new Error(`Failed to get Notebook Controller Config: ${maskedStderr}`);
    }

    const config = JSON.parse(result.stdout) as Record<string, unknown>; // Adjust type as needed

    if (key) {
      return Cypress.Promise.resolve(getNestedProperty(config, key));
    }

    return Cypress.Promise.resolve(config); // Ensure this returns a promise
  });
};

/**
 * Retrieves the Notebook Controller Config from OpenShift and returns either the full config or a specific value.
 *
 * @param key Optional. The specific config key to retrieve (use dot notation for nested properties).
 * @returns A Cypress.Chainable that resolves to the requested config value or the full config object.
 */
export const getNotebookControllerCullerConfig = (key?: string): Cypress.Chainable<unknown> => {
  const applicationNamespace = Cypress.env('APPLICATIONS_NAMESPACE');
  const command = `oc get configmap -n ${applicationNamespace} notebook-controller-culler-config -o jsonpath='{.data}' | jq .`;

  // Log the command being executed
  cy.log('Executing command:', command);

  return cy.exec(command).then((result) => {
    // Log the std error (mask usernames if present)
    const maskedStderr = maskSensitiveInfo(result.stderr || '');
    cy.log('Command stderr:', maskedStderr);

    if (result.exitCode !== 0) {
      return Cypress.Promise.resolve(`Error: ${maskedStderr.trim()}`);
    }

    const trimmedOutput = result.stdout.trim();
    if (!trimmedOutput) {
      return Cypress.Promise.resolve('Error: Empty configuration');
    }

    try {
      const config = JSON.parse(trimmedOutput) as Record<string, unknown>;
      return key
        ? Cypress.Promise.resolve(getNestedProperty(config, key))
        : Cypress.Promise.resolve(config);
    } catch (error) {
      return Cypress.Promise.resolve(`Error: Invalid JSON - ${trimmedOutput}`);
    }
  });
};

/**
 * Retrieves the groupsConfig from OdhDashboardConfig across all namespaces.
 *
 * @returns A Cypress.Chainable that resolves to the groupsConfig object or null if not found.
 */
export const getOdhDashboardConfigGroupsConfig = (): Cypress.Chainable<CommandLineResult> => {
  const command = `oc get OdhDashboardConfig -A -o json | jq -r '.items[].spec.groupsConfig'`;
  cy.log(`Getting OdhDashboardConfig groupsConfig: ${command}`);

  return cy.exec(command, { failOnNonZeroExit: false }).then((result: CommandLineResult) => {
    if (result.exitCode !== 0) {
      cy.log(`ERROR getting OdhDashboardConfig groupsConfig
              stdout: ${result.stdout}
              stderr: ${result.stderr}`);
    }
    return cy.wrap(result);
  });
};

// Helper function to safely get nested properties
function getNestedProperty(obj: Record<string, unknown>, path: string): unknown {
  return path.split('.').reduce((current: unknown, key: string) => {
    if (current && typeof current === 'object') {
      return (current as Record<string, unknown>)[key];
    }
    return undefined;
  }, obj);
}
