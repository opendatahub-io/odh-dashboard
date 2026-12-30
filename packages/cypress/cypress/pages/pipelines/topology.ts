import type {
  PipelineKF,
  PipelineRecurringRunKF,
  PipelineVersionKF,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { Contextual } from '../components/Contextual';
import { DashboardCodeEditor } from '../components/DashboardCodeEditor';
import { SearchSelector } from '../components/subComponents/SearchSelector';

class TaskDrawer extends Contextual<HTMLElement> {
  private findTaskDrawer() {
    return this.find().findByTestId('task-drawer');
  }

  findInputArtifacts() {
    return this.findTaskDrawer().findByTestId('Input-artifacts');
  }

  findCommandCodeBlock() {
    return this.findTaskDrawer().findByTestId('command-task-detail-code-block').findByRole('code');
  }

  findTaskImage() {
    return this.findTaskDrawer().findByTestId('task-detail-image');
  }

  findArgumentCodeBlock() {
    return this.findTaskDrawer()
      .findByTestId('arguments-task-detail-code-block')
      .findByRole('code');
  }

  findOutputArtifacts() {
    return this.findTaskDrawer().findByTestId('Output-artifacts');
  }

  findOutputParameters() {
    return this.findTaskDrawer().findByTestId('Output-parameters');
  }

  findCloseDrawerButton() {
    return this.find().findByRole('button', { name: 'Close drawer panel' });
  }

  shouldHaveTaskName(name: string) {
    return this.find().findByTestId('pipeline-drawer-task-title').should('contain.text', name);
  }
}

class PipelinesTopology {
  visit(namespace: string, pipelineId: string, pipelineVersionId: string) {
    cy.visitWithLogin(
      `/develop-train/pipelines/definitions/${namespace}/${pipelineId}/${pipelineVersionId}/view`,
    );
    this.wait();
  }

  protected wait() {
    cy.testA11y();
  }

  findTaskNode(name: string) {
    return cy.get(`[data-id="${name}"][data-kind="node"][data-type="DEFAULT_TASK_NODE"]`);
  }

  findTaskLabelText(name: string) {
    return this.findTaskNode(name).find('.pf-topology-pipelines__pill-text');
  }

  findTaskHoverTarget(name: string) {
    return cy.findByTestId(`pipeline-task-node-${name}`);
  }

  findTaskPillBackground(name: string) {
    // PatternFly owns the pill shape; scope its class to the named task node.
    return this.findTaskNode(name).find('.pf-topology-pipelines__pill-background');
  }

  findTaskStatusCircle(name: string) {
    // PatternFly draws this status-only circle when it hides task details.
    return this.findTaskNode(name).find('.pf-topology-pipelines__status-icon-background');
  }

  findTaskNodeScaleGroup(name: string) {
    // PatternFly applies hover magnification as scale() on its task-node group.
    return this.findTaskHoverTarget(name).find('g.pf-topology__pipelines__task-node').first();
  }

  findEdgePath(id: string) {
    // PatternFly renders each edge twice; only the ElementWrapper copy has the task handler path.
    return cy.get(
      `[data-kind="edge"][data-id="${id}"] [data-test-id="task-handler"] > path[transform]`,
    );
  }

  findTaskButton(name: string) {
    return cy.findByTestId(`pipeline-node-button-${name}`);
  }

  findGroupToggle(name: string) {
    return cy.findByTestId(`pipeline-group-toggle-${name}`);
  }

  findGroupNode(name: string) {
    return cy.get(`[data-id="${name}"][data-kind="node"]`).first();
  }

  findGroupHoverSurface(name: string) {
    return cy.findByTestId(`pipeline-group-hover-surface-${name}`);
  }

  findCollapsedGroupLabelText(name: string) {
    return this.findGroupNode(name).find('.pf-topology-pipelines__pill-text');
  }

  findGroupLabel(name: string) {
    return cy.findByTestId(`pipeline-group-label-${name}`);
  }

  findExpandedGroupBackground() {
    // PatternFly portals expanded group bodies outside the node element and gives them no test ID.
    // Callers must render exactly one expanded group.
    return cy.get('.pf-topology__group__background');
  }

  findExpandedGroupHoverSurface() {
    // PatternFly renders expanded group bodies in a portal without a test ID.
    return cy
      .get('.pf-topology__group')
      .filter((_, group) => group.querySelector('.pf-topology__group__background') !== null)
      .last();
  }

  findGroupActionIcon(name: string) {
    // PatternFly owns this SVG action icon; scope its class selector to the named group.
    return cy.findByTestId(`pipeline-group-label-${name}`).find('.pf-topology__node__action-icon');
  }

  findGroupButton(name: string) {
    return cy.findByTestId(`pipeline-group-button-${name}`);
  }

  findGroupTask(name: string) {
    return cy.findByTestId(`pipeline-group-task-${name}`);
  }

  findGroupPreviewTask(name: string) {
    return cy.findByTestId(`pipeline-group-preview-task-${name}`);
  }

  findGroupDetails(name: string) {
    return cy.findByTestId(`pipeline-group-details-${name}`);
  }

  findExpandedGroupDetails(name: string) {
    return cy.findByTestId(`pipeline-expanded-group-details-${name}`);
  }

  findGraphButtons() {
    return cy.get(
      'button[data-testid^="pipeline-node-button-"], ' +
        'button[data-testid^="pipeline-group-button-"], ' +
        'button[data-testid^="pipeline-group-toggle-"], ' +
        'button[data-testid^="pipeline-expanded-group-details-"]',
    );
  }

  findSvgTabStops() {
    return this.findVisualizationSurface().find('svg [tabindex="0"]');
  }

  findFocusedGraphButton() {
    return cy.get('button[data-pipeline-node-id]:focus');
  }

  findGroupLabelText(name: string) {
    // PatternFly owns the SVG pill text; scope its class to the named group label.
    return cy
      .findByTestId(`pipeline-group-label-${name}`)
      .find('.pf-topology-pipelines__pill-text');
  }

  findDrawerTaskTitle() {
    return cy.findByTestId('pipeline-drawer-task-title');
  }

  findDrawerCloseButton() {
    return cy.findByRole('button', { name: 'Close drawer panel' });
  }

  findTaskNodes() {
    return cy.get('[data-kind="node"][data-type="DEFAULT_TASK_NODE"]');
  }

  findNodes() {
    return cy.get('[data-kind="node"]');
  }

  findEdges() {
    return cy.get('[data-kind="edge"]');
  }

  // PF Topology uses data-test-id (hyphenated), not data-testid
  findVisualizationSurface() {
    return cy.get('[data-test-id="topology"]');
  }

  findControlBar() {
    return cy.findByTestId('pipeline-topology-control-bar');
  }

  // PF Topology toolbar buttons — third-party components without data-testid support; scoped within control bar
  findCollapseAllButton() {
    return this.findControlBar().findByRole('button', { name: /collapse all/i });
  }

  findExpandAllButton() {
    return this.findControlBar().findByRole('button', { name: /expand all/i });
  }

  findZoomInButton() {
    return this.findControlBar().findByRole('button', { name: /zoom in/i });
  }

  findZoomOutButton() {
    return this.findControlBar().findByRole('button', { name: /zoom out/i });
  }

  findFitToScreenButton() {
    return this.findControlBar().findByRole('button', { name: /fit to screen/i });
  }

  findResetViewButton() {
    return this.findControlBar().findByRole('button', { name: /reset view/i });
  }

  // PF Topology owns the zoomable graph surface; it has no test ID.
  findGraphSurface() {
    return cy.get('[data-surface="true"]');
  }

  shouldHaveGraphScale(assertScale: (scale: number) => void) {
    return this.findGraphSurface().should(($surface) => {
      const match = /scale\(([^)]+)\)/.exec($surface.attr('transform') ?? '');
      assertScale(Number(match?.[1]));
    });
  }

  /** Zoom out by `steps` control-bar clicks (×0.75 each; PatternFly clamps at 0.25). */
  zoomOut(steps: number) {
    for (let i = 0; i < steps; i++) {
      this.findZoomOutButton().click();
    }
  }

  findArtifactNode(name: string) {
    return cy.get(
      `[data-id="GROUP.root.ARTIFACT.${name}"][data-kind="node"][data-type="ICON_TASK_NODE"]`,
    );
  }

  findArtifactIcon(name: string) {
    return cy.findByTestId(`pipeline-artifact-icon-${name}`);
  }

  findArtifactVisual(name: string) {
    return cy.findByTestId(`pipeline-artifact-visual-${name}`);
  }
}

