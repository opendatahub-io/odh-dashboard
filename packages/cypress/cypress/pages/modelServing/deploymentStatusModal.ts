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
    return this.findDeploymentStatusModal().findByRole('textbox', { name: 'Search Events' });
  }

  findDeploymentEventSeverity() {
    return this.findDeploymentStatusModal().findByRole('button', { name: /^Severity:/ });
  }

  findDeploymentEventSeverityOption(severity: 'All' | 'Warning' | 'Normal') {
    return this.findDeploymentStatusModal().findByTestId(severity);
  }

  findDeploymentEventAutoRefresh() {
    return this.findDeploymentStatusModal().findByRole('switch', { name: 'Auto-refresh' });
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
    return this.findDeploymentStatusModal().findByRole('tab', { name: 'Logs' });
  }

  findDeploymentLogPane() {
    return this.findDeploymentStatusModal().findByTestId('deployment-log-pane');
  }

  findDeploymentLogLine(text: string) {
    return this.findDeploymentLogPane().contains(text);
  }

  findDeploymentLogPod() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Pod' });
  }

  findDeploymentLogContainer() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Container' });
  }

  findDeploymentLogInstance() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Container instance' });
  }

  findDeploymentLogOption(key: string) {
    return this.findDeploymentStatusModal().findByTestId(key);
  }

  findDeploymentLogRefresh() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Refresh' });
  }

  findDeploymentLogRefreshCue() {
    return cy.findByRole('tooltip', { name: 'New log output is available.' });
  }

  findDeploymentLogDownload() {
    return this.findDeploymentStatusModal().findByRole('button', { name: 'Download snapshot' });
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
