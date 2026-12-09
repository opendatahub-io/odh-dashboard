import { deploymentDiagnostics as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentDiagnostics';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '@odh-dashboard/cypress/cypress/utils/oc_commands/project';
import {
  createDiagnosticEvent,
  deleteDiagnosticDeployment,
  findQuotaWarning,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingDiagnostics';

const model = 'diagnostics-predictor';

describe('Standard KServe deployment Events', () => {
  const project = `cy-serving-events-${globalThis.crypto.randomUUID().slice(0, 12)}`;

  before(() => {
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/servingDiagnostics/kservePredictor.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteDiagnosticDeployment(project, 'inferenceservice', model);
  });

  it(
    'shows owned controller failure Events before predictor Pods exist and refreshes live Events',
    {
      tags: ['@Smoke', '@SmokeSet3', '@Dashboard', '@ModelServing', '@ModelServingCI', '@KServeCI'],
    },
    () => {
      // Retries reuse the project and its retained Events.
      const attempt = globalThis.crypto.randomUUID().slice(0, 8);
      const liveMarker = `diagnostics-live-${attempt}`;
      cy.step('Open the deployment status modal and check the real quota warning');
      findQuotaWarning(project, model).then(({ source, reason }) => {
        serving.visitProjectModelServing(project);
        serving.openDeploymentStatusModal(model).should('be.visible');
        serving.findDeploymentEventsTab().click();
        const expectQuotaWarning = () =>
          serving.findDeploymentEventRows().should(($rows) => {
            expect(
              $rows
                .toArray()
                .some(({ textContent }) =>
                  [`${source.kind}/${source.name}`, 'Warning', reason, 'exceeded quota'].every(
                    (text) => textContent.includes(text),
                  ),
                ),
              'an owned ReplicaSet quota warning',
            ).to.eq(true);
          });
        expectQuotaWarning();

        cy.step('Check live Events and exclude an unrelated source in the same project');
        const unrelatedSource = {
          kind: 'ResourceQuota',
          apiVersion: 'v1',
          name: 'diagnostics-quota',
        };
        createDiagnosticEvent(project, unrelatedSource, `${liveMarker}-unrelated`).then(
          (unrelated) => {
            createDiagnosticEvent(project, source, `${liveMarker}-related`).then((related) => {
              serving.findDeploymentEventRow(related).should('be.visible');
              serving.findDeploymentEventRow(unrelated).should('not.exist');
              cy.step('Intersect search with severity, then restore the full event list');
              serving.findDeploymentEventSearch().type(liveMarker);
              serving.findDeploymentEventRow(related).should('be.visible');
              serving.findDeploymentEventRows().should('have.length', 1);
              serving.findDeploymentEventSeverity().click();
              serving.findDeploymentEventSeverityOption('Warning').click();
              serving.findDeploymentEventRows().should('not.exist');
              serving.findDeploymentEventSearch().clear();
              expectQuotaWarning();
              serving.findDeploymentEventSeverity().click();
              serving.findDeploymentEventSeverityOption('All').click();

              cy.step('Keep the existing rows while paused and catch up on resume');
              serving.findDeploymentEventAutoRefreshLabel().click();
              serving.findDeploymentEventAutoRefresh().should('not.be.checked');
              serving.findDeploymentEventRow(related).should('be.visible');
              createDiagnosticEvent(project, source, `diagnostics-paused-${attempt}`).then(
                (paused) => {
                  // Observe across watch propagation rather than checking absence once.
                  serving.expectDeploymentEventAbsentFor(paused, 3000);
                  serving.findDeploymentEventAutoRefreshLabel().click();
                  serving.findDeploymentEventAutoRefresh().should('be.checked');
                  serving.findDeploymentEventRow(paused).should('be.visible');
                },
              );
            });
          },
        );
      });
    },
  );
});