class PipelineRunRightDrawer extends Contextual<HTMLDivElement> {
  findRightDrawerInputOutputTab() {
    return this.find().findByTestId('right-drawer-tab-inputoutput');
  }

  findRightDrawerDetailsTab() {
    return this.find().findByTestId('right-drawer-tab-details');
  }

  findRightDrawerVolumesTab() {
    return this.find().findByTestId('right-drawer-tab-volumes');
  }

  findRightDrawerVolumesSection() {
    return this.find().find('#volumes');
  }

  findRightDrawerLogsTab() {
    return this.find().findByTestId('right-drawer-tab-logs');
  }

  findRightDrawerDetailItem(key: string) {
    return new DetailsItem(() => this.find().findByTestId(`detail-item-${key}`));
  }
}

class ArtifactRightDrawer extends Contextual<HTMLDivElement> {
  findArtifactTitle() {
    return this.find().findByTestId('artifact-task-name');
  }

  findArtifactType() {
    return this.find().findByTestId('artifact-type');
  }

  findVisualizationTab() {
    return this.find().findByRole('tab', { name: 'Visualization' });
  }

  findIframeContent() {
    return this.find().findByTestId('artifact-visualization').its('0.contentDocument').its('body');
  }
}

class RunDetails extends PipelinesTopology {
  findGraphTab() {
    return cy.findByTestId('pipeline-run-tab-graph');
  }

