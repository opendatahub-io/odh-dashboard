class EvaluationsPage {
  visit(namespace: string, tab?: 'gallery' | 'evaluate' | 'individual-benchmarks' | 'runs') {
    cy.visit(`/evaluation/${namespace}${tab ? `?tab=${tab}` : ''}`);
    this.waitForLoad(tab ?? 'gallery');
  }

  visitGallery(namespace: string) {
    this.visit(namespace, 'gallery');
  }

  visitEvaluate(namespace: string) {
    this.visit(namespace, 'evaluate');
  }

  visitIndividualBenchmarks(namespace: string) {
    this.visit(namespace, 'individual-benchmarks');
  }

  visitRuns(namespace: string) {
    this.visit(namespace, 'runs');
  }

  visitBenchmarkSuites(namespace: string) {
    this.visitEvaluate(namespace);
  }

  visitLegacyBenchmarkSuites(namespace: string) {
    cy.visit(`/evaluation/${namespace}/collections`);
  }

  visitInvalidProject(namespace: string) {
    cy.visit(`/evaluation/${namespace}`);
    this.waitForPageHeader();
    this.findInvalidProjectState().should('be.visible');
    cy.testA11y();
  }

  visitNoProjects() {
    cy.visit('/evaluation/any');
    this.waitForPageHeader();
    this.findNoProjectsState().should('be.visible');
    cy.testA11y();
  }

  visitRoot() {
    cy.visit('/evaluation');
  }

  private waitForLoad(tab: 'gallery' | 'evaluate' | 'individual-benchmarks' | 'runs') {
    this.waitForPageHeader();
    cy.wait('@evalHubHealth').then((interception) => {
      const responseBody = interception.response?.body as {
        data?: { available?: boolean };
        available?: boolean;
      };
      const isAvailable = responseBody.data?.available ?? responseBody.available;

      if (isAvailable === false) {
        return;
      }

      if (tab === 'runs') {
        cy.wait('@evalHubJobs');
      }
      cy.findByTestId(`${tab}-tab`).should('be.visible');
      cy.findByTestId(`${tab}-tab-content`).should('be.visible');
      cy.testA11y();
    });
  }

  private waitForPageHeader() {
    cy.findByTestId('app-page-title').should('be.visible');
  }

  findTitle() {
    return cy.findByTestId('app-page-title');
  }

  findCollectionBuilderGenerationApiCalls() {
    return cy.get('@collectionBuilderGenerationApi.all');
  }

  findPageDescription() {
    return cy.findByTestId('app-page-description');
  }

  findEvaluateTab() {
    return cy.findByTestId('evaluate-tab');
  }

  findGalleryTab() {
    return cy.findByTestId('gallery-tab');
  }

  findGalleryContent() {
    return cy.findByTestId('gallery-tab-content');
  }

  findGalleryDescription() {
    return cy.findByTestId('gallery-tab-description');
  }

  findIndividualBenchmarksTab() {
    return cy.findByTestId('individual-benchmarks-tab');
  }

  findIndividualBenchmarksContent() {
    return cy.findByTestId('individual-benchmarks-tab-content');
  }

  findIndividualBenchmarksDescription() {
    return cy.findByTestId('individual-benchmarks-description');
  }

  findIndividualBenchmarkCard(providerId: string, benchmarkId: string) {
    return cy.findByTestId(`benchmark-card-${providerId}-${benchmarkId}`);
  }

  findBenchmarkSearchInput() {
    return cy.findByPlaceholderText('Search benchmarks');
  }

  findBenchmarksFilterToolbar() {
    return cy.findByTestId('benchmarks-filter-toolbar');
  }

  findBenchmarksPagination() {
    // Scoped to the toolbar content section: pagination lives in the toolbar row,
    // not in a standalone section below it.
    return this.findBenchmarksFilterToolbar()
      .closest('.pf-v6-c-toolbar__content-section')
      .findByTestId('benchmarks-pagination');
  }

  findBenchmarkCategoryFilter() {
    return cy.findByTestId('benchmarks-category-filter');
  }

  findBenchmarkCategoryFilterOption(category: string) {
    return cy.findByTestId(`benchmarks-category-filter-option-${category}`);
  }

  findBenchmarkCategoryFilterBadge() {
    return cy.findByTestId('benchmarks-category-filter-badge');
  }

  findBenchmarkFrameworkFilter() {
    return cy.findByTestId('benchmarks-framework-filter');
  }

  findBenchmarkMetricsFilter() {
    return cy.findByTestId('benchmarks-metrics-filter');
  }

  findBenchmarkSortToggle() {
    return cy.findByTestId('benchmarks-sort-toggle');
  }

  findBenchmarkSortOption(option: string) {
    return cy.findByTestId(`benchmarks-sort-option-${option}`);
  }

  findBenchmarkCards() {
    return cy.get('[data-testid^="benchmark-card-test-provider-"]');
  }

  findIndividualBenchmarkCardTitleRegion(providerId: string, benchmarkId: string) {
    return cy.findByTestId(`benchmark-card-title-region-${providerId}-${benchmarkId}`);
  }

  findBenchmarkDrawerPanel() {
    return cy.findByTestId('benchmark-drawer-panel');
  }

  findBenchmarkDrawerPrimaryAction() {
    return this.findBenchmarkDrawerPanel().findByTestId('select-benchmark-button');
  }

  findBenchmarkDrawerClose() {
    return this.findBenchmarkDrawerPanel().findByTestId('benchmark-drawer-close-footer');
  }

  findRunsTab() {
    return cy.findByTestId('runs-tab');
  }

  findEvaluateContent() {
    return cy.findByTestId('evaluate-tab-content');
  }

  findEvaluateDescription() {
    return cy.findByTestId('custom-collections-tab-description');
  }

  findRunsContent() {
    return cy.findByTestId('runs-tab-content');
  }

  findRunsDescription() {
    return cy.findByTestId('runs-tab-description');
  }

  findCreateSuiteHeaderButton() {
    return cy.findByTestId('create-suite-header-button');
  }

  findBuildSuiteFromGoalTile() {
    return cy.findByTestId('build-collection-from-goal-tile');
  }

  findChooseOwnBenchmarksTile() {
    return cy.findByTestId('choose-own-benchmarks-tile');
  }

  findImportCollectionButton() {
    return cy.findByTestId('import-collection-button');
  }

  findImportCollectionModal() {
    return cy.findByTestId('import-collection-modal');
  }

  findBenchmarkSuitesViewAll() {
    return cy.findByTestId('benchmark-suites-view-all');
  }

  findBenchmarkSuiteCard(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-${collectionId}`);
  }

  findBenchmarkSuiteName(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-name-${collectionId}`);
  }

  findBenchmarkSuiteCardTitleRegion(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-title-region-${collectionId}`);
  }

  findBenchmarkSuiteCardBodyRegion(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-body-region-${collectionId}`);
  }

  findCollectionDrawerPanel() {
    return cy.findByTestId('collection-drawer-panel');
  }

  findCollectionDrawerPrerequisite() {
    return cy.findByTestId('collection-drawer-prerequisite');
  }

  findCollectionDrawerCustomizeButton() {
    return cy.findByTestId('customize-benchmark-suite-button');
  }

  findCollectionDrawerCloseFooter() {
    return cy.findByTestId('collection-drawer-close-footer');
  }

  findCollectionDrawerSection(section: 'metrics' | 'modalities' | 'tasks' | 'tags' | 'benchmarks') {
    return cy.findByTestId(`collection-drawer-${section}-section`);
  }

  findCollectionDrawerSectionToggle(
    section: 'metrics' | 'modalities' | 'tasks' | 'tags' | 'benchmarks',
  ) {
    return this.findCollectionDrawerSection(section).find('button[aria-expanded]').first();
  }

  findBenchmarkSuiteMenu(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-menu-${collectionId}`);
  }

  findBenchmarkSuiteAction(action: string, collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-action-${action}-${collectionId}`).find('button');
  }

  findBenchmarkSuiteDeleteModal() {
    return cy.findByTestId('benchmark-suite-delete-modal');
  }

  findBenchmarkSuiteDeleteCancel() {
    return cy.findByTestId('benchmark-suite-delete-cancel');
  }

  findBenchmarkSuitePrimaryAction(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-primary-action-${collectionId}`);
  }

  findBenchmarkSuitePrerequisite(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-prerequisite-${collectionId}`);
  }

  findBenchmarkSuiteDropdownToggleInCard(collectionId: string) {
    return this.findBenchmarkSuiteCard(collectionId).find(
      `[data-testid="benchmark-suite-card-dropdown-toggle-${collectionId}"]`,
    );
  }

  findBenchmarkSuiteDropdownToggle(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-dropdown-toggle-${collectionId}`);
  }

  findBenchmarkSuiteDropdownAction(collectionId: string) {
    return cy.findByTestId(`benchmark-suite-card-dropdown-action-${collectionId}`);
  }

  findCuratedSuiteRunModal() {
    return cy.findByTestId('curated-suite-start-evaluation-run-modal');
  }

  findBenchmarkSuitesNameFilter() {
    return cy.findByTestId('benchmark-suites-name-filter');
  }

  findBenchmarkSuitesCategoryFilter() {
    return cy.findByTestId('benchmark-suites-category-filter');
  }

  findBenchmarkSuitesCategoryFilterBadge() {
    return cy.findByTestId('benchmark-suites-category-filter-badge');
  }

  findBenchmarkSuitesEvaluatesFilter() {
    return cy.findByTestId('benchmark-suites-evaluates-filter');
  }

  findBenchmarkSuitesIndustryFilter() {
    return cy.findByTestId('benchmark-suites-industry-filter');
  }

  findBenchmarkSuitesTagsFilter() {
    return cy.findByTestId('benchmark-suites-tags-filter');
  }

  findBenchmarkSuitesTaskFilter() {
    return cy.findByTestId('benchmark-suites-task-filter');
  }

  findBenchmarkSuitesModalityFilter() {
    return cy.findByTestId('benchmark-suites-modality-filter');
  }

  findBenchmarkSuitesMoreFiltersToggle() {
    return cy.findByTestId('benchmark-suites-more-filters-toggle');
  }

  findBenchmarkSuitesPagination() {
    return cy.findByTestId('benchmark-suites-pagination-top');
  }

  findBenchmarkSuitesSortToggle() {
    return cy.findByTestId('benchmark-suites-sort-toggle');
  }

  findBenchmarkSuitesSortOption(
    value: 'date_created_desc' | 'date_created_asc' | 'name_asc' | 'name_desc',
  ) {
    return cy.findByTestId(`benchmark-suites-sort-option-${value}`);
  }

  findBenchmarkSuiteCardNames() {
    return cy.get('[data-testid^="benchmark-suite-card-name-"]');
  }

  findBenchmarkSuitesFilterToolbar() {
    return cy.findByTestId('benchmark-suites-filter-toolbar');
  }

  findBenchmarkSuitesFilterOption(
    filter: 'category' | 'evaluates' | 'industry' | 'tags' | 'task' | 'modality',
    value: string,
  ) {
    return cy
      .findByTestId(`benchmark-suites-${filter}-filter-select`)
      .findByTestId(`benchmark-suites-${filter}-filter-option-${value}`);
  }

  // TEMP: The curated suite categories section is hidden from the Evaluate tab until EvalHub
  // supports more evaluation_targets. Keep these selectors for the tests asserting it stays
  // hidden, and restore findCuratedSuiteCategoryCard usage when the section returns.
  findCuratedSuiteCategories() {
    return cy.findByTestId('curated-suite-categories');
  }

  findCuratedSuiteCategoryCard(categoryId: string) {
    return cy.findByTestId(`curated-suite-category-card-${categoryId}`);
  }

  findEmptyState() {
    return cy.findByTestId('eval-hub-empty-state');
  }

  findEmptyStateBody() {
    return cy.findByTestId('eval-hub-empty-state-body');
  }

  findEmptyStatePrimaryAction() {
    return cy.findByTestId('view-gallery-button');
  }

  findEmptyStateCreateCollectionButton() {
    return cy.findByTestId('empty-state-create-collection-button');
  }

  findEmptyStateImportCollectionButton() {
    return cy.findByTestId('empty-state-import-collection-button');
  }

  findCollectionsEmptyState() {
    return cy.findByTestId('eval-hub-collections-empty-state');
  }

  findCollectionsEmptyStateBody() {
    return cy.findByTestId('eval-hub-collections-empty-state-body');
  }

  findCollectionsEmptyStatePrimaryAction() {
    return cy.findByTestId('collections-empty-state-primary-action');
  }

  findCollectionsEmptyStateCreateButton() {
    return cy.findByTestId('collections-empty-state-create-button');
  }

  findCollectionsEmptyStateImportButton() {
    return cy.findByTestId('collections-empty-state-import-button');
  }

  findEvaluationsTable() {
    return cy.findByTestId('evaluations-table');
  }

  findEvaluationsTableToolbar() {
    return cy.findByTestId('evaluations-table-toolbar');
  }

  findFilterTypeToggle() {
    return cy.findByTestId('filter-type-toggle');
  }

  findFilterTypeOption(type: 'name' | 'evaluation' | 'evaluated' | 'status') {
    return cy.findByTestId(`filter-option-${type}`).find('button');
  }

  findStatusFilterToggle() {
    return cy.findByTestId('filter-status-toggle');
  }

  findStatusFilterOption(status: string) {
    return cy.findByTestId(`filter-status-option-${status}`).find('button');
  }

  findFilterTextField() {
    return cy.findByTestId('filter-toolbar-text-field');
  }

  findUnavailableEmptyState() {
    return cy.findByTestId('evalhub-unavailable-empty-state');
  }

  findEmptyFilterState() {
    return cy.findByTestId('dashboard-empty-table-state');
  }

  findClearFiltersButton() {
    return cy.findByTestId('clear-filters-button');
  }

  findProjectSelector() {
    return cy.findByTestId('eval-hub-project-selector');
  }

  findNoProjectsState() {
    return cy.findByTestId('eval-hub-no-projects');
  }

  findInvalidProjectState() {
    return cy.findByTestId('eval-hub-invalid-project');
  }

  findEvaluationRow(rowIndex: number) {
    return cy.findByTestId(`evaluation-row-${rowIndex}`);
  }

  findEvaluationLink(rowIndex: number) {
    return cy.findByTestId(`evaluation-link-${rowIndex}`);
  }

  findCompareButton() {
    return cy.findByTestId('compare-evaluations-button');
  }

  // PF v6 Checkbox spreads extra props onto <input>, so data-testid is on the <input> directly.
  findEvaluationCheckbox(rowIndex: number) {
    return cy.findByTestId(`evaluation-select-checkbox-${rowIndex}`);
  }

  findStatusCell(rowIndex: number) {
    return this.findEvaluationRow(rowIndex).findByTestId('evaluation-status');
  }

  findStatusLabel(rowIndex: number) {
    return this.findStatusCell(rowIndex).findByTestId('evaluation-status-button');
  }

  clickStatusBadge(rowIndex: number) {
    this.findStatusCell(rowIndex).findByTestId('evaluation-status-button').click();
  }

  findStatusModal() {
    return cy.findByTestId('evaluation-status-modal');
  }

  findStatusModalBadge(state: string) {
    return this.findStatusModal().findByTestId(`status-label-${state}`);
  }

  findFailureSummaryText() {
    return this.findStatusModal().findByTestId('failure-summary-text');
  }

  findFailureSummaryToggle() {
    return this.findStatusModal().findByTestId('failure-summary-toggle');
  }

  findStatusModalBody() {
    return this.findStatusModal().findByTestId('status-modal-body');
  }

  findStatusModalTabContent() {
    return this.findStatusModal().findByTestId('status-modal-tab-content');
  }

  findStatusModalDescription() {
    return this.findStatusModal().findByTestId('status-description');
  }

  findStatusModalBenchmarkNameHeader() {
    return this.findStatusModal().findByTestId('benchmark-name-header');
  }

  findStatusDetailHeader() {
    return cy.findByTestId('status-detail-header');
  }

  findBenchmarkWarning(benchmarkId: string) {
    return cy.findByTestId(`benchmark-warning-${benchmarkId}`);
  }
}

export const evaluationsPage = new EvaluationsPage();
