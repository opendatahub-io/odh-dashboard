import { AUTORAG_CANCELLATION_TIMEOUT_MS } from '../../support/timeouts';

const AUTORAG_CLEANUP_REQUEST_TIMEOUT_MS = 15_000;
const AUTORAG_MAX_SERVER_ERROR_RETRIES = 3;

type AutoragPipelineRunResponse = Pick<Cypress.Response<unknown>, 'status' | 'body'> & {
  transportError?: string;
};

type AutoragCleanupWindow = Window & {
  AbortController: typeof AbortController;
};

const getTransportError = (response: AutoragPipelineRunResponse): string =>
  response.transportError ?? 'unknown transport error';

const GENERIC_NOT_FOUND_MESSAGE = 'the requested resource could not be found';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const getErrorMessage = (body: unknown): string | undefined => {
  if (!isRecord(body) || !isRecord(body.error)) {
    return undefined;
  }
  return typeof body.error.message === 'string' ? body.error.message : undefined;
};

// The AutoRAG BFF also maps missing DSPA and managed-pipeline discovery failures
// to HTTP 404. Only its generic resource-not-found response proves that this
// owned run is absent; prerequisite failures must keep cleanup incomplete.
const isMissingAutoragRunResponse = (response: AutoragPipelineRunResponse): boolean =>
  response.status === 404 && getErrorMessage(response.body) === GENERIC_NOT_FOUND_MESSAGE;

const isSuccessfulRunDeletionResponse = (response: AutoragPipelineRunResponse): boolean =>
  response.status === 200 || response.status === 204 || isMissingAutoragRunResponse(response);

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

/**
 * Use a caught browser fetch for cleanup so transport failures and request timeouts become
 * response values instead of Cypress command failures. This follows the existing EvalHub
 * cleanup boundary and preserves the browser session used by the BFF.
 */
const requestAutoragCleanupApi = (
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  namespace: string,
): Cypress.Chainable<AutoragPipelineRunResponse> =>
  cy.then(
    { timeout: AUTORAG_CLEANUP_REQUEST_TIMEOUT_MS + 5_000 },
    () =>
      new Cypress.Promise<AutoragPipelineRunResponse>((resolve) => {
        const networkFailure = (error: unknown): AutoragPipelineRunResponse => ({
          status: 0,
          body: undefined,
          transportError: error instanceof Error ? error.message : String(error),
        });
        let appWindow: AutoragCleanupWindow | undefined;
        let timeoutId: number | undefined;
        const clearTimeout = (): void => {
          if (timeoutId !== undefined) {
            try {
              appWindow?.clearTimeout(timeoutId);
            } catch {
              // A stale window must not prevent the cleanup result from being reported.
            }
          }
        };

        try {
          appWindow = (Cypress as unknown as { state: (key: string) => unknown }).state(
            'window',
          ) as AutoragCleanupWindow | undefined;
          const baseUrl = Cypress.config('baseUrl');
          if (!appWindow || !baseUrl) {
            resolve(
              networkFailure(
                new Error('Dashboard window or base URL is unavailable for AutoRAG cleanup.'),
              ),
            );
            return;
          }

          const url = new URL(path, baseUrl);
          url.searchParams.set('namespace', namespace);
          if (appWindow.location.origin !== url.origin) {
            resolve(
              networkFailure(
                new Error(
                  `Dashboard session origin ${appWindow.location.origin} does not match ${url.origin}.`,
                ),
              ),
            );
            return;
          }

          const controller = new appWindow.AbortController();
          timeoutId = appWindow.setTimeout(
            () => controller.abort(),
            AUTORAG_CLEANUP_REQUEST_TIMEOUT_MS,
          );
          appWindow
            .fetch(url.toString(), {
              method,
              credentials: 'same-origin',
              redirect: 'manual',
              headers: { Accept: 'application/json' },
              signal: controller.signal,
            })
            .then(async (response) => {
              const responseText = await response.text();
              let body: unknown = responseText;
              try {
                body = JSON.parse(responseText) as unknown;
              } catch {
                // Preserve text so the caller can classify an unexpected response.
              }
              return { status: response.status, body };
            })
            .catch(networkFailure)
            .then((response) => {
              clearTimeout();
              resolve(response);
            });
        } catch (error) {
          clearTimeout();
          resolve(networkFailure(error));
        }
      }),
  );