  findInputParameterTab() {
    return cy.findByTestId('pipeline-run-tab-parameters');
  }

  findDetailsTab() {
    return cy.findByTestId('pipeline-run-tab-details');
  }

  findPipelineSpecTab() {
    return cy.findByTestId('pipeline-run-tab-spec');
  }

  findDetailItem(key: string) {
    return new DetailsItem(() => cy.findByTestId(`detail-item-${key}`));
  }

  private findStatusLabel(timeout?: number) {
    return cy.findByTestId('status-icon', { timeout });
  }

  expectStatusLabelToBe(statusValue: string, timeout?: number) {
    this.findStatusLabel(timeout).should('have.text', statusValue);
  }

  findRightDrawer() {
    return new PipelineRunRightDrawer(() =>
      cy.findByTestId('pipeline-run-drawer-right-content').parent(),
    );
  }

  findArtifactRightDrawer() {
    return new ArtifactRightDrawer(() =>
      cy.findByTestId('pipeline-run-drawer-right-content').parent(),
    );
  }
}

class DetailsItem extends Contextual<HTMLElement> {
  findValue() {
    return this.find().findByTestId('detail-item-value');
  }

  shouldHaveCodeEditorValue(name: string) {
    this.findValue().find('section').contains(name);
    return this;
  }
}

class PipelineDetails extends PipelinesTopology {
  pipelineVersionSelector = new SearchSelector('pipeline-version-selector');

  visit(namespace: string, pipelineId: string, pipelineVersionId: string) {
    cy.visitWithLogin(
      `/develop-train/pipelines/definitions/${namespace}/${pipelineId}/${pipelineVersionId}/view`,
    );
    this.wait();
  }

  selectPipelineVersionByName(name: string): void {
    this.pipelineVersionSelector
      .findToggleButton()
      .click()
      .document()
      .findByTestId('pipeline-version-selector-table-list')
      .find('td')
      .contains(name)
      .click();
  }

  findProjectNavigatorLink() {
    return cy.findByTestId('project-navigator-link-in-breadcrumb');
  }

  findYamlTab() {
    return cy.findByTestId('pipeline-yaml-tab');
  }

  getPipelineDashboardCodeEditor() {
    return new DashboardCodeEditor(() => cy.findByTestId('pipeline-dashboard-code-editor'));
  }

  findPageTitle(timeout?: number) {
    return cy.findByTestId('app-page-title', { timeout });
  }

  getTaskDrawer() {
    return new TaskDrawer(() => cy.findByTestId('pipeline-topology-drawer'));
  }

  private findActionsDropdown() {
    return cy.findByTestId('pipeline-version-details-actions');
  }

  findRunTaskRightDrawer() {
    return cy.findByTestId('pipeline-run-drawer-right-content');
  }

  findLogsSuccessAlert() {
    return cy.findByTestId('logs-success-alert');
  }

  findLogs() {
    return cy.findByTestId('logs');
  }

  findDownloadStepsToggle() {
    return cy.findByTestId('download-steps-toggle');
  }

  findCurrentStepLogs() {
    return cy.findByTestId('download-current-step-logs');
  }

  findLogsKebabToggle() {
    return cy.findByTestId('logs-kebab-toggle');
  }

  findRawLogs() {
    return cy.findAllByTestId('raw-logs');
  }

  selectActionDropdownItem(label: string) {
    this.findActionsDropdown().click();
    cy.findByRole('menuitem', { name: label }).click();
  }

