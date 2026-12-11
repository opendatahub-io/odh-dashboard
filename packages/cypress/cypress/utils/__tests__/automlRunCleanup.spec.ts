import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { stopAutomlRun } from '../automlRunCleanup';

const fetchRun = jest.fn<typeof fetch>();
const originalAbortSignal = globalThis.AbortSignal;
let now = 0;

const response = (state: string, status = 200): Response =>
  ({ ok: status < 400, status, json: () => Promise.resolve({ data: { state } }) } as Response);

const stopRun = (): Promise<boolean> =>
  stopAutomlRun('test project', 'run/id') as unknown as Promise<boolean>;

describe('stopAutomlRun', () => {
  beforeEach(() => {
    now = 0;
    fetchRun.mockReset();
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    Object.assign(globalThis, {
      AbortSignal: { timeout: jest.fn() },
      cy: {
        window: () => ({
          then: (_options: unknown, callback: (win: unknown) => Promise<boolean>) =>
            callback({
              fetch: fetchRun,
              setTimeout: (callbackFn: () => void, delay: number) => {
                now += delay;
                callbackFn();
              },
            }),
        }),
      },
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.assign(globalThis, { AbortSignal: originalAbortSignal });
  });

  // These are Jest tests of the asynchronous browser cleanup, not Cypress tests.
  /* eslint-disable cypress/no-async-tests */
  it.each(['SUCCEEDED', 'FAILED', 'CANCELED', 'CANCELLED', 'SKIPPED'])(
    'should leave an already terminal %s run alone',
    async (state) => {
      fetchRun.mockResolvedValue(response(state));
      await expect(stopRun()).resolves.toBe(true);
      expect(fetchRun).toHaveBeenCalledTimes(1);
    },
  );

  it('should request termination once and wait through CANCELING until terminal', async () => {
    fetchRun
      .mockResolvedValueOnce(response('RUNNING'))
      .mockResolvedValueOnce(response(''))
      .mockResolvedValueOnce(response('CANCELING'))
      .mockResolvedValueOnce(response('CANCELED'));

    await expect(stopRun()).resolves.toBe(true);

    expect(fetchRun).toHaveBeenNthCalledWith(
      2,
      '/automl/api/v1/pipeline-runs/run%2Fid/terminate?namespace=test%20project',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchRun).toHaveBeenCalledTimes(4);
    expect(now).toBe(4000);
  });

  it.each([400, 409])(
    'should re-read a run that finishes while termination returns %s',
    async (status) => {
      fetchRun
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response('', status))
        .mockResolvedValueOnce(response('SUCCEEDED'));
      await expect(stopRun()).resolves.toBe(true);
    },
  );

  it.each([429, 500, 502, 503, 504])(
    'should re-read before retrying a transient %s termination failure',
    async (status) => {
      fetchRun
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response('', status))
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response(''))
        .mockResolvedValueOnce(response('CANCELED'));

      await expect(stopRun()).resolves.toBe(true);

      expect(fetchRun.mock.calls.map(([, options]) => options?.method ?? 'GET')).toEqual([
        'GET',
        'POST',
        'GET',
        'POST',
        'GET',
      ]);
    },
  );

  it.each([429, 503])(
    'should avoid another POST if termination succeeded despite a %s response',
    async (status) => {
      fetchRun
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response('', status))
        .mockResolvedValueOnce(response('CANCELED'));
      await expect(stopRun()).resolves.toBe(true);
      expect(fetchRun).toHaveBeenCalledTimes(3);
    },
  );

  it('should retain inputs when transient termination failures persist until the deadline', async () => {
    fetchRun.mockImplementation((_url, options) => {
      if (options?.method === 'POST') {
        return Promise.resolve(response('', 503));
      }
      return Promise.resolve(response('RUNNING'));
    });
    await expect(stopRun()).resolves.toBe(false);
    expect(now).toBe(120000);
  });

  it.each([400, 409])(
    'should retry termination after %s when the run is still active',
    async (status) => {
      fetchRun
        .mockResolvedValueOnce(response('PENDING'))
        .mockResolvedValueOnce(response('', status))
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response(''))
        .mockResolvedValueOnce(response('CANCELING'))
        .mockResolvedValueOnce(response('CANCELED'));

      await expect(stopRun()).resolves.toBe(true);

      expect(fetchRun.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(
        2,
      );
    },
  );

  it.each([404, 429, 500, 502, 503, 504])(
    'should retry a transient %s state read before stopping the run',
    async (status) => {
      fetchRun
        .mockResolvedValueOnce(response('', status))
        .mockResolvedValueOnce(response('RUNNING'))
        .mockResolvedValueOnce(response(''))
        .mockResolvedValueOnce(response('CANCELED'));

      await expect(stopRun()).resolves.toBe(true);

      expect(fetchRun).toHaveBeenCalledTimes(4);
      expect(now).toBe(4000);
    },
  );

  it('should tolerate a transient read failure while cancellation is in progress', async () => {
    fetchRun
      .mockResolvedValueOnce(response('RUNNING'))
      .mockResolvedValueOnce(response(''))
      .mockResolvedValueOnce(response('', 503))
      .mockResolvedValueOnce(response('CANCELED'));

    await expect(stopRun()).resolves.toBe(true);

    expect(fetchRun.mock.calls.filter(([, options]) => options?.method === 'POST')).toHaveLength(1);
  });

  it('should keep inputs when cancellation never reaches a terminal state', async () => {
    fetchRun.mockResolvedValue(response('CANCELING'));
    await expect(stopRun()).resolves.toBe(false);
    expect(now).toBe(120000);
    expect(fetchRun.mock.calls.every(([, options]) => !options?.method)).toBe(true);
  });

  it('should keep inputs when transient read failures persist until the deadline', async () => {
    fetchRun.mockResolvedValue(response('', 503));
    await expect(stopRun()).resolves.toBe(false);
    expect(fetchRun).toHaveBeenCalledTimes(60);
    expect(now).toBe(120000);
  });

  it.each([401, 403])('should stop polling immediately on a %s state read', async (status) => {
    fetchRun.mockResolvedValue(response('', status));
    await expect(stopRun()).resolves.toBe(false);
    expect(fetchRun).toHaveBeenCalledTimes(1);
    expect(now).toBe(0);
  });

  it('should keep inputs when termination is rejected', async () => {
    fetchRun.mockResolvedValueOnce(response('RUNNING')).mockResolvedValueOnce(response('', 403));
    await expect(stopRun()).resolves.toBe(false);
  });

  it('should keep inputs when the API returns no state', async () => {
    fetchRun.mockResolvedValue(response(''));
    await expect(stopRun()).resolves.toBe(false);
  });

  it('should preserve the original test failure if a cleanup request fails', async () => {
    fetchRun.mockRejectedValue(new Error('Network unavailable'));
    await expect(stopRun()).resolves.toBe(false);
  });

  it('should preserve the original test failure if the session returns an HTML login page', async () => {
    fetchRun.mockResolvedValue({
      ok: true,
      json: () => Promise.reject(new Error('Unexpected token <')),
    } as unknown as Response);
    await expect(stopRun()).resolves.toBe(false);
  });
  /* eslint-enable cypress/no-async-tests */
});
