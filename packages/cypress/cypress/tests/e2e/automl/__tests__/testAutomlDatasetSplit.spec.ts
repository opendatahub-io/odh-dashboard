/* eslint-disable camelcase -- AutoML API response fields use snake_case. */
import fs from 'fs';
import path from 'path';
import { afterEach, beforeEach, describe, expect as assert, it, jest } from '@jest/globals';

const mockProvision =
  jest.fn<
    (
      project: string,
      secret: string,
      bucket: string,
      options?: { replaceExistingProject?: boolean; onProjectCreated?: () => void },
    ) => void
  >();
const mockDeleteProject = jest.fn();
const mockDeleteInputs = jest.fn();
const mockSetup = jest.fn<(callback: () => unknown) => void>();
const mockStopRun = jest.fn();
const mockConfigureRun = jest.fn(() => ({
  then: (callback: (key: string) => void) => callback('training-key'),
}));
const mockChain = {
  click: jest.fn(),
  should: jest.fn(),
  type: jest.fn(),
};

jest.mock('../../../../utils/autoXPipelines', () => ({ provisionProjectForAutoX: mockProvision }));
jest.mock('../../../../utils/retryableHooks', () => ({ retryableBefore: mockSetup }));
jest.mock('../../../../utils/automlRunCleanup', () => ({ stopAutomlRun: mockStopRun }));
jest.mock('../../../../utils/autoXTestId', () => ({ generateAutoXTestId: () => 'test-id' }));
jest.mock('../../../../utils/oc_commands/autoXS3Cleanup', () => ({
  deleteAutoXS3TestFiles: mockDeleteInputs,
}));
jest.mock('../../../../utils/oc_commands/project', () => ({
  deleteOpenShiftProjectBestEffort: mockDeleteProject,
}));
jest.mock('../../../../utils/automlTestFlows', () => ({
  configureAutomlRun: mockConfigureRun,
  submitAutomlRun: jest.fn(),
  verifyAutomlRunSubmitted: jest.fn(),
}));
jest.mock('../../../../pages/automl/configurePage', () => ({
  automlConfigurePage: new Proxy({}, { get: () => () => mockChain }),
}));

const originalGlobals = {
  describe: globalThis.describe,
  it: globalThis.it,
  afterEach: globalThis.afterEach,
  after: globalThis.after,
  expect: globalThis.expect,
  cy: globalThis.cy,
  Cypress: globalThis.Cypress,
};
const fixture = fs.readFileSync(
  path.join(__dirname, '../../../../fixtures/e2e/automl/testAutomlDatasetSplit.yaml'),
  'utf8',
);
const submissionBoundary = new Error('Reached the real run submission boundary');
let setup: () => unknown;
let scenario: () => void;
let cleanup: (this: { currentTest: { state: string } }) => void;
let finalCleanup: () => void;
let requestHandler: (request: {
  on: (event: string, callback: (response: { body: unknown; statusCode?: number }) => void) => void;
}) => void;
let fixtureReads: ReturnType<typeof jest.fn>;

