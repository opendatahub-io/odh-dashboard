import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { deleteAutoragPipelineRun } from '../oc_commands/autoragRuns';

jest.mock('../../support/timeouts', () => ({
  AUTORAG_CANCELLATION_TIMEOUT_MS: 120000,
}));

type PipelineRunResponse = {
  status: number;
  body: unknown;
};

const request = jest.fn<(options: unknown) => Promise<PipelineRunResponse>>();
const log = jest.fn();
const originalCy = globalThis.cy;
const originalCypress = globalThis.Cypress;

const asPromise = <T>(chainable: Cypress.Chainable<T>): Promise<T> =>
  chainable as unknown as Promise<T>;

const notFoundResponse = (message: string): PipelineRunResponse => ({
  status: 404,
  body: { error: { code: '404', message } },
});

describe('deleteAutoragPipelineRun', () => {
  beforeEach(() => {
    request.mockReset();
    log.mockReset();
    Object.assign(globalThis, {
      cy: {
        request,
        wrap: (value: unknown) => Promise.resolve(value),
      },
      Cypress: { log },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy, Cypress: originalCypress });
  });

  /* eslint-disable cypress/no-async-tests -- Jest awaits stubbed Cypress commands. */
  it('treats the generic missing-run response as successful cleanup', async () => {
    request.mockResolvedValue(notFoundResponse('the requested resource could not be found'));

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it('does not treat missing pipeline prerequisites as a deleted run', async () => {
    request.mockResolvedValue(
      notFoundResponse(
        'required managed pipelines not found in namespace - enable AutoML and AutoRAG pipelines on the pipeline server',
      ),
    );

    await expect(asPromise(deleteAutoragPipelineRun('project', 'run-id'))).resolves.toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalled();
  });
});
