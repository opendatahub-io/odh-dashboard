import { parse } from 'yaml';
import { deploymentStatusModal as serving } from '../../../../pages/modelServing/deploymentStatusModal';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '../../../../utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '../../../../utils/oc_commands/project';
import {
  createTestEvent,
  deleteTestDeploymentAndProject,
  readServingPodLogs,
  waitForServingPod,
} from '../../../../utils/oc_commands/servingTestResources';

const model = 'e2e-llmd';
const eventMessage = 'e2e-epp-scheduler-event';
const project = `cy-serving-epp-${globalThis.crypto.randomUUID().slice(0, 12)}`;
const selector = `app.kubernetes.io/name=${model},app.kubernetes.io/component=llminferenceservice`;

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
  let expectedSchedulerLabel: string;
  let resourceKind: 'llmisvc' | 'inferenceservice' = 'llmisvc';

  before(() => {
    cy.fixture('e2e/deploymentStatusModal/llmdAssertions.yaml', 'utf8').then((text: string) => {
      const data: unknown = parse(text);
      if (
        typeof data !== 'object' ||
        !data ||
        !('resourceKind' in data) ||
        data.resourceKind !== 'llmisvc' ||
        !('schedulerLabel' in data) ||
        typeof data.schedulerLabel !== 'string' ||
        !data.schedulerLabel
      ) {
        throw new Error('Invalid llm-d status modal fixture');
      }
      resourceKind = data.resourceKind;
      expectedSchedulerLabel = data.schedulerLabel;
    });
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/deploymentStatusModal/llmdScheduler.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteTestDeploymentAndProject(project, resourceKind, model);
  });

  it(
    'shows scheduler Events and workload and EPP Pod logs for an llm-d deployment',
    {
      tags: [
        '@Smoke',
        '@SmokeSet3',
        '@Dashboard',
        '@ModelServing',
        '@ModelServingCI',
        '@LLMDServingCI',
      ],
    },
    () => {
      cy.step('Wait for the real workload and EPP Pods, not the gateway-dependent service');
      waitForServingPod(project, `${selector}-workload`)
        .then((workload) =>
          waitForServingPod(project, `${selector}-router-scheduler`).then((scheduler) => ({
            workload,
            scheduler,
          })),
        )
        .then(({ workload, scheduler }) => {
          cy.step('Verify an Event from the scheduler branch');
          serving.visitProjectModelServing(project);
          serving.openDeploymentStatusModal(model).should('be.visible');
          serving.findDeploymentEventsTab().click();
          return createTestEvent(project, scheduler, eventMessage).then((uid) => {
            serving
              .findDeploymentEventRow(uid)
              .should('be.visible')
              .and('contain.text', eventMessage)
              .and('contain.text', scheduler.name);
            return cy.wrap({ workload, scheduler }, { log: false });
          });
        })
        .then(({ workload, scheduler }) => {
          cy.step('Read each Pod’s logs from Kubernetes for comparison');
          return readServingPodLogs(project, workload).then((workloadLogs) =>
            readServingPodLogs(project, scheduler).then((schedulerLogs) => ({
              workload,
              scheduler,
              workloadLine: distinguishingMessage(workloadLogs, schedulerLogs),
              schedulerLine: distinguishingMessage(schedulerLogs, workloadLogs),
            })),
          );
        })
        .then(({ workload, scheduler, workloadLine, schedulerLine }) => {
          cy.step('Switch between workload and EPP and check which Pod supplies the logs');
          serving.findDeploymentLogsTab().click();
          serving.findDeploymentLogPod().click();
          serving.findDeploymentLogOption(workload.uid).click();
          serving.scrollToDeploymentLogLine(workloadLine).should('be.visible');
          serving.findDeploymentLogPod().click();
          serving
            .findDeploymentLogOption(scheduler.uid)
            .should('contain.text', expectedSchedulerLabel)
            .click();
          serving.scrollToDeploymentLogLine(schedulerLine).should('be.visible');

          cy.step('Verify the complete EPP snapshot does not contain the workload marker');
          let filename: string | undefined;
          cy.window().then((win) => {
            const { click } = win.HTMLAnchorElement.prototype;
            cy.stub(win.HTMLAnchorElement.prototype, 'click').callsFake(function captureName(
              this: HTMLAnchorElement,
            ) {
              if (this.download) {
                filename = this.download;
              }
              click.call(this);
            });
          });
          serving.findDeploymentLogDownload().click();
          cy.then(() => {
            if (
              !filename ||
              !filename.startsWith(`${scheduler.name}-${scheduler.container}-current-`) ||
              !filename.endsWith('.log')
            ) {
              throw new Error('Expected a Current snapshot filename for the selected EPP pod');
            }
            cy.readFile(`${Cypress.config('downloadsFolder')}/${filename}`)
              .should('contain', schedulerLine)
              .and('not.contain', workloadLine);
          });
        });
    },
  );
});
