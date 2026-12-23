import { queryByTestId } from '@testing-library/dom';
import { modelServingGlobal } from '../modelServing';
import { projectDetails, projectListPage } from '../projects';

class DeploymentStatusModal {
  visitProjectModelServing(project: string): void {
    cy.visitWithLogin('/');
    projectListPage.navigate();
    projectListPage.filterProjectByName(project);
    projectListPage.findProjectLink(project, 30_000).click();
    projectDetails.findSectionTab('model-server').click();
  }

  openDeploymentStatusModal(model: string) {
    return modelServingGlobal.openDeploymentStatusModal(model);
  }

  findDeploymentStatusModal() {
    return modelServingGlobal.findDeploymentStatusModal();
  }

  findDeploymentEventsTab() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-events-tab');
  }

  findDeploymentEventSearch() {
    return this.findDeploymentStatusModal().findByTestId('deployment-event-search').find('input');
  }

  findDeploymentEventSeverity() {
    return this.findDeploymentStatusModal().findByTestId('deployment-event-severity');
  }

  findDeploymentEventSeverityOption(severity: 'All' | 'Warning' | 'Normal') {
    return this.findDeploymentStatusModal().findByTestId(severity);
  }

  findDeploymentEventAutoRefresh() {
    return this.findDeploymentStatusModal().findByTestId('deployment-event-auto-refresh');
  }

  findDeploymentEventAutoRefreshLabel() {
    return this.findDeploymentEventAutoRefresh().closest('label');
  }

  findDeploymentEventList() {
    return this.findDeploymentStatusModal().findByTestId('deployment-event-list');
  }

  findDeploymentEventRows() {
    return this.findDeploymentEventList().findAllByRole('listitem');
  }

  findDeploymentEventRow(uid: string) {
    return this.findDeploymentStatusModal().findByTestId(`deployment-event-${uid}`);
  }

  findDeploymentLogsTab() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-logs-tab');
  }

  findDeploymentLogPane() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-pane');
  }

  findDeploymentLogLine(text: string) {
    return this.findDeploymentLogPane().contains(text);
  }

  scrollToDeploymentLogLine(text: string): Cypress.Chainable<JQuery<HTMLElement>> {
    const container = '.pf-v6-c-log-viewer__scroll-container';
    const row = '.pf-v6-c-log-viewer__list-item';
    const scan = (start = true): Cypress.Chainable<JQuery<HTMLElement>> =>
      this.findDeploymentLogPane()
        .find(container)
        .should(($viewer) => {
          const viewer = $viewer[0];
          const rows = Array.from(viewer.querySelectorAll<HTMLElement>(row));
          // Wait for react-window to render the rows corresponding to the scroll offset.
          expect(
            rows.some(
              (item) =>
                item.offsetTop <= viewer.scrollTop &&
                item.offsetTop + item.offsetHeight > viewer.scrollTop,
            ),
            'virtual rows rendered at scroll position',
          ).to.equal(true);
        })
        .then(($viewer) => {
          const viewer = $viewer[0];
          const viewport = viewer.getBoundingClientRect();
          const match = Array.from(viewer.querySelectorAll<HTMLElement>(row)).find((item) => {
            const bounds = item.getBoundingClientRect();
            return (
              item.textContent.includes(text) &&
              bounds.top < viewport.bottom &&
              bounds.bottom > viewport.top
            );
          });
          if (match) {
            return cy.wrap(match);
          }
          if (!start && viewer.scrollTop <= 0) {
            throw new Error(`Log line not found after scanning the viewer: ${text}`);
          }
          const next = start
            ? Math.max(0, viewer.scrollHeight - viewer.clientHeight)
            : Math.max(0, viewer.scrollTop - Math.max(1, Math.floor(viewer.clientHeight / 2)));
          cy.wrap($viewer).scrollTo(0, next);
          return cy.then(() => scan(false));
        });
    return scan();
  }

  findDeploymentLogPod() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-pod');
  }

  findDeploymentLogContainer() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-container');
  }

  findDeploymentLogInstance() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-instance');
  }

  findDeploymentLogOption(key: string) {
    return this.findDeploymentStatusModal().findByTestId(key);
  }

  findDeploymentLogRefresh() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-refresh');
  }

  findDeploymentLogRefreshCue() {
    return cy.findByTestId('deployment-log-refresh-cue');
  }

  findDeploymentLogDownload() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-download');
  }

  expectDeploymentEventAbsentFor(uid: string, durationMs: number) {
    const start = Date.now();
    return this.findDeploymentStatusModal().should(($modal) => {
      expect(queryByTestId($modal[0], `deployment-event-${uid}`), 'paused Event row').to.eq(null);
      expect(Date.now() - start, 'observed paused Events for (ms)').to.be.at.least(durationMs);
    });
  }
}

export const deploymentStatusModal = new DeploymentStatusModal();
