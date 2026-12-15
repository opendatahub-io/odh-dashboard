class AutoragResultsPage {
  findStopRunButton() {
    return cy.findByTestId('stop-run-button');
  }

  findRetryRunButton() {
    return cy.findByTestId('retry-run-button');
  }

  findRunDetailsButton() {
    return cy.findByTestId('run-details-button');
  }

  findRunInProgressMessage(timeout?: number) {
    return cy.findByTestId('autorag-run-in-progress', timeout ? { timeout } : undefined);
  }

  findRunStatusLabel(timeout?: number) {
    return cy.findByTestId('run-status-label', timeout ? { timeout } : undefined);
  }

  // Leaderboard
  findLeaderboardTable() {
    return cy.findByTestId('leaderboard-table');
  }

  findLeaderboardLoading() {
    return cy.findByTestId('leaderboard-loading');
  }

  findLeaderboardEmpty() {
    return cy.findByTestId('leaderboard-empty');
  }

  findManageColumnsButton() {
    return cy.findByTestId('manage-columns-button');
  }

  findManageColumnsModal() {
    return cy.findByTestId('manage-columns-modal');
  }

  findVisibleManageColumnsModal() {
    return cy.get('body').find('[data-testid="manage-columns-modal"]:visible');
  }

  findManageColumnsCancelButton() {
    return this.findManageColumnsModal().findByRole('button', { name: 'Cancel' });
  }

  findManageColumnsSaveButton() {
    return this.findManageColumnsModal().findByRole('button', { name: 'Save' });
  }

  findManageColumnsResetButton() {
    return cy.findByTestId('manage-columns-reset');
  }

  findManageColumnsPreset(label: string) {
    return cy.findByTestId(`organize-by-option-${label}`);
  }

  findOptimizationMetricsPreset() {
    return cy.findByTestId('organize-by-option-Optimization metrics');
  }

  findManageColumnsPresetToggle() {
    return cy.findByTestId('organize-by-toggle');
  }

  findColumnCheckbox(columnKey: string) {
    return cy.findByTestId(`column-check-${columnKey}`);
  }

  findColumnCheckboxIfPresent(columnKey: string) {
    return this.findManageColumnsModal().then(($modal) =>
      $modal.find(`[data-testid="column-check-${columnKey}"]`),
    );
  }

  findLeaderboardHeader(testId: string) {
    return cy.findByTestId(testId);
  }

  findLeaderboardHeaderIds() {
    return this.findLeaderboardTable()
      .find('thead [data-testid]')
      .then(($headers) =>
        $headers
          .toArray()
          .map((header) => header.getAttribute('data-testid'))
          .filter((testId): testId is string => Boolean(testId)),
      );
  }

  findTopRankLabel() {
    return cy.findByTestId('top-rank-label');
  }

  findLeaderboardRow(rank: number) {
    return cy.findByTestId(`leaderboard-row-${rank}`);
  }

  findUnrankedLeaderboardRows() {
    // Query the existing table synchronously so an all-ranked leaderboard yields an empty
    // collection instead of Cypress retrying and failing before the caller can inspect it.
    // Return the collection directly; cy.wrap treats an empty jQuery collection as a missing
    // element and retries until the command times out.
    return this.findLeaderboardTable().then(($table) =>
      $table.find('[data-testid^="leaderboard-row-unranked-"]'),
    );
  }

  findFirstUnrankedLeaderboardRow() {
    return this.findLeaderboardTable().find('[data-testid^="leaderboard-row-unranked-"]').first();
  }

  findFirstUnrankedLeaderboardRankCell() {
    return this.findFirstUnrankedLeaderboardRow().find('[data-testid^="rank-unranked-"]').first();
  }

  findLeaderboardRankCell(rank: number | string) {
    return cy.findByTestId(`rank-${typeof rank === 'number' ? rank : `unranked-${rank}`}`);
  }

  findPatternLink(rank: number) {
    return cy.findByTestId(`pattern-link-${rank}`);
  }

  // Run details drawer
  findRunDetailsDrawerPanel() {
    return cy.findByTestId('run-details-drawer-panel');
  }

  findRunDetailsDrawerClose() {
    return cy.findByTestId('run-details-drawer-close');
  }

  // Stop run modal
  findStopRunModal() {
    return cy.findByTestId('stop-run-modal');
  }

  findConfirmStopRunButton() {
    return cy.findByTestId('confirm-stop-run-button');
  }

  // Pattern details modal
  findPatternDetailsModal() {
    return cy.findByTestId('pattern-details-modal');
  }

  findPatternDetailsModalCloseButton() {
    return cy.findByTestId('pattern-details-close');
  }

  findPatternSelectorDropdown() {
    return cy.findByTestId('pattern-selector-dropdown');
  }

  findPatternOption(patternName: string) {
    return cy.findByTestId(`pattern-option-${patternName}`);
  }

  findPatternDetailsDownload() {
    return cy.findByTestId('pattern-details-download');
  }

  findPatternDetailsActionsToggle() {
    return cy.findByTestId('pattern-details-actions-toggle');
  }

  findPatternDetailsAction(action: 'try-pattern' | 'view-code' | 'run-indexing-pipeline') {
    return cy.findByTestId(`pattern-details-${action}`);
  }

  findPatternDetailsActionIfPresent(action: 'try-pattern' | 'view-code' | 'run-indexing-pipeline') {
    return this.findPatternDetailsModal().then(($modal) =>
      $modal.find(`[data-testid="pattern-details-${action}"]`),
    );
  }

  findPatternSelectorIfPresent() {
    return this.findPatternDetailsModal().then(($modal) =>
      $modal.find('[data-testid="pattern-selector-dropdown"]'),
    );
  }

  findDifferentPatternOptionIfPresent(currentPattern: string) {
    return this.findPatternDetailsModal().then(($modal) =>
      $modal
        .find('[data-testid^="pattern-option-"]')
        .filter((_, option) => option.textContent.trim() !== currentPattern.trim())
        .first(),
    );
  }

  findComparisonToggle() {
    return cy.findByTestId('compare-patterns-toggle');
  }

  findComparisonSelectModal() {
    return cy.findByTestId('pattern-comparison-select-modal');
  }

  findComparisonPatternRow(index: number) {
    return cy.findByTestId(`comparison-pattern-row-${index}`);
  }

  findComparePatternConfirm() {
    return cy.findByTestId('compare-pattern-confirm');
  }

  findSampleQaEntry(questionId: string) {
    return cy.findByTestId(`qa-entry-${questionId}`);
  }

  findSampleQaError() {
    return cy.findByTestId('sample-qa-error-state');
  }

  findStarterKitDownloadButton() {
    return cy.findByTestId('starter-kit-download-button');
  }

  findStarterKitDownloadButtonIfPresent() {
    return cy
      .get('body')
      .then(($body) => $body.find('[data-testid="starter-kit-download-button"]'));
  }

  findStarterKitDownloadError() {
    return cy.findByText('Starter kit download failed');
  }

  findPlaygroundDrawerPanel() {
    return cy.findByTestId('playground-drawer-panel');
  }

  findPlaygroundDrawerClose() {
    return cy.findByTestId('playground-drawer-close');
  }

  findRunIndexingPipelineModal() {
    return cy.findByTestId('run-indexing-pipeline-modal');
  }

  findConfirmRunIndexingPipelineButton() {
    return cy.findByTestId('confirm-run-indexing-pipeline-button');
  }

  findCancelRunIndexingPipelineButton() {
    return this.findRunIndexingPipelineModal().findByRole('button', { name: 'Cancel' });
  }

  findShowDetailsButton() {
    return cy.findByTestId('show-details');
  }

  findShowDetailsButtonIfPresent() {
    return cy.get('body').then(($body) => $body.find('[data-testid="show-details"]'));
  }

  findHideDetailsButton() {
    return cy.findByTestId('hide-details');
  }

  findHideDetailsButtonIfPresent() {
    return cy.get('body').then(($body) => $body.find('[data-testid="hide-details"]'));
  }

  findStepDetailsDrawerPanel() {
    return cy.findByTestId('step-details-drawer-panel');
  }

  findStepDetailsPanel() {
    return cy.findByTestId('step-details-panel');
  }

  findStepFailedAlert() {
    return cy.findByTestId('step-failed-alert');
  }

  findStepFailedViewLogs() {
    return cy.findByTestId('step-failed-view-logs');
  }

  findStepNotAttemptedAlert() {
    return cy.findByTestId('step-not-attempted-alert');
  }

  findSaveNotebookToggle() {
    return cy.findByTestId('pattern-details-save-notebook-toggle');
  }

  findSaveIndexingNotebook() {
    return cy.findByTestId('pattern-details-save-indexing-notebook');
  }

  findSaveInferenceNotebook() {
    return cy.findByTestId('pattern-details-save-inference-notebook');
  }

  // Pattern details tabs
  findPatternDetailsTab(tabKey: string) {
    return cy.findByTestId(`tab-${tabKey}`);
  }

  findPatternDetailsTabIfPresent(tabKey: string) {
    return this.findPatternDetailsModal().then(($modal) =>
      $modal.find(`[data-testid="tab-${tabKey}"]`),
    );
  }

  findPatternDetailsContent() {
    return cy.findByTestId('pattern-details-content');
  }

  // Runs table (experiments page)
  findRunsTable() {
    return cy.findByTestId('autorag-runs-table');
  }

  findRunLink(runId: string) {
    return cy.findByTestId(`run-name-${runId}`);
  }

  findRunActionsToggle(runId: string) {
    return cy
      .findByTestId(`run-name-${runId}`)
      .closest('tr')
      .findByRole('button', { name: 'Kebab toggle' });
  }

  findStopRunAction() {
    return cy.findByTestId('stop-run-action');
  }

  findRetryRunAction() {
    return cy.findByTestId('retry-run-action');
  }

  findReconfigureButton() {
    return cy.findByTestId('reconfigure-run-button');
  }

  findReconfigureRunAction() {
    return cy.findByTestId('reconfigure-run-action');
  }

  findCIScoresChart() {
    return cy.findByTestId('ci-scores-chart');
  }

  findCIScoresLegend() {
    return cy.findByTestId('ci-legend');
  }

  // Leaderboard row actions
  findLeaderboardActions(rank: number) {
    return cy.findByTestId(`leaderboard-actions-${rank}`);
  }

  findLeaderboardActionsToggle(rank: number | string) {
    return cy.findByTestId(`leaderboard-actions-toggle-${rank}`);
  }
}

export const autoragResultsPage = new AutoragResultsPage();
