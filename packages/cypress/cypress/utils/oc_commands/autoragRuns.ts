const getRunState = (body: unknown): string | undefined => {
  if (typeof body !== 'object' || body === null || !('data' in body)) {
    return undefined;
  }
  const { data } = body;
  if (typeof data !== 'object' || data === null || !('state' in data)) {
    return undefined;
  }
  return typeof data.state === 'string' ? data.state.toUpperCase() : undefined;
};

const isTerminalRunState = (state?: string): boolean =>
  state === 'SUCCEEDED' || state === 'FAILED' || state === 'CANCELED' || state === 'CANCELLED';

const waitForAutoragPipelineRunTerminal = (
  namespace: string,
  runId: string,
  attempt = 0,
): Cypress.Chainable<void> =>
  cy
    .request({
      method: 'GET',
      url: `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}`,
      qs: { namespace },
      failOnStatusCode: false,
      log: false,
    })
    .then((response) => {
      if (response.status === 404 || isTerminalRunState(getRunState(response.body))) {
        return cy.wrap(undefined as void);
      }
      if (attempt >= 60) {
        // User decision: a failed run cleanup must not prevent project deletion.
        cy.log(`AutoRAG run ${runId} did not reach a terminal state during cleanup.`);
        return cy.wrap(undefined as void);
      }
      // Bounded state polling is used only after an active run is terminated.
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      return cy
        .wait(1000)
        .then(() => waitForAutoragPipelineRunTerminal(namespace, runId, attempt + 1));
    });

const terminateAutoragPipelineRun = (namespace: string, runId: string): Cypress.Chainable<void> =>
  cy
    .request({
      method: 'POST',
      url: `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}/terminate`,
      qs: { namespace },
      failOnStatusCode: false,
      log: false,
    })
    .then((response) => {
      if (![200, 204, 400, 404].includes(response.status)) {
        cy.log(`AutoRAG run termination returned HTTP ${response.status} for run ${runId}.`);
        return cy.wrap(undefined as void);
      }
      return waitForAutoragPipelineRunTerminal(namespace, runId);
    });

const deleteAutoragPipelineRunRequest = (
  namespace: string,
  runId: string,
): Cypress.Chainable<number> =>
  cy
    .request({
      method: 'DELETE',
      url: `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}`,
      qs: { namespace },
      failOnStatusCode: false,
      log: false,
    })
    .then((response) => response.status);

/**
 * Delete a pipeline run created by the AutoRAG E2E suite.
 *
 * Run deletion is intentionally kept in an OC/API utility rather than inline
 * in specs so shared-project suites can reset run history without coupling
 * page state to cleanup.
 */
export const deleteAutoragPipelineRun = (
  namespace: string,
  runId: string,
): Cypress.Chainable<void> => {
  const cleanup = deleteAutoragPipelineRunRequest(namespace, runId).then((status) => {
    if (status === 400) {
      return terminateAutoragPipelineRun(namespace, runId)
        .then(() => deleteAutoragPipelineRunRequest(namespace, runId))
        .then((finalStatus) => {
          if (![200, 204, 404].includes(finalStatus)) {
            cy.log(`AutoRAG run cleanup returned HTTP ${finalStatus} for run ${runId}.`);
          }
          return undefined as void;
        });
    }
    if (![200, 204, 404].includes(status)) {
      cy.log(`AutoRAG run cleanup returned HTTP ${status} for run ${runId}.`);
    }
    return undefined as void;
  });
  return cleanup as unknown as Cypress.Chainable<void>;
};

export const deleteAutoragPipelineRuns = (
  namespace: string,
  runIds: Iterable<string>,
): Cypress.Chainable<void> =>
  Array.from(runIds).reduce<Cypress.Chainable<void>>(
    (chain, runId) => chain.then(() => deleteAutoragPipelineRun(namespace, runId)),
    cy.wrap(undefined as void),
  );
