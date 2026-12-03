class EvaluationResultsPage {
  visit(namespace: string, jobId: string) {
    cy.visit(`/evaluation/${namespace}/results/${jobId}`);
    this.waitForLoad();
  }

  private waitForLoad() {
    cy.findByTestId('evaluation-results-content').should('exist');
    // Exclude aria-prohibited-attr: upstream PatternFly v6 bug on pf-v6-c-icon spans
    cy.testA11y({
      axeOptions: { rules: { 'aria-prohibited-attr': { enabled: false } } },
    });
  }

  findTitle() {
    return cy.findByTestId('evaluation-results-title');
  }

  findRunsBreadcrumb() {
    return cy.findByTestId('runs-breadcrumb-link');
  }

  findScoreValue() {
    return cy.findByTestId('evaluation-score-value');
  }

  findCollectionResultSummary() {
    return cy.findByTestId('collection-result-summary');
  }

  findCollectionThresholdCount() {
    return cy.findByTestId('collection-threshold-count');
  }

  findCollectionCategoryCount(category: string) {
    return cy.findByTestId(`collection-category-count-${category}`);
  }

  findCollectionCategoryTab(category: string) {
    return cy.findByTestId(`collection-category-tab-${category}`);
  }

  findReviewResultsLink() {
    return cy.findByTestId('review-benchmark-results');
  }

  findSingleBenchmarkSummary() {
    return cy.findByTestId('single-benchmark-result-summary');
  }

  findSingleBenchmarkPrimaryMetric() {
    return cy.findByTestId('single-benchmark-primary-metric');
  }

  findSingleBenchmarkThreshold() {
    return cy.findByTestId('single-benchmark-threshold');
  }

  findSingleBenchmarkPassLabel(benchmarkId: string, index: number) {
    return cy.findByTestId(`single-benchmark-pass-label-${benchmarkId}-${index}`);
  }

  findMetadata() {
    return cy.findByTestId('evaluation-metadata');
  }

  findViewLogButton() {
    return cy.findByTestId('view-log-button');
  }

  findEventLogModal() {
    return cy.findByTestId('evaluation-event-log-modal');
  }

  findLogTruncationNotice() {
    return cy.findByText('Log download truncated');
  }

  findDownloadLogsButton() {
    return cy.findByTestId('download-logs-button');
  }

  findBenchmarkLogSelector() {
    return cy.findByTestId('benchmark-log-selector');
  }

  findBenchmarkLogOption(name: string) {
    return cy.findByTestId(`benchmark-log-option-${name}`);
  }

  findBenchmarksGrid() {
    return cy.findByTestId('benchmarks-grid');
  }

  findBenchmarkCard(benchmarkId: string, index: number) {
    return cy.findByTestId(`benchmark-result-card-${benchmarkId}-${index}`);
  }

  findBenchmarkScore(benchmarkId: string, index: number) {
    return cy.findByTestId(`benchmark-score-${benchmarkId}-${index}`);
  }

  findBenchmarkThreshold(benchmarkId: string, index: number) {
    return cy.findByTestId(`benchmark-threshold-${benchmarkId}-${index}`);
  }

  findBenchmarkPassLabel(benchmarkId: string, index: number) {
    return cy.findByTestId(`benchmark-pass-label-${benchmarkId}-${index}`);
  }

  findViewMoreButton() {
    return cy.findByTestId('view-more-benchmarks');
  }

  findBenchmarkDetails(benchmarkId: string, benchmarkIndex: number) {
    return cy.findByTestId(`benchmark-details-${benchmarkId}-${benchmarkIndex}`);
  }

  findBenchmarkDetailsInfo() {
    return cy.findByTestId('benchmark-details-info');
  }

  findCollectionBenchmarkSummary() {
    return cy.findByTestId('collection-benchmark-result-summary');
  }

  findCollectionBenchmarkCategory() {
    return cy.findByTestId('collection-benchmark-category');
  }

  findBenchmarkTitle() {
    return cy.findByTestId('benchmark-title');
  }

  findCollectionBenchmarkPrimaryMetric() {
    return cy.findByTestId('collection-benchmark-primary-metric');
  }

  findSelectedBenchmarkScore() {
    return cy.findByTestId('selected-benchmark-score');
  }

  findCollectionBenchmarkThreshold() {
    return cy.findByTestId('collection-benchmark-threshold');
  }

  findGuideLLMMetricsSummary() {
    return cy.findByTestId('guidellm-metrics-summary');
  }

  findGuideLLMMetric(metric: string) {
    return cy.findByTestId(`guidellm-metric-${metric}`);
  }

  findPrimaryAppContainer() {
    return cy.get('#primary-app-container');
  }
}

export const evaluationResultsPage = new EvaluationResultsPage();
