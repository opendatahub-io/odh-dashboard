import { AUTORAG_CANCELLATION_TIMEOUT_MS } from '../../support/timeouts';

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
  deadline = Date.now() + AUTORAG_CANCELLATION_TIMEOUT_MS,
): Cypress.Chainable<boolean> =>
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
        return cy.wrap(true);
      }
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        // User decision: full environment teardown must still reach project deletion, while
        // shared-project reset treats this unresolved run as an incomplete cleanup.
        Cypress.log({
          name: 'AutoRAG cleanup',
          message: `AutoRAG run ${runId} did not reach a terminal state during cleanup.`,
        });
        return cy.wrap(false);
      }
      // Bounded state polling is used only after an active run is terminated.
      // eslint-disable-next-line cypress/no-unnecessary-waiting
      return cy
        .wait(Math.min(1000, remainingMs))
        .then(() => waitForAutoragPipelineRunTerminal(namespace, runId, deadline));
    });

const terminateAutoragPipelineRun = (
  namespace: string,
  runId: string,
): Cypress.Chainable<boolean> =>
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
        Cypress.log({
          name: 'AutoRAG cleanup',
          message: `AutoRAG run termination returned HTTP ${response.status} for run ${runId}.`,
        });
        return cy.wrap(false);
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
): Cypress.Chainable<boolean> => {
  const cleanup = deleteAutoragPipelineRunRequest(namespace, runId).then((status) => {
    if (status === 400) {
      return terminateAutoragPipelineRun(namespace, runId)
        .then((terminated): Cypress.Chainable<number> => {
          if (!terminated) {
            return cy.wrap(400);
          }
          return deleteAutoragPipelineRunRequest(namespace, runId);
        })
        .then((finalStatus) => {
          if (![200, 204, 404].includes(finalStatus)) {
            Cypress.log({
              name: 'AutoRAG cleanup',
              message: `AutoRAG run cleanup returned HTTP ${finalStatus} for run ${runId}.`,
            });
            return false;
          }
          return true;
        });
    }
    if (![200, 204, 404].includes(status)) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message: `AutoRAG run cleanup returned HTTP ${status} for run ${runId}.`,
      });
      return false;
    }
    return true;
  });
  return cleanup as unknown as Cypress.Chainable<boolean>;
};

export const deleteAutoragPipelineRuns = (
  namespace: string,
  runIds: Iterable<string>,
): Cypress.Chainable<boolean> =>
  Array.from(runIds).reduce<Cypress.Chainable<boolean>>(
    (chain, runId) =>
      chain.then((allCleaned) =>
        deleteAutoragPipelineRun(namespace, runId).then((cleaned) => allCleaned && cleaned),
      ),
    cy.wrap(true),
  );
