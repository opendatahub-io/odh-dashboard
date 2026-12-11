import { pollUntilSuccess, waitForNamespace } from './baseCommands';
import { deleteOpenShiftProject } from './project';

/** Create an AutoX test project, recording ownership before readiness checks can fail. */
export const createAutoXProject = (
  projectName: string,
  replaceExistingProject: boolean,
  onProjectCreated: () => void,
): Cypress.Chainable<boolean> => {
  const quotedName = `'${projectName.replace(/'/g, `'"'"'`)}'`;
  const create = (): Cypress.Chainable<boolean> =>
    cy.exec(`oc new-project ${quotedName}`, { failOnNonZeroExit: false }).then((result) => {
      if (result.exitCode !== 0) {
        throw new Error(`Failed to create AutoX project ${projectName} (exit ${result.exitCode}).`);
      }
      onProjectCreated();
      return waitForNamespace(projectName, 30, 1000).then(() =>
        cy
          .exec(`oc label namespace ${quotedName} opendatahub.io/dashboard=true --overwrite`)
          .then(() =>
            pollUntilSuccess(
              `oc get project ${quotedName} -o json | jq -e '.metadata.labels["opendatahub.io/dashboard"] == "true" and .status.phase == "Active"'`,
              `project ${projectName} dashboard-ready`,
              { maxAttempts: 15, pollIntervalMs: 1000 },
            ),
          )
          .then(() => cy.wrap(true)),
      );
    });

  // The caller permits replacement only for a project owned by this execution.
  if (replaceExistingProject) {
    return deleteOpenShiftProject(projectName, { wait: true, ignoreNotFound: true })
      .then(() =>
        cy.exec(`oc wait --for=delete namespace/${quotedName} --timeout=120s`, { timeout: 130000 }),
      )
      .then(create);
  }
  return create();
};
