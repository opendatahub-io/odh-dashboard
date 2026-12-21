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

  findDeploymentProgressTab() {
    return this.findDeploymentStatusModal().findByTestId('deployment-status-progress-tab');
  }

  findLoadingIndicator(label: string) {
    return this.findDeploymentStatusModal().findByLabelText(label);
  }

  findStatusMessage(text: string) {
    return this.findDeploymentStatusModal().findByText(text, { exact: false });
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
