import { appChrome } from '../appChrome';

class EvaluationsPage {
  pathWithLmEvalDevFlags(namespace: string): string {
    return `/evaluation/${namespace}?devFeatureFlags=disableLMEval=false`;
  }

  findPageTitle(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('app-page-title', options);
  }

  findEvaluateTab(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluate-tab', options);
  }

  findGalleryTab(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('gallery-tab', options);
  }

  findGalleryTabContent(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('gallery-tab-content', options);
  }

  findEvaluateTabContent(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluate-tab-content', options);
  }

  findIndividualBenchmarksTab(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('individual-benchmarks-tab', options);
  }

  findIndividualBenchmarksTabContent(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('individual-benchmarks-tab-content', options);
  }

  findBenchmarkCatalogSearch(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('benchmarks-name-filter', options).find('input').first();
  }

  findIndividualBenchmarkCardTitleRegion(
    providerId: string,
    benchmarkId: string,
    options?: Partial<Cypress.Timeoutable>,
  ) {
    return cy.findByTestId(`benchmark-card-title-region-${providerId}-${benchmarkId}`, options);
  }

  findBenchmarkDrawerPanel(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('benchmark-drawer-panel', options);
  }

  findBenchmarkDrawerPrimaryAction(options?: Partial<Cypress.Timeoutable>) {
    return this.findBenchmarkDrawerPanel(options).findByTestId('select-benchmark-button', options);
  }

  findBenchmarkSuitesGallery(options?: Partial<Cypress.Timeoutable>) {
    // Scope to the Evaluate tab content — mountOnEnter keeps the Gallery tab's gallery in the
    // DOM with the same test ID, so an unscoped query matches both galleries.
    return this.findEvaluateTabContent(options).findByTestId('benchmark-suites-gallery', options);
  }

  findGalleryBenchmarkSuiteName(collectionId: string, options?: Partial<Cypress.Timeoutable>) {
    return this.findGalleryTabContent(options).findByTestId(
      `benchmark-suite-card-name-${collectionId}`,
      options,
    );
  }

  findGalleryBenchmarkSuitePrimaryAction(
    collectionId: string,
    options?: Partial<Cypress.Timeoutable>,
  ) {
    return this.findGalleryTabContent(options).findByTestId(
      `benchmark-suite-card-primary-action-${collectionId}`,
      options,
    );
  }

  findCreateSuiteButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('create-suite-header-button', options);
  }

  findBenchmarkSuiteCardByName(suiteName: string, options?: Partial<Cypress.Timeoutable>) {
    // Derive the collection ID from the name element's test ID and resolve the card root exactly.
    // A prefix-matching .parents() query would match nearer ancestors first — the clickable title
    // region (benchmark-suite-card-title-region-<id>) sits between the name and the card root.
    return this.findBenchmarkSuitesGallery(options)
      .contains('[data-testid^="benchmark-suite-card-name-"]', suiteName, options)
      .then(($name) => {
        const collectionId = ($name.attr('data-testid') ?? '').replace(
          'benchmark-suite-card-name-',
          '',
        );
        return cy.wrap(
          $name.closest(`[data-testid="benchmark-suite-card-${collectionId}"]`),
          options,
        );
      });
  }

  findBenchmarkSuitePrimaryActionByName(suiteName: string, options?: Partial<Cypress.Timeoutable>) {
    return this.findBenchmarkSuiteCardByName(suiteName, options).find(
      '[data-testid^="benchmark-suite-card-primary-action-"]',
      options,
    );
  }

  findBenchmarkSuiteMenu(collectionId: string, options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId(`benchmark-suite-card-menu-${collectionId}`, options);
  }

  findBenchmarkSuiteAction(action: string, collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-action-${action}-${collectionId}`).find('button');
  }

  findEvaluationsTable(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluations-table', options);
  }

  findEvaluationStatusButtonInRow(evaluationName: string, options?: Partial<Cypress.Timeoutable>) {
    return this.findEvaluationsTable(options)
      .find('td[data-testid="evaluation-name"]', options)
      .filter((_, element) => element.textContent.trim() === evaluationName)
      .first()
      .closest('tr')
      .find('[data-testid="evaluation-status-button"]', options);
  }

  findStatusModal(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluation-status-modal', options);
  }

  findStatusModalProgressTab(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('progress-tab', options);
  }

  findStatusModalEventsLogTab(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('events-log-tab', options);
  }

  findStatusModalProgressContent(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('progress-tab-content', options);
  }

  findStatusModalBenchmarkSteps() {
    return cy.findByTestId('benchmark-steps');
  }

  findStatusModalViewResultsButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('status-modal-view-results-button', options);
  }

  findStatusModalStopButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('status-modal-stop-button', options);
  }

  findStatusModalReconfigureButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('status-modal-reconfigure-button', options);
  }

  findStatusModalCloseButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('status-modal-close-button', options);
  }

  selectWorkingProject(projectName: string) {
    appChrome.findWorkingProjectSelector().click();
    appChrome
      .findProjectSelectorDialog()
      .findByTestId(`working-project-option-${projectName}`)
      .click();
    appChrome.findProjectSelectorDialog().findByTestId('modal-submit-button').click();
  }

  cancelWorkingProjectSelection() {
    appChrome.findProjectSelectorDialog().findByTestId('modal-cancel-button').click();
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

  findProjectSelector() {
    return cy.findByTestId('eval-hub-project-selector');
  }

  findInvalidProjectState() {
    return cy.findByTestId('eval-hub-invalid-project');
  }

  findSelectAllRuns() {
    return cy.findByTestId('select-all-evaluations-checkbox');
  }

  findCompareButton() {
    return cy.findByTestId('compare-evaluations-button');
  }

  findRunsTabContent(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('runs-tab-content', options);
  }

  findStopModal(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluation-stop-modal', options);
  }

  findStopConfirmButton(options?: Partial<Cypress.Timeoutable>) {
    return cy.findByTestId('evaluation-stop-confirm', options);
  }

  findStopCancelButton() {
    return cy.findByTestId('evaluation-stop-cancel');
  }
}

export const evaluationsPage = new EvaluationsPage();
