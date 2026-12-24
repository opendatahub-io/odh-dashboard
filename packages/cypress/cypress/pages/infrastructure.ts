import { appChrome } from './appChrome';

class InfrastructurePage {
  visit(wait = true) {
    cy.visitWithLogin('/observe-and-monitor/infrastructure');
    if (wait) {
      this.wait();
    }
  }

  findNavItem() {
    return appChrome.findNavItem({ name: 'Infrastructure', rootSection: 'Observe & monitor' });
  }

  findTabs() {
    return cy.findByTestId('infrastructure-tabs');
  }

  findUtilizationTab() {
    return cy.findByTestId('infrastructure-tab-utilization');
  }

  findQuotaUsageTab() {
    return cy.findByTestId('infrastructure-tab-quota-usage');
  }

  findWorkloadsTab() {
    return cy.findByTestId('infrastructure-tab-workloads');
  }

  findAdmissionsTab() {
    return cy.findByTestId('workload-overview-tab-admissions');
  }

  findAdmissionTimeWindow() {
    return cy.findByTestId('admission-time-window');
  }

  selectAdmissionTimeWindow(timeWindow: '1h' | '24h' | '7d' | '30d') {
    this.findAdmissionTimeWindow().click();
    cy.findByTestId(timeWindow).click();
    return this;
  }

  findAdmissionMetricCharts() {
    return cy.findByTestId('admission-metric-charts');
  }

  findAdmissionMetricValue(metricId: string) {
    return cy.findByTestId(`admission-metric-value-${metricId}`);
  }

  findAdmissionRateMetric() {
    return this.findAdmissionMetricValue('admission-rate');
  }

  findAdmissionLeadTimeMetric() {
    return this.findAdmissionMetricValue('admission-lead-time');
  }

  findWaitingWorkloadsMetric() {
    return this.findAdmissionMetricValue('waiting-workloads');
  }

  findActiveWorkloadsMetric() {
    return this.findAdmissionMetricValue('active-workloads');
  }

  findAdmissionMetricChartLoading(metricId: string) {
    return cy.findByTestId(`admission-metric-chart-loading-${metricId}`);
  }

  findAdmissionMetricValueLoading(metricId: string) {
    return cy.findByTestId(`admission-metric-value-loading-${metricId}`);
  }

  findAdmissionMetricsError() {
    return cy.findByTestId('admission-metrics-error');
  }

  findWorkloadsSection() {
    return cy.findByTestId('infrastructure-workloads');
  }

  findWorkloadsCard() {
    return cy.findByTestId('infrastructure-workloads-card');
  }

  findWorkloadsTable() {
    return cy.findByTestId('infrastructure-workloads-table');
  }

  scrollToWorkloadsCard() {
    this.findWorkloadsCard().scrollIntoView();
    return this;
  }

  findWorkloadOverview() {
    return cy.findByTestId('workload-overview');
  }

  findWorkloadCount(bucket: string) {
    return cy.findByTestId(`workload-count-${bucket}`);
  }

  findViewInTableButton() {
    return cy.findByRole('button', { name: 'View in table' });
  }

  findWorkloadsTableSection() {
    return cy.findByTestId('infrastructure-workloads-table-section');
  }

  findWorkloadRow(name: string, options?: Cypress.Timeoutable) {
    return cy.findByTestId(`infrastructure-workload-row-${name}`, options);
  }

  findWorkloadQueuePosition(name: string, options?: Cypress.Timeoutable) {
    return cy.findByTestId(`infrastructure-workload-queue-position-${name}`, options);
  }

  findWorkloadPriorityClass(name: string, options?: Cypress.Timeoutable) {
    return cy.findByTestId(`infrastructure-workload-priority-class-${name}`, options);
  }

  findWorkloadsStatusFilter() {
    return cy.findByTestId('infrastructure-workloads-status-filter');
  }

  selectWorkloadsFilterType(filterType: string) {
    cy.findByTestId('infrastructure-workloads-filter-type').click();
    cy.findByTestId(`infrastructure-workloads-filter-option-${filterType}`).click();
    return this;
  }

  findWorkloadsStatusOption(status: string) {
    return cy.findByTestId(`infrastructure-workloads-status-option-${status}`);
  }

  selectWorkloadsStatus(status: string) {
    this.findWorkloadsStatusFilter().click();
    this.findWorkloadsStatusOption(status).click();
    return this;
  }

