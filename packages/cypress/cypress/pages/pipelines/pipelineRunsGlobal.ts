import { DeleteModal } from '../components/DeleteModal';
import { appChrome } from '../appChrome';

class PipelineRunsGlobal {
  visit(
    projectName: string,
    runType?: 'active' | 'archived' | 'scheduled',
    featureFlags?: string[],
  ) {
    const query = featureFlags?.length ? `?devFeatureFlags=${featureFlags.join(',')}` : '';
    cy.visitWithLogin(
      `/develop-train/pipelines/runs/${projectName}${
        runType === 'scheduled' ? '/schedules' : `/runs${runType ? `/${runType}` : ''}`
      }${query}`,
    );
    this.wait();
  }

  navigate() {
    appChrome
      .findNavItem({ name: 'Runs', rootSection: 'Develop & train', subSection: 'Pipelines' })
      .click();
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title').contains('Runs');
    cy.testA11y();
  }

  findContent() {
    return cy.findByRole('main');
  }

  findResourceLink(name: string) {
    return this.findContent().findByRole('link', { name });
  }

  findProjectNavigatorLink() {
    return cy.findByTestId('project-navigator-link');
  }

  isApiAvailable() {
    return cy.findByTestId('pipelines-api-not-available').should('not.exist');
  }

  findSchedulesTab() {
    return cy.findByTestId('schedules-tab');
  }

  findActiveRunsTab() {
    return cy.findByTestId('active-runs-tab');
  }

  findArchivedRunsTab() {
    return cy.findByTestId('archived-runs-tab');
  }

  findProjectSelect() {
    return cy.findByTestId('project-selector-toggle');
  }

  findWorkingProjectSelector() {
    return cy.findByTestId('working-project-selector');
  }

  findWorkingProjectOption(name: string) {
    return cy.findByTestId(`working-project-option-${name}`);
  }

  findWorkingProjectSubmitButton() {
    return cy.findByTestId('modal-submit-button');
  }

  selectWorkingProject(name: string) {
    this.findWorkingProjectSelector().click();
    this.findWorkingProjectOption(name).click();
    this.findWorkingProjectSubmitButton().click();
  }

  findSwitchProjectModal() {
    return cy.findByTestId('switch-project-modal');
  }

  confirmProjectSwitch() {
    cy.findByTestId('confirm-project-switch').click();
  }

  cancelProjectSwitch() {
    cy.findByTestId('cancel-project-switch').click();
  }

  findCreateRunButton() {
    return cy.findByTestId('create-run-button');
  }

  findScheduleRunButton() {
    return cy.findByTestId('schedule-run-button');
  }

  findAppPageTitle() {
    return cy.findByTestId('app-page-title');
  }

  findRestoreRunButton() {
    return cy.findByTestId('restore-button');
  }

  findCompareRunsButton(timeout?: number) {
    return cy.findByTestId('compare-runs-button', { timeout });
  }

  findActiveRunsToolbar() {
    return cy.findByTestId('active-runs-table-toolbar');
  }

  findArchivedRunsToolbar() {
    return cy.findByTestId('archived-runs-table-toolbar');
  }

  selectFilterByName(name: string) {
    cy.findByTestId('pipeline-filter-dropdown').findDropdownItem(name).click();
  }

  selectProjectByName(name: string) {
    this.findProjectSelect().click();
    cy.findByTestId('project-selector-search').find('input').fill(name);
    cy.findByTestId('project-selector-menuList').contains('a', name).should('be.visible');
    cy.findByTestId('project-selector-menuList').contains('a', name).click();
  }
}

class SchedulesDeleteModal extends DeleteModal {
  constructor() {
    super();
  }

  find() {
    return cy.findByTestId('delete-schedule-modal');
  }
}

class RunsDeleteModal extends DeleteModal {
  constructor() {
    super();
  }

  find() {
    return cy.findByTestId('delete-run-modal');
  }
}

export const pipelineRunsGlobal = new PipelineRunsGlobal();
export const schedulesDeleteModal = new SchedulesDeleteModal();
export const runsDeleteModal = new RunsDeleteModal();
