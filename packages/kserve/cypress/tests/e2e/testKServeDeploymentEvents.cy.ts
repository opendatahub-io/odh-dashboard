import { deploymentStatusModal as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentStatusModal';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '@odh-dashboard/cypress/cypress/utils/oc_commands/project';
import {
  createTestEvent,
  deleteTestDeploymentAndProject,
  findQuotaWarning,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingTestResources';

const model = 'e2e-predictor';

describe('Standard KServe deployment Events', () => {
  const project = `cy-serving-events-${globalThis.crypto.randomUUID().slice(0, 12)}`;

  before(() => {
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/deploymentStatusModal/kservePredictor.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteTestDeploymentAndProject(project, 'inferenceservice', model);
  });

  it(
    'shows owned controller failure Events before predictor Pods exist and refreshes live Events',
    {
      tags: ['@Smoke', '@SmokeSet3', '@Dashboard', '@ModelServing', '@ModelServingCI', '@KServeCI'],
    },
    () => {
      // Retries reuse the project and its retained Events.
      const attempt = globalThis.crypto.randomUUID().slice(0, 8);
      const liveMarker = `e2e-live-${attempt}`;
      const unrelatedSource = { kind: 'ResourceQuota', apiVersion: 'v1', name: 'e2e-quota' };
      const expectQuotaWarning = (sourceName: string, reason: string) =>
        serving.findDeploymentEventRows().should(($rows) => {
          expect(
            $rows
              .toArray()
              .some(({ textContent }) =>
                [sourceName, 'Warning', reason, 'exceeded quota'].every((text) =>
                  textContent.includes(text),
                ),
              ),
            'an owned ReplicaSet quota warning',
          ).to.eq(true);
        });

      cy.step('Open the deployment status modal and check the real quota warning');
      findQuotaWarning(project, model)
        .then(({ source, reason }) => {
          serving.visitProjectModelServing(project);
          serving.openDeploymentStatusModal(model).should('be.visible');
          serving.findDeploymentEventsTab().click();
          expectQuotaWarning(`${source.kind}/${source.name}`, reason);

          // Publish the unrelated Event first; arrival of the related Event confirms live delivery.
          return createTestEvent(project, unrelatedSource, `${liveMarker}-unrelated`).then(
            (unrelatedUid) =>
              createTestEvent(project, source, `${liveMarker}-related`).then((relatedUid) => ({
                source,
                reason,
                unrelatedUid,
                relatedUid,
              })),
          );
        })
        .then(({ source, reason, unrelatedUid, relatedUid }) => {
          cy.step('Show the related Event and exclude the unrelated Event');
          serving.findDeploymentEventRow(relatedUid).should('be.visible');
          serving.findDeploymentEventRow(unrelatedUid).should('not.exist');

          cy.step('Intersect search with severity, then restore the full event list');
          serving.findDeploymentEventSearch().type(liveMarker);
          serving.findDeploymentEventRow(relatedUid).should('be.visible');
          serving.findDeploymentEventRows().should('have.length', 1);
          serving.findDeploymentEventSeverity().click();
          serving.findDeploymentEventSeverityOption('Warning').click();
          serving.findDeploymentEventRows().should('not.exist');
          serving.findDeploymentEventSearch().clear();
          expectQuotaWarning(`${source.kind}/${source.name}`, reason);
          serving.findDeploymentEventSeverity().click();
          serving.findDeploymentEventSeverityOption('All').click();

          cy.step('Pause updates and publish another Event');
          serving.findDeploymentEventAutoRefreshLabel().click();
          serving.findDeploymentEventAutoRefresh().should('not.be.checked');
          serving.findDeploymentEventRow(relatedUid).should('be.visible');
          return createTestEvent(project, source, `e2e-paused-${attempt}`);
        })
        .then((pausedUid) => {
          cy.step('Keep the new Event hidden until updates resume');
          // Observe across watch propagation rather than checking absence once.
          serving.expectDeploymentEventAbsentFor(pausedUid, 3000);
          serving.findDeploymentEventAutoRefreshLabel().click();
          serving.findDeploymentEventAutoRefresh().should('be.checked');
          serving.findDeploymentEventRow(pausedUid).should('be.visible');
        });
    },
  );
});