  findWorkloadWorkbenchStatus(name: string, options?: Cypress.Timeoutable) {
    return this.findWorkloadRow(name, options).findByTestId('notebook-status-text');
  }

  findWorkloadTrainingStatus(name: string, options?: Cypress.Timeoutable) {
    return this.findWorkloadRow(name, options).findByTestId('training-job-status');
  }

  findWorkloadRayStatus(name: string, options?: Cypress.Timeoutable) {
    return this.findWorkloadRow(name, options).findByTestId('ray-job-status');
  }

  findWorkloadInferenceStatus(name: string, options?: Cypress.Timeoutable) {
    return this.findWorkloadRow(name, options).findByTestId('model-status-text');
  }

  findWorkloadsEmptyState() {
    return cy.findByTestId('infrastructure-workloads-empty');
  }

  findWorkloadsError() {
    return cy.findByTestId('infrastructure-workloads-error');
  }

  findWorkloadsPartialFailure() {
    return cy.findByTestId('infrastructure-workloads-partial-error');
  }

  findWorkloadsPartialFailureCloseButton() {
    return cy.findByTestId('infrastructure-workloads-partial-error-close');
  }

  findWorkloadsRefreshButton() {
    return cy.findByTestId('infrastructure-workloads-refresh').findByRole('button', {
      name: 'Refresh',
    });
  }

  findWorkbenchStatusModal() {
    return cy.findByTestId('notebook-status-modal');
  }

  findWorkbenchStatusResourcesTab() {
    return this.findWorkbenchStatusModal().findByTestId('expand-resources');
  }

  findWorkbenchStatusClusterQueueSection() {
    return this.findWorkbenchStatusModal().findByTestId('cluster-queue-section');
  }

  findWorkbenchStatusQueueValue() {
    return this.findWorkbenchStatusModal().findByTestId('queue-value');
  }

  findTrainingJobStatusModal() {
    return cy.findByTestId('training-job-status-modal');
  }

  findRayJobStatusModal() {
    return cy.findByTestId('ray-job-status-modal');
  }

  findDeploymentStatusModal() {
    return cy.findByTestId('deployment-status-modal');
  }

  findProjectSelectorToggle() {
    return cy.findByTestId('project-selector-toggle');
  }

  selectProjectByName(name: string) {
    appChrome.findWorkingProjectSelector().click();
    appChrome.findProjectSelectorDialog().then(($dialog) => {
      const projectHref = `/projects/${encodeURIComponent(name)}`;
      if ($dialog.find(`a[href="${projectHref}"]`).length > 0) {
        appChrome.findProjectSelectorDialog().findByTestId('modal-cancel-button').click();
        return;
      }

      appChrome.findWorkingProjectOption(name).click();
      appChrome.findWorkingProjectSubmitButton().click();
    });
    appChrome.findProjectSelectorDialog().should('not.exist');
    cy.location('pathname').should('eq', '/observe-and-monitor/infrastructure');
  }

  switchToQuotaUsageTab() {
    this.findQuotaUsageTab().click();
    return this;
  }

  switchToWorkloadsTab() {
    this.findWorkloadsTab().click();
    return this;
  }

  shouldNotFoundPage() {
    return cy.findByTestId('not-found-page').should('exist');
  }

  shouldHavePageTitle() {
    return cy.findByTestId('app-page-title').should('have.text', 'Infrastructure');
  }

  findPageSubtitle() {
    return cy.findByTestId('app-page-description');
  }

  findClusterSection() {
    return cy.findByTestId('infrastructure-cluster-section');
  }

  findClusterMetricsError() {
    return cy.findByTestId('cluster-metrics-error');
  }

  findHardwareUsageSection() {
    return cy.findByTestId('infrastructure-hardware-usage-section');
  }

  findHardwareUsageError() {
    return cy.findByTestId('hardware-usage-error');
  }

  findQuotaUsageSection() {
    return cy.findByTestId('infrastructure-quota-usage-section');
  }

  findTotalAcceleratorsCard() {
    return cy.findByTestId('cluster-card-total-accelerators');
  }

  findComputeUtilizationCard() {
    return cy.findByTestId('cluster-card-compute-utilization');
  }

  findMemoryUtilizationCard() {
    return cy.findByTestId('cluster-card-memory-utilization');
  }

  findRefreshBadge() {
    return cy.findByTestId('infrastructure-refresh-badge');
  }

  findQuotaRefreshBadge() {
    return cy.findByTestId('quota-usage-refresh-badge');
  }