const waitForAutoragPipelineRunTerminal = (
  namespace: string,
  runId: string,
  deadline = Date.now() + AUTORAG_CANCELLATION_TIMEOUT_MS,
  serverErrorRetries = 0,
): Cypress.Chainable<boolean> =>
  requestAutoragCleanupApi(
    'GET',
    `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}`,
    namespace,
  ).then((response) => {
    if (isMissingAutoragRunResponse(response)) {
      return cy.wrap(true);
    }
    if (response.status === 0) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message: `AutoRAG run ${runId} could not be verified: ${getTransportError(response)}.`,
      });
      return cy.wrap(false);
    }
    if (response.status === 404) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          `AutoRAG run ${runId} could not be verified because its pipeline prerequisites ` +
          'are unavailable.',
      });
      return cy.wrap(false);
    }
    if (response.status >= 400 && response.status < 500) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          `AutoRAG run ${runId} could not be verified because the cleanup request ` +
          `returned HTTP ${response.status}.`,
      });
      return cy.wrap(false);
    }
    if (response.status >= 300 && response.status < 400) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          `AutoRAG run ${runId} could not be verified because the cleanup request ` +
          `returned unexpected HTTP ${response.status}.`,
      });
      return cy.wrap(false);
    }
    if (response.status < 200 || response.status >= 600) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          `AutoRAG run ${runId} could not be verified because the cleanup request ` +
          `returned unexpected HTTP ${response.status}.`,
      });
      return cy.wrap(false);
    }
    if (isTerminalRunState(getRunState(response.body))) {
      return cy.wrap(true);
    }
    const nextServerErrorRetries = response.status >= 500 ? serverErrorRetries + 1 : 0;
    if (nextServerErrorRetries > AUTORAG_MAX_SERVER_ERROR_RETRIES) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          `AutoRAG run ${runId} could not be verified after ${AUTORAG_MAX_SERVER_ERROR_RETRIES} ` +
          'retries for server errors.',
      });
      return cy.wrap(false);
    }
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      // Full environment teardown must still reach project deletion, while shared-project
      // reset treats this unresolved run as an incomplete cleanup.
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
      .then(() =>
        waitForAutoragPipelineRunTerminal(namespace, runId, deadline, nextServerErrorRetries),
      );
  });

const terminateAutoragPipelineRun = (
  namespace: string,
  runId: string,
): Cypress.Chainable<boolean> =>
  requestAutoragCleanupApi(
    'POST',
    `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}/terminate`,
    namespace,
  ).then((response) => {
    if (isMissingAutoragRunResponse(response)) {
      return cy.wrap(true);
    }
    if (response.status === 0) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message: `AutoRAG run ${runId} termination failed: ${getTransportError(response)}.`,
      });
      return cy.wrap(false);
    }
    if (![200, 204, 400].includes(response.status)) {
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
): Cypress.Chainable<AutoragPipelineRunResponse> =>
  requestAutoragCleanupApi(
    'DELETE',
    `/autorag/api/v1/pipeline-runs/${encodeURIComponent(runId)}`,
    namespace,
  );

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
  const cleanup = deleteAutoragPipelineRunRequest(namespace, runId).then((response) => {
    if (response.status === 400) {
      return terminateAutoragPipelineRun(namespace, runId).then((terminated) => {
        if (!terminated) {
          return false;
        }
        return deleteAutoragPipelineRunRequest(namespace, runId).then((finalResponse) => {
          if (!isSuccessfulRunDeletionResponse(finalResponse)) {
            Cypress.log({
              name: 'AutoRAG cleanup',
              message:
                finalResponse.status === 0
                  ? `AutoRAG run cleanup failed for ${runId}: ${getTransportError(finalResponse)}.`
                  : `AutoRAG run cleanup returned HTTP ${finalResponse.status} for run ${runId}.`,
            });
            return false;
          }
          return true;
        });
      });
    }
    if (!isSuccessfulRunDeletionResponse(response)) {
      Cypress.log({
        name: 'AutoRAG cleanup',
        message:
          response.status === 0
            ? `AutoRAG run cleanup failed for ${runId}: ${getTransportError(response)}.`
            : `AutoRAG run cleanup returned HTTP ${response.status} for run ${runId}.`,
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
