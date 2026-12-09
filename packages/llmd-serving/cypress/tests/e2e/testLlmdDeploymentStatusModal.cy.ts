import { deploymentStatusModal as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentStatusModal';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '@odh-dashboard/cypress/cypress/utils/oc_commands/project';
import {
  createTestEvent,
  deleteTestDeploymentAndProject,
  readServingPodLogs,
  waitForServingPod,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingTestResources';

const model = 'e2e-llmd';
const eventMessage = 'e2e-epp-scheduler-event';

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

describe('llm-d deployment status modal', () => {
  const project = `cy-serving-epp-${globalThis.crypto.randomUUID().slice(0, 12)}`;
  const selector = `app.kubernetes.io/name=${model},app.kubernetes.io/component=llminferenceservice`;

  before(() => {
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/deploymentStatusModal/llmdScheduler.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteTestDeploymentAndProject(project, 'llmisvc', model);
  });

  it(
    'shows scheduler Events and workload and EPP Pod logs for an llm-d deployment',
    { tags: ['@Dashboard', '@ModelServing', '@ModelServingCI', '@LLMDServingCI'] },
    () => {
      cy.step('Wait for the real workload and EPP Pods, not the gateway-dependent service');
      waitForServingPod(project, `${selector}-workload`).then((workload) => {
        waitForServingPod(project, `${selector}-router-scheduler`).then((scheduler) => {
          cy.step('Verify an Event from the scheduler branch');
          serving.visitProjectModelServing(project);
          serving.openDeploymentStatusModal(model).should('be.visible');
          serving.findDeploymentEventsTab().click();
          createTestEvent(project, scheduler, eventMessage).then((uid) => {
            serving
              .findDeploymentEventRow(uid)
              .should('be.visible')
              .and('contain.text', eventMessage)
              .and('contain.text', scheduler.name);
          });

          cy.step('Switch between workload and EPP and check which Pod supplies the logs');
          readServingPodLogs(project, workload).then((workloadLogs) => {
            readServingPodLogs(project, scheduler).then((schedulerLogs) => {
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