  findHardwareUsageEmpty() {
    return cy.findByTestId('hardware-usage-empty');
  }

  findBorrowingSection() {
    return cy.findByTestId('infrastructure-borrowing-section');
  }

  findBorrowingChart() {
    return cy.findByTestId('borrowing-chart-has-data');
  }

  findBorrowingEmptyState() {
    return cy.findByTestId('borrowing-empty-state');
  }

  findBorrowingError() {
    return cy.findByTestId('borrowing-error');
  }

  findBorrowingChartOrEmptyState() {
    return cy.get(
      '[data-testid="borrowing-chart-has-data"], [data-testid="borrowing-empty-state"]',
    );
  }

  shouldHaveBorrowingChartOrEmptyState() {
    this.findBorrowingChartOrEmptyState().should('exist');
    return this;
  }

  findCohortSelect() {
    return cy.findByTestId('borrowing-cohort-select');
  }

  findCqNameFilter() {
    return cy.findByTestId('borrowing-cq-filter');
  }

  findCountLabel() {
    return cy.findByTestId('borrowing-count-label');
  }

  findQuotaUsageDescription() {
    return cy.findByTestId('infrastructure-quota-usage-description');
  }

  findQuotaUsageEmptyState() {
    return cy.findByTestId('quota-usage-empty');
  }

  findQuotaUsageTreeNode(name: string) {
    return this.findQuotaUsageSection().findByTestId(`gpuaas-quota-usage-tree-node-${name}`);
  }

  findQuotaUsageBreadcrumb() {
    return cy.findByTestId('quota-usage-breadcrumb');
  }

  findQuotaUsageBreadcrumbSegment(segment: string) {
    return cy.findByTestId(`quota-usage-breadcrumb-${segment}`);
  }

  findQuotaUsageDetailTitle() {
    return cy.findByTestId('quota-usage-detail-title');
  }

  findQuotaUsageDetailNoData() {
    return cy.findByTestId('quota-usage-detail-no-data');
  }

  findQuotaUsageUnassignedDescription() {
    return cy.findByTestId('quota-usage-unassigned-description');
  }

  findQuotaUsageDetailTypeLabel() {
    return cy.findByTestId('quota-usage-detail-type-label');
  }

  findQuotaUsageNavSearch() {
    return cy.findByTestId('quota-usage-nav-search');
  }

  findQuotaUsageNavSearchEmpty() {
    return cy.findByTestId('quota-usage-nav-search-empty');
  }

  findQuotaUsageNavSearchOrEmptyState(timeout = 60000) {
    return cy.get(
      '[data-testid="quota-usage-nav-search"], [data-testid="quota-usage-section"], [data-testid="quota-usage-empty"], [data-testid="quota-usage-error"]',
      { timeout },
    );
  }

  shouldHaveQuotaUsageNavSearchOrEmptyState() {
    this.findQuotaUsageSection().should('be.visible');
    this.findQuotaUsageNavSearchOrEmptyState().should('exist');
    return this;
  }

  findQuotaUsageCollapseAll() {
    return cy.findByTestId('quota-usage-collapse-all');
  }

  findQuotaUsageExpandAll() {
    return cy.findByTestId('quota-usage-expand-all');
  }

  findQuotaUsageWorkloadsSection() {
    return cy.findByTestId('quota-usage-workloads-section');
  }

  findClusterQueueWorkloadsTable() {
    return cy.findByTestId('cluster-queue-workloads-table');
  }

  findClusterQueueWorkloadsEmptyState() {
    return cy.findByTestId('cluster-queue-workloads-empty-state');
  }

  findClusterQueueWorkloadsLoading() {
    return cy.findByTestId('cluster-queue-workloads-loading');
  }

  findClusterQueueWorkloadsError() {
    return cy.findByTestId('cluster-queue-workloads-error');
  }

  findClusterQueueWorkloadRow(namespace: string, name: string) {
    return cy.findByTestId(`cluster-queue-workload-row-${namespace}-${name}`);
  }

  findClusterQueueWorkloadsNameFilter() {
    return cy.findByTestId('cluster-queue-workloads-name-filter');
  }

  findClusterQueueWorkloadsStatusFilter() {
    return cy.findByTestId('cluster-queue-workloads-status-filter');
  }

  findQuotaUsageSummarySection() {
    return cy.findByTestId('quota-usage-summary-section');
  }

