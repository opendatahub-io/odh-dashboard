const TERMINAL_RUN_STATES = new Set(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED', 'SKIPPED']);
const STOP_TIMEOUT_MS = 120000;

/** Stop a run and confirm its terminal state before another run or destructive cleanup. */
export const stopAutomlRun = (projectName: string, runId: string): Cypress.Chainable<boolean> =>
  cy.window({ log: false }).then({ timeout: STOP_TIMEOUT_MS + 30000 }, async (win) => {
    const url = `/automl/api/v1/pipeline-runs/${encodeURIComponent(
      runId,
    )}?namespace=${encodeURIComponent(projectName)}`;
    const deadline = Date.now() + STOP_TIMEOUT_MS;
    let terminationRequested = false;

    try {
      do {
        const response = await win.fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!response.ok) {
          if ([404, 429].includes(response.status) || response.status >= 500) {
            await new Promise<void>((resolve) => {
              win.setTimeout(resolve, 2000);
            });
            continue;
          }
          return false;
        }
        const body: { data?: { state?: string } } = await response.json();
        const state = body.data?.state;
        if (TERMINAL_RUN_STATES.has(state ?? '')) {
          return true;
        }
        if (!state) {
          return false;
        }
        if (!terminationRequested && state !== 'CANCELING') {
          const termination = await win.fetch(
            `/automl/api/v1/pipeline-runs/${encodeURIComponent(
              runId,
            )}/terminate?namespace=${encodeURIComponent(projectName)}`,
            { method: 'POST', signal: AbortSignal.timeout(10000) },
          );
          // The BFF returns 400 for an invalid run state; the pipeline may finish
          // between the read and terminate requests. Confirm its state again.
          if (
            !termination.ok &&
            ![400, 409, 429].includes(termination.status) &&
            termination.status < 500
          ) {
            return false;
          }
          terminationRequested = termination.ok;
        }
        await new Promise<void>((resolve) => {
          win.setTimeout(resolve, 2000);
        });
      } while (Date.now() < deadline);
    } catch {
      // Cleanup must not replace the original test failure with a network or JSON error.
      return false;
    }
    return false;
  });
