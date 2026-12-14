import { deploymentStatusModal as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentStatusModal';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '@odh-dashboard/cypress/cypress/utils/oc_commands/project';
import {
  deleteTestDeploymentAndProject,
  readServingPodLogs,
  emitTestLogLine,
  waitForServingPod,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingTestResources';

const model = 'e2e-logs';
const markers = {
  init: 'e2e-init',
  current: 'e2e-current',
  previous: 'e2e-previous',
};

const project = `cy-serving-logs-${globalThis.crypto.randomUUID().slice(0, 12)}`;
const selector = `serving.kserve.io/inferenceservice=${model}`;
const makeFreshMarker = () => `e2e-fresh-${globalThis.crypto.randomUUID().slice(0, 8)}`;

describe('Standard KServe deployment Logs', () => {
  before(() => {
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/deploymentStatusModal/kserveLogs.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteTestDeploymentAndProject(project, 'inferenceservice', model);
  });

  it(
    'inspects container instances and refreshes and downloads the displayed snapshot',
    {
      tags: ['@Smoke', '@SmokeSet3', '@Dashboard', '@ModelServing', '@ModelServingCI', '@KServeCI'],
    },
    () => {
      // The same Pod keeps any output emitted by a previous attempt.
      const freshMarker = makeFreshMarker();
      waitForServingPod(project, selector, 1).then((pod) => {
        readServingPodLogs(project, pod, true).should('contain', markers.previous);
        cy.on('window:before:load', (win) => Object.assign(win, { POLL_INTERVAL: 2000 }));
        cy.step('Inspect Current, Previous, and init container logs');
        serving.visitProjectModelServing(project);
        serving.openDeploymentStatusModal(model).should('be.visible');
        serving.findDeploymentLogsTab().click();
        serving.findDeploymentLogPane().should('contain.text', markers.current);
        serving.findDeploymentLogInstance().click();
        serving.findDeploymentLogOption('previous').click();
        serving.findDeploymentLogPane().should('contain.text', markers.previous);
        serving.findDeploymentLogContainer().click();
        serving.findDeploymentLogOption('e2e-init').click();
        serving.findDeploymentLogInstance().should('contain.text', 'Current');
        serving.findDeploymentLogPane().should('contain.text', markers.init);
        serving.findDeploymentLogContainer().click();
        serving.findDeploymentLogOption(pod.container).click();
        serving
          .findDeploymentLogPane()
          .should('contain.text', markers.current)
          .and('not.contain.text', markers.previous);

        cy.step('Keep the old snapshot until manual Refresh applies new output');
        emitTestLogLine(project, pod, freshMarker);
        serving.findDeploymentLogRefreshCue().should('be.visible');
        serving
          .findDeploymentLogPane()
          .should('contain.text', markers.current)
          .and('not.contain.text', freshMarker);
        serving.findDeploymentLogRefresh().click();
        serving.findDeploymentLogPane().should('contain.text', freshMarker);
        waitForServingPod(project, selector, 1).its('uid').should('eq', pod.uid);
        readServingPodLogs(project, pod).should('contain', freshMarker);

        cy.step('Read the actual downloaded Current snapshot');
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
            !filename.startsWith(`${pod.name}-${pod.container}-current-`) ||
            !filename.endsWith('.log')
          ) {
            throw new Error(
              'Expected a Current snapshot filename for the selected Pod and container',
            );
          }
          cy.readFile(`${Cypress.config('downloadsFolder')}/${filename}`)
            .should('contain', markers.current)
            .and('contain', freshMarker)
            .and('not.contain', markers.previous)
            .and('not.contain', markers.init);
        });
      });
    },
  );
});