describe('dataset split retry setup', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProvision.mockImplementation((_project, _secret, _bucket, options) => {
      options?.onProjectCreated?.();
    });
    Object.values(mockChain).forEach((method) => method.mockReturnValue(mockChain));
    mockSetup.mockImplementation((callback) => {
      setup = callback;
    });
    const fixtureChain = {
      then: (callback: (value: string) => unknown) => {
        callback(fixture);
        return fixtureChain;
      },
    };
    fixtureReads = jest.fn(() => fixtureChain);
    Object.assign(globalThis, {
      describe: (_name: string, callback: () => void) => callback(),
      it: (_name: string, _options: unknown, callback: () => void) => {
        scenario = callback;
      },
      afterEach: (callback: typeof cleanup) => {
        cleanup = callback;
      },
      after: (callback: () => void) => {
        finalCleanup = callback;
      },
      expect: (actual: unknown) => ({
        to: { equal: (value: unknown) => assert(actual).toBe(value) },
      }),
      Cypress: { currentRetry: 0 },
      cy: {
        fixture: fixtureReads,
        step: jest.fn(),
        log: jest.fn(),
        intercept: (_method: string, _url: string, handler: typeof requestHandler) => {
          requestHandler = handler;
          // Stop before UI/network assertions; exercise the actual registered request handler below.
          throw submissionBoundary;
        },
      },
    });
    jest.isolateModules(() => {
      require('../testAutomlDatasetSplit.cy');
    });
  });

  afterEach(() => {
    Object.assign(globalThis, originalGlobals);
  });

  it.each([true, false])(
    'should retain the original project on retry when submission has a run ID: %s',
    (hasRunId) => {
      setup();
      assert(mockProvision).toHaveBeenCalledTimes(1);
      assert(scenario).toThrow(submissionBoundary);
      requestHandler({
        on: (_event, callback) => {
          if (hasRunId) {
            callback({ body: { data: { run_id: 'active-run' } } });
          }
        },
      });
      mockStopRun.mockReturnValue({
        then: (callback: (stopped: boolean) => void) => callback(false),
      });
      cleanup.call({ currentTest: { state: 'failed' } });

      assert(setup).toThrow('Cannot reprovision');

      assert(mockProvision).toHaveBeenCalledTimes(1);
      assert(fixtureReads).toHaveBeenCalledTimes(1);
      assert(scenario).toThrow();
      assert(mockConfigureRun).toHaveBeenCalledTimes(1);
    },
  );

  it('should reuse a provisioned project after the failed attempt was safely stopped', () => {
    setup();
    assert(scenario).toThrow(submissionBoundary);
    requestHandler({ on: (_event, callback) => callback({ body: { data: { run_id: 'run' } } }) });
    mockStopRun.mockReturnValue({ then: (callback: (stopped: boolean) => void) => callback(true) });
    cleanup.call({ currentTest: { state: 'failed' } });

    assert(setup).not.toThrow();

    assert(mockProvision).toHaveBeenCalledTimes(1);
    assert(fixtureReads).toHaveBeenCalledTimes(1);
  });

  it.each([400, 401, 403, 413, 422])(
    'should allow a retry and cleanup after a definitive %s creation rejection',
    (statusCode) => {
      setup();
      assert(scenario).toThrow(submissionBoundary);
      requestHandler({ on: (_event, callback) => callback({ body: {}, statusCode }) });
      cleanup.call({ currentTest: { state: 'failed' } });

      assert(setup).not.toThrow();
      assert(scenario).toThrow(submissionBoundary);
      assert(mockConfigureRun).toHaveBeenCalledTimes(2);
      finalCleanup();
      assert(mockDeleteInputs).toHaveBeenCalledTimes(1);
      assert(mockDeleteProject).toHaveBeenCalledTimes(1);
    },
  );

  it.each([200, 408, 409, 429, 500, 502, 503, 504])(
    'should retain the project after an ambiguous %s creation response without a run ID',
    (statusCode) => {
      setup();
      assert(scenario).toThrow(submissionBoundary);
      requestHandler({ on: (_event, callback) => callback({ body: {}, statusCode }) });

      assert(setup).toThrow('Cannot reprovision');
      finalCleanup();
      assert(mockDeleteInputs).not.toHaveBeenCalled();
      assert(mockDeleteProject).not.toHaveBeenCalled();
    },
  );

  it('should neither replace nor clean up a project retained by an earlier execution', () => {
    mockProvision.mockImplementationOnce(() => {
      throw new Error('Project already exists');
    });

    assert(setup).toThrow('Project already exists');
    assert(mockProvision.mock.calls[0][3]?.replaceExistingProject).toBe(false);
    finalCleanup();

    assert(mockDeleteInputs).not.toHaveBeenCalled();
    assert(mockDeleteProject).not.toHaveBeenCalled();
  });

  it('should replace its own partially provisioned project on a setup retry', () => {
    mockProvision.mockImplementationOnce((_project, _secret, _bucket, options) => {
      options?.onProjectCreated?.();
      throw new Error('DSPA provisioning failed');
    });

    assert(setup).toThrow('DSPA provisioning failed');
    assert(mockProvision.mock.calls[0][3]?.replaceExistingProject).toBe(false);

    assert(setup).not.toThrow();

    assert(mockProvision).toHaveBeenCalledTimes(2);
    assert(mockProvision.mock.calls[1][3]?.replaceExistingProject).toBe(true);
    assert(scenario).toThrow(submissionBoundary);
    assert(mockConfigureRun).toHaveBeenCalledTimes(1);
  });
});
