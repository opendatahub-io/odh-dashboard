import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { deleteAutoragPipelineRun } from '../oc_commands/autoragRuns';

jest.mock('../../support/timeouts', () => ({
  AUTORAG_CANCELLATION_TIMEOUT_MS: 120000,
}));

type PipelineRunResponse = {
  status: number;
  text: () => Promise<string>;
};

const fetch = jest.fn<(url: string, options: unknown) => Promise<PipelineRunResponse>>();
const log = jest.fn();
const originalCy = globalThis.cy;
const originalCypress = globalThis.Cypress;
const appWindow = {
  location: { origin: 'https://dashboard.example' },
  fetch,
  setTimeout,
  clearTimeout,
  AbortController,
};

const asPromise = <T>(chainable: Cypress.Chainable<T>): Promise<T> =>
  chainable as unknown as Promise<T>;

const response = (status: number, body: unknown): PipelineRunResponse => ({
  status,
  text: () => Promise.resolve(JSON.stringify(body)),
});

describe('deleteAutoragPipelineRun', () => {
  beforeEach(() => {
    fetch.mockReset();
    log.mockReset();
    Object.assign(globalThis, {
      cy: {
        then: (
          optionsOrCallback: unknown,
          maybeCallback?: () => Promise<unknown>,
        ): Promise<unknown> => {
          const callback =
            typeof optionsOrCallback === 'function' ? optionsOrCallback : maybeCallback;
          return Promise.resolve(callback?.());
        },
        wrap: (value: unknown) => Promise.resolve(value),
        wait: () => Promise.resolve(),
      },
      Cypress: {
        log,
        Promise,
        config: () => 'https://dashboard.example',
        state: () => appWindow,
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy, Cypress: originalCypress });
  });

  /* eslint-disable cypress/no-async-tests -- Jest awaits stubbed Cypress commands. */
  it('treats the generic missing-run response as successful cleanup', async () => {
    fetch.mockResolvedValue(
      response(404, {
        error: { code: '404', message: 'the requested resource could not be found' },
      }),
    );

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    const [, options] = fetch.mock.calls[0] as [string, RequestInit];
    // Jest uses jsdom here, so assert the exact Fetch option instead of constructing Request.
    expect(options.credentials).toBe('same-origin');
  });

  it('does not treat missing pipeline prerequisites as a deleted run', async () => {
    fetch.mockResolvedValue(
      response(404, {
        error: {
          code: '404',
          message:
            'required managed pipelines not found in namespace - enable AutoML and AutoRAG pipelines on the pipeline server',
        },
      }),
    );

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalled();
  });

  it('terminates an active run before retrying a rejected deletion', async () => {
    fetch
      .mockResolvedValueOnce(response(400, { error: { message: 'run is still active' } }))
      .mockResolvedValueOnce(response(200, {}))
      .mockResolvedValueOnce(response(200, { data: { state: 'CANCELED' } }))
      .mockResolvedValueOnce(response(204, {}));

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(true);
    expect(fetch.mock.calls.map(([, options]) => (options as RequestInit).method)).toEqual([
      'DELETE',
      'POST',
      'GET',
      'DELETE',
    ]);
  });

  it('stops polling immediately for a non-retryable client error', async () => {
    fetch
      .mockResolvedValueOnce(response(400, { error: { message: 'run is still active' } }))
      .mockResolvedValueOnce(response(200, {}))
      .mockResolvedValueOnce(response(403, {}));

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('bounds retries for repeated server errors during terminal polling', async () => {
    fetch
      .mockResolvedValueOnce(response(400, { error: { message: 'run is still active' } }))
      .mockResolvedValueOnce(response(200, {}))
      .mockResolvedValue(response(503, {}));

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(false);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('converts a cleanup transport failure into an incomplete result', async () => {
    fetch.mockRejectedValue(new Error('connection reset'));

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(false);
    expect(log).toHaveBeenCalled();
  });
});