  findQuotaUsageDetailPartialError() {
    return cy.findByTestId('quota-usage-detail-partial-error');
  }

  findQuotaUsageSummaryWorkloads() {
    return cy.findByTestId('quota-usage-summary-workloads');
  }

  findQuotaUsageSummaryCapacity() {
    return cy.findByTestId('quota-usage-summary-capacity');
  }

  findQuotaUsageSummaryCompute() {
    return cy.findByTestId('quota-usage-summary-compute');
  }

  findQuotaUsageSummaryMemory() {
    return cy.findByTestId('quota-usage-summary-memory');
  }

  findQuotaUsageSummaryCapacityOverQuota() {
    return cy.findByTestId('quota-usage-summary-capacity-over-quota');
  }

  findQuotaUsageSummaryComputeOverQuota() {
    return cy.findByTestId('quota-usage-summary-compute-over-quota');
  }

  findQuotaUsageSummaryMemoryOverQuota() {
    return cy.findByTestId('quota-usage-summary-memory-over-quota');
  }

  findQuotaUsageBorrowingLink() {
    return cy.findByTestId('quota-usage-borrowing-link');
  }

  findQuotaUsageBorrowingEnabledBadge() {
    return cy.findByTestId('quota-usage-borrowing-enabled-badge');
  }

  findQuotaUsageBorrowingClusterQueueList() {
    return cy.findByTestId('quota-usage-borrowing-cluster-queue-list');
  }

  findQuotaUsageBorrowingClusterQueueLink(clusterQueueName: string) {
    return cy.findByTestId(`quota-usage-borrowing-cluster-queue-link-${clusterQueueName}`);
  }

  findQuotaUsageAcceleratorTableSection() {
    return cy.findByTestId('quota-usage-accelerator-table-section');
  }

  findQuotaUsageAcceleratorTableSearch() {
    return cy.findByTestId('quota-usage-accelerator-table-search');
  }

  findQuotaUsageAcceleratorRow(model: string) {
    const modelId = model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return cy.findByTestId(`quota-usage-accelerator-row-${modelId}`);
  }

  findQuotaUsageMeterCapacity(model: string) {
    const modelId = model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return cy.findByTestId(`quota-usage-meter-capacity-${modelId}`);
  }

  findQuotaUsageMeterCompute(model: string) {
    const modelId = model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return cy.findByTestId(`quota-usage-meter-compute-${modelId}`);
  }

  findQuotaUsageMeterMemory(model: string) {
    const modelId = model.toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return cy.findByTestId(`quota-usage-meter-memory-${modelId}`);
  }

  findQuotaUsageViewKueueProjectsLink() {
    return cy.findByTestId('quota-usage-view-kueue-projects');
  }

  findInfrastructureKueueHelpLink() {
    return cy.findByTestId('infrastructure-kueue-help-link');
  }

  findViewNonKueueManagedProjectsLink() {
    return cy.findByTestId('view-non-kueue-managed-projects-link');
  }

  findNonKueueManagedProjectsModal() {
    return cy.findByTestId('non-kueue-managed-projects-modal');
  }

  findNonKueueManagedProjectsTable() {
    return cy.findByTestId('non-kueue-managed-projects-table');
  }

  findNonKueueManagedProjectsRow(projectName: string) {
    return cy.findByTestId(`non-kueue-managed-projects-row-${projectName}`);
  }

  findNonKueueManagedProjectsSearch() {
    return cy.findByTestId('non-kueue-managed-projects-search').find('input');
  }

  findNonKueueManagedProjectsCloseButton() {
    return cy.findByTestId('non-kueue-managed-projects-close-button');
  }

  findKueueProjectsModal() {
    return cy.findByTestId('kueue-projects-modal');
  }

  findKueueProjectsRow(projectName: string) {
    return cy.findByTestId(`kueue-projects-row-${projectName}`);
  }

  findKueueProjectsRowStatusLabel(projectName: string) {
    return this.findKueueProjectsRow(projectName).findByTestId('kueue-managed-status-label');
  }

  findKueueProjectsCloseButton() {
    return cy.findByTestId('kueue-projects-close-button');
  }

  findOpenPopover() {
    return cy.findByRole('dialog');
  }

  private wait() {
    cy.findByTestId('infrastructure-tab-utilization').should('exist');
    this.shouldHavePageTitle();
    cy.testA11y();
  }
}

export const infrastructurePage = new InfrastructurePage();
