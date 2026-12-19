import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  createAutoragEnvironment,
  destroyAutoragEnvironment,
  resetAutoragEnvironment,
} from '../autoragEnvironment';
import {
  cleanupAutoragInfrastructure,
  resetAutoragConnections,
  resetAutoragPgvectorCollections,
} from '../oc_commands/autoragInfra';
import { deleteAutoragPipelineRuns } from '../oc_commands/autoragRuns';
import { deleteAutoXS3TestFiles } from '../oc_commands/autoXS3Cleanup';
import { deleteOpenShiftProject, verifyOpenShiftProjectExists } from '../oc_commands/project';
import type { AutoragTestData } from '../../types';

jest.mock('../autoXPipelines', () => ({
  provisionProjectForAutoX: jest.fn(),
  waitForAutoragManagedPipelines: jest.fn(),
}));
jest.mock('../oc_commands/autoragInfra', () => ({
  cleanupAutoragInfrastructure: jest.fn(),
  resetAutoragConnections: jest.fn(),
  resetAutoragPgvectorCollections: jest.fn(),
  provisionAutoragPgvector: jest.fn(),
}));
jest.mock('../oc_commands/autoragRuns', () => ({
  deleteAutoragPipelineRuns: jest.fn(),
}));
jest.mock('../oc_commands/autoXS3Cleanup', () => ({
  deleteAutoXS3TestFiles: jest.fn(),
}));
jest.mock('../oc_commands/autoX', () => ({
  waitForAutoXDspaReady: jest.fn(),
}));
jest.mock('../oc_commands/project', () => ({
  deleteOpenShiftProject: jest.fn(),
  verifyOpenShiftProjectExists: jest.fn(),
}));

const mockDeleteAutoragPipelineRuns = jest.mocked(deleteAutoragPipelineRuns);
const mockDeleteAutoXS3TestFiles = jest.mocked(deleteAutoXS3TestFiles);
const mockResetAutoragConnections = jest.mocked(resetAutoragConnections);
const mockCleanupAutoragInfrastructure = jest.mocked(cleanupAutoragInfrastructure);
const mockResetAutoragPgvectorCollections = jest.mocked(resetAutoragPgvectorCollections);
const mockDeleteOpenShiftProject = jest.mocked(deleteOpenShiftProject);
const mockVerifyOpenShiftProjectExists = jest.mocked(verifyOpenShiftProjectExists);

const originalCy = globalThis.cy;
const originalCypress = globalThis.Cypress;

const asPromise = <T>(chainable: Cypress.Chainable<T>): Promise<T> =>
  chainable as unknown as Promise<T>;

const asChainable = <T>(value: T): Cypress.Chainable<T> =>
  Promise.resolve(value) as unknown as Cypress.Chainable<T>;

const testData = {
  dspaSecretName: 'dspa-secret',
  s3SecretName: 's3-secret',
  maasSecretName: 'maas-secret',
  vectorDbSecretName: 'vector-db-secret',
  awsBucket: 'BUCKET_2',
} as AutoragTestData;

describe('AutoRAG environment cleanup boundaries', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockDeleteAutoragPipelineRuns.mockReturnValue(asChainable(true));
    mockDeleteAutoXS3TestFiles.mockReturnValue(
      asChainable({ exitCode: 0, stdout: '', stderr: '' }),
    );
    mockResetAutoragConnections.mockReturnValue(asChainable<void>(undefined));
    mockCleanupAutoragInfrastructure.mockReturnValue(asChainable<void>(undefined));
    mockResetAutoragPgvectorCollections.mockReturnValue(asChainable<void>(undefined));
    mockDeleteOpenShiftProject.mockReturnValue(
      asChainable({ exitCode: 0, stdout: '', stderr: '' }),
    );
    mockVerifyOpenShiftProjectExists.mockReturnValue(asChainable(false));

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
        log: jest.fn(),
      },
      Cypress: {
        log: jest.fn(),
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy, Cypress: originalCypress });
  });

  /* eslint-disable cypress/no-async-tests -- Jest awaits stubbed Cypress commands. */
  it('refuses to reset shared state when an owned run remains unresolved', async () => {
    mockDeleteAutoragPipelineRuns.mockReturnValue(asChainable(false));
    const environment = createAutoragEnvironment(testData, 'project');
    environment.ownedRunIds.add('run-id');

    await expect(asPromise(resetAutoragEnvironment(environment))).rejects.toThrow(
      'refusing to reset shared state',
    );
    expect(mockResetAutoragConnections).not.toHaveBeenCalled();
    expect(mockDeleteAutoXS3TestFiles).not.toHaveBeenCalled();
    expect(environment.ownedRunIds).toEqual(new Set(['run-id']));
  });

  it('retains failed S3 prefixes after the final teardown retry', async () => {
    mockDeleteAutoXS3TestFiles.mockReturnValue(
      asChainable({ exitCode: 1, stdout: '', stderr: 'S3 unavailable' }),
    );
    const environment = createAutoragEnvironment(testData, 'project');
    environment.projectProvisioned = true;
    environment.ownedS3Prefixes.add('run-prefix');

    await asPromise(destroyAutoragEnvironment(environment));

    expect(mockDeleteAutoXS3TestFiles).toHaveBeenCalledTimes(2);
    expect(environment.ownedS3Prefixes).toEqual(new Set(['run-prefix']));
    expect(mockDeleteOpenShiftProject).toHaveBeenCalledWith('project', {
      wait: false,
      ignoreNotFound: true,
    });
  });
  /* eslint-enable cypress/no-async-tests */
});
