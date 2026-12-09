import { deploymentDiagnostics as serving } from '@odh-dashboard/cypress/cypress/pages/modelServing/deploymentDiagnostics';
import {
  applyOpenShiftYaml,
  ensureAdminOcSession,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/baseCommands';
import { createOpenShiftProject } from '@odh-dashboard/cypress/cypress/utils/oc_commands/project';
import {
  deleteDiagnosticDeployment,
  readDiagnosticLogs,
  triggerDiagnosticLog,
  waitForDiagnosticPod,
} from '@odh-dashboard/cypress/cypress/utils/oc_commands/servingDiagnostics';

const model = 'diagnostics-logs';
const markers = {
  init: 'diagnostics-init',
  current: 'diagnostics-current',
  previous: 'diagnostics-previous',
};

describe('Standard KServe deployment Logs', () => {
  const project = `cy-serving-logs-${globalThis.crypto.randomUUID().slice(0, 12)}`;

  before(() => {
    ensureAdminOcSession();
    createOpenShiftProject(project);
    cy.fixture('e2e/servingDiagnostics/kserveLogs.yaml', 'utf8').then((manifest: string) =>
      applyOpenShiftYaml(manifest, project).its('exitCode').should('eq', 0),
    );
  });

  after(() => {
    deleteDiagnosticDeployment(project, 'inferenceservice', model);
  });

  it(
    'inspects container instances and refreshes and downloads the displayed snapshot',
    {
      tags: ['@Smoke', '@SmokeSet3', '@Dashboard', '@ModelServing', '@ModelServingCI', '@KServeCI'],
    },
    () => {
      // The same Pod keeps any output emitted by a previous attempt.
      const freshMarker = `diagnostics-fresh-${globalThis.crypto.randomUUID().slice(0, 8)}`;
      const selector = `serving.kserve.io/inferenceservice=${model}`;
      waitForDiagnosticPod(project, selector, 1).then((pod) => {
        readDiagnosticLogs(project, pod, true).should('contain', markers.previous);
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
        serving.findDeploymentLogOption('diagnostics-init').click();
        serving.findDeploymentLogInstance().should('contain.text', 'Current');
        serving.findDeploymentLogPane().should('contain.text', markers.init);
        serving.findDeploymentLogContainer().click();
        serving.findDeploymentLogOption(pod.container).click();
        serving
          .findDeploymentLogPane()
          .should('contain.text', markers.current)
          .and('not.contain.text', markers.previous);

        cy.step('Keep the old snapshot until manual Refresh applies new output');
        triggerDiagnosticLog(project, pod, freshMarker);
        serving.findDeploymentLogRefreshCue().should('be.visible');
        serving
          .findDeploymentLogPane()
          .should('contain.text', markers.current)
          .and('not.contain.text', freshMarker);
        serving.findDeploymentLogRefresh().click();
        serving.findDeploymentLogPane().should('contain.text', freshMarker);
        waitForDiagnosticPod(project, selector, 1).its('uid').should('eq', pod.uid);
        readDiagnosticLogs(project, pod).should('contain', freshMarker);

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
