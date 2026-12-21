import {
  verifyOpenShiftProjectExists,
  deleteOpenShiftProject,
  createOpenShiftProject,
} from './oc_commands/project';
import { ensureAdminOcSession } from './oc_commands/baseCommands';

export const createAndVerifyProject = (
  projectName: string,
  onProjectCleanupRequired?: () => void,
): Cypress.Chainable<boolean> => {
  onProjectCleanupRequired?.();
  return createOpenShiftProject(projectName).then((result) => {
    expect(result.exitCode).to.equal(0);
    return verifyOpenShiftProjectExists(projectName).then((exists) => {
      if (!exists) {
        throw new Error(`Expected project ${projectName} to exist, but it does not.`);
      }
      return cy.wrap(true);
    });
  });
};

// Best-effort cleanup for after() hooks — failures are logged, never thrown.
export const cleanupTestProject = (projectName: string): void => {
  cy.log(`Cleaning up project ${projectName}`);
  ensureAdminOcSession().then(() => {
    cy.exec(`oc delete project ${projectName} --wait=false --ignore-not-found`, {
      failOnNonZeroExit: false,
    }).then((result) => {
      if (result.exitCode !== 0) {
        cy.log(`⚠️ Cleanup: could not delete project ${projectName} (non-fatal): ${result.stderr}`);
      }
    });
  });
};

export const createCleanProject = (
  projectName: string,
  onProjectCleanupRequired?: () => void,
): Cypress.Chainable<boolean> =>
  verifyOpenShiftProjectExists(projectName).then((exists) => {
    if (exists) {
      cy.log(`Project ${projectName} already exists. Deleting it.`);
      return deleteOpenShiftProject(projectName, { wait: false, ignoreNotFound: true }).then(() => {
        // Verify the project is actually gone before creating a new one.
        // The non-blocking delete (wait: false) may leave the project in
        // "Terminating" state, so we poll until the namespace is fully removed.
        cy.log(`Waiting for project ${projectName} to be fully deleted...`);
        const maxAttempts = 180;
        const checkDeleted = (attempt = 1): Cypress.Chainable<boolean> => {
          return verifyOpenShiftProjectExists(projectName).then(
            (stillExists): Cypress.Chainable<boolean> => {
              if (stillExists) {
                if (attempt >= maxAttempts) {
                  throw new Error(
                    `Project ${projectName} still exists after ${maxAttempts} attempts ` +
                      `(namespace may be stuck in Terminating state).`,
                  );
                }
                cy.log(
                  `Project ${projectName} still exists, waiting... ` +
                    `(attempt ${attempt}/${maxAttempts})`,
                );
                // eslint-disable-next-line cypress/no-unnecessary-waiting
                cy.wait(1000); // Wait 1 second
                return checkDeleted(attempt + 1);
              }
              return cy.wrap(true);
            },
          );
        };
        return checkDeleted().then(() => {
          cy.log(`Creating project ${projectName}`);
          return createAndVerifyProject(projectName, onProjectCleanupRequired);
        });
      });
    }
    cy.log(`Creating project ${projectName}`);
    return createAndVerifyProject(projectName, onProjectCleanupRequired);
  });
