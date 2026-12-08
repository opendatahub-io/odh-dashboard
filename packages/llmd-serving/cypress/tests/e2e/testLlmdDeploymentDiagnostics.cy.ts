import { modelServingGlobal as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { projectDetails, projectListPage } from '@odh-dashboard/cypress/cypress/pages/projects';
import { applyOpenShiftYaml } from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import {
  createDiagnosticEvent,
  createDiagnosticsProject,
  deleteDiagnosticDeployment,
  readDiagnosticLogs,
  waitForDiagnosticPod,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingDiagnostics';

const model = 'diagnostics-llmd';
const eventMessage = 'diagnostics-epp-scheduler-event';

// Take a message near the end of the snapshot, where the virtualized viewer opens.
// The simulator uses quoted klog messages and EPP emits JSON with a body field.
const distinguishingMessage = (text: string, otherText: string): string => {
  const message = text
    .split('\n')
    .reverse()
    .map((line) => line.match(/"body":"([^"\\]+)"/)?.[1] ?? line.match(/^I\d+.*?\] "([^"]+)"/)?.[1])
    .find((value) => value && !otherText.includes(value));
  if (!message) {
    throw new Error('Expected identifiable startup output from each llm-d container');
  }
  return message;
};

describe('llm-d deployment diagnostics', () => {
  const project = `cy-serving-epp-${globalThis.crypto.randomUUID().slice(0, 12)}`;
  const selector = `app.kubernetes.io/name=${model},app.kubernetes.io/component=llminferenceservice`;

  before(() => {
    createDiagnosticsProject(project);
    cy.fixture('e2e/servingDiagnostics/llmdDiagnostics.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteDiagnosticDeployment(project, 'llmisvc', model);
  });

  it(
    'shows scheduler Events and workload and EPP Pod logs for an llm-d deployment',
    { tags: ['@Dashboard', '@ModelServing', '@ModelServingCI', '@LLMDServingCI'] },
    () => {
      cy.step('Wait for the real workload and EPP Pods, not the gateway-dependent service');
      waitForDiagnosticPod(project, `${selector}-workload`).then((workload) => {
        waitForDiagnosticPod(project, `${selector}-router-scheduler`).then((scheduler) => {
          cy.step('Verify an Event from the scheduler branch');
          cy.visitWithLogin('/');
          projectListPage.navigate();
          projectListPage.filterProjectByName(project);
          projectListPage.findProjectLink(project).click();
          projectDetails.findSectionTab('model-server').click();
          serving.openDeploymentStatusModal(model).should('be.visible');
          serving.findDeploymentEventsTab().click();
          createDiagnosticEvent(project, scheduler, eventMessage).then((uid) => {
            serving
              .findDeploymentEventRow(uid)
              .should('be.visible')
              .and('contain.text', eventMessage)
              .and('contain.text', scheduler.name);
          });

          cy.step('Switch between workload and EPP and check which Pod supplies the logs');
          readDiagnosticLogs(project, workload).then((workloadLogs) => {
            readDiagnosticLogs(project, scheduler).then((schedulerLogs) => {
              const workloadLine = distinguishingMessage(workloadLogs, schedulerLogs);
              const schedulerLine = distinguishingMessage(schedulerLogs, workloadLogs);
              serving.findDeploymentLogsTab().click();
              serving.findDeploymentLogPod().click();
              serving.findDeploymentLogOption(workload.uid).click();
              serving.findDeploymentLogLine(workloadLine).should('exist');
              serving.findDeploymentLogPod().click();
              serving.findDeploymentLogOption(scheduler.uid).should('contain.text', 'EPP').click();
              serving.findDeploymentLogLine(schedulerLine).should('exist');
              serving.findDeploymentLogLine(workloadLine).should('not.exist');
            });
          });
        });
      });
    },
  );
});