  mockGetPipeline(namespace: string, pipeline: PipelineKF): Cypress.Chainable<null> {
    return cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId',
      { path: { namespace, serviceName: 'dspa', pipelineId: pipeline.pipeline_id } },
      pipeline,
    );
  }

  mockGetPipelineVersion(pipelineId: string, version: PipelineVersionKF, namespace: string) {
    return cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId',
      {
        path: {
          namespace,
          pipelineId,
          serviceName: 'dspa',
          pipelineVersionId: version.pipeline_version_id,
        },
      },
      version,
    );
  }
}

class PipelineRecurringRunDetails extends RunDetails {
  visit(namespace: string, recurringRunId = '') {
    cy.visitWithLogin(`/develop-train/pipelines/runs/${namespace}/schedules/${recurringRunId}`);
    this.wait();
  }

  findProjectNavigatorLink() {
    return cy.findByTestId('project-navigator-link-in-breadcrumb');
  }

  findActionsDropdown() {
    return cy.findByTestId('pipeline-recurring-run-details-actions');
  }

  selectActionDropdownItem(label: string) {
    this.findActionsDropdown().click();
    cy.findByRole('menuitem', { name: label }).click();
  }

  mockEnableRecurringRun(recurringRun: PipelineRecurringRunKF, namespace: string) {
    return cy.interceptOdh(
      'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId:mode',
      {
        path: {
          namespace,
          serviceName: 'dspa',
          recurringRunId: recurringRun.recurring_run_id,
          mode: ':enable',
        },
      },
      { data: {} },
    );
  }

  mockDisableRecurringRun(recurringRun: PipelineRecurringRunKF, namespace: string) {
    return cy.interceptOdh(
      'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId:mode',
      {
        path: {
          namespace,
          serviceName: 'dspa',
          recurringRunId: recurringRun.recurring_run_id,
          mode: ':disable',
        },
      },
      { data: {} },
    );
  }
}

class PipelineRunDetails extends RunDetails {
  visit(namespace: string, runId = '') {
    cy.visitWithLogin(`/develop-train/pipelines/runs/${namespace}/runs/${runId}`);
    this.wait();
  }

  findProjectNavigatorLink() {
    return cy.findByTestId('project-navigator-link-in-breadcrumb');
  }

  findActionsDropdown() {
    return cy.findByTestId('pipeline-run-details-actions');
  }

  findRunTaskRightDrawer() {
    return cy.findByTestId('pipeline-run-drawer-right-content');
  }

  findLogsSuccessAlert() {
    return cy.findByTestId('logs-success-alert');
  }

  findLogsCachedAlert() {
    return cy.findByTestId('logs-cached-alert');
  }

  findLogs() {
    return cy.findByTestId('logs');
  }

  findDownloadStepsToggle() {
    return cy.findByTestId('download-steps-toggle');
  }

  findCurrentStepLogs() {
    return cy.findByTestId('download-current-step-logs');
  }

  findLogsKebabToggle() {
    return cy.findByTestId('logs-kebab-toggle');
  }

  findRawLogs() {
    return cy.findAllByTestId('raw-logs');
  }

  findStepSelect(): Cypress.Chainable<JQuery<HTMLElement>> {
    return cy.findByTestId('logs-step-select');
  }

  findLogsPauseButton() {
    return cy.findByTestId('logs-pause-refresh-button');
  }

  selectStepByName(name: string): void {
    this.findStepSelect().findDropdownItem(name).click();
  }

  selectActionDropdownItem(label: string) {
    this.findActionsDropdown().click();
    cy.findByRole('menuitem', { name: label }).click();
  }

  findYamlOutput() {
    return cy.findByTestId('pipeline-dashboard-code-editor');
  }

  findInputArtifacts() {
    return cy.findByTestId('Input-artifacts');
  }

  findOutputArtifacts() {
    return cy.findByTestId('Output-artifacts');
  }

  findArtifactItems(itemId: string) {
    return cy.findByTestId(`${itemId}-item`);
  }

  findErrorState(id: string) {
    return cy.findByTestId(id);
  }

  mockRetryRun(runId: string, namespace: string) {
    return cy.interceptOdh(
      'POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId',
      { path: { namespace, serviceName: 'dspa', runId: `${runId}:retry` } },
      (req) => {
        req.reply({ body: {} });
      },
    );
  }
}

export const pipelineDetails = new PipelineDetails();
export const pipelineRunDetails = new PipelineRunDetails();
export const pipelineRecurringRunDetails = new PipelineRecurringRunDetails();
export const pipelinesTopology = new PipelinesTopology();
