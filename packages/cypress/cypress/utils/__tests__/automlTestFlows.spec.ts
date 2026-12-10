/* eslint-disable camelcase -- AutoML API payloads use snake_case. */
import fs from 'fs';
import path from 'path';
import yaml from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { automlExperimentsPage } from '../../pages/automl/experimentsPage';
import { automlConfigurePage } from '../../pages/automl/configurePage';
import { automlResultsPage } from '../../pages/automl/resultsPage';
import { loadAutomlConfigurationFixture } from '../dataLoader';
import type { AutomlConfigurationTestData, AutomlTestData } from '../../types';
import {
  configureAutomlRun,
  ensureCompletedAutomlRun,
  waitForAutomlRunCompletion,
  verifyAutomlReconfiguration,
} from '../automlTestFlows';
import type { AutomlSourceRunState } from '../automlTestFlows';

const mockCreateRunButton = { should: jest.fn(), click: jest.fn() };

const mockElement = {
  as: jest.fn(),
  and: jest.fn(),
  click: jest.fn(),
  type: jest.fn(),
  should: jest.fn(),
  find: jest.fn(),
  contains: jest.fn(),
  selectFile: jest.fn(),
  then: jest.fn(),
};

jest.mock('../e2eUsers', () => ({ HTPASSWD_CLUSTER_ADMIN_USER: {} }));
jest.mock('../oc_commands/autoX', () => ({ waitForAutoXDspaReady: jest.fn() }));
jest.mock('../autoXPipelines', () => ({ waitForManagedPipelines: jest.fn() }));
jest.mock('../dataLoader', () => ({ loadAutomlConfigurationFixture: jest.fn() }));
jest.mock('../../support/timeouts', () => ({ AUTOML_RUN_TIMEOUT: 1200000 }));
jest.mock('../../pages/automl/experimentsPage', () => ({
  automlExperimentsPage: {
    visit: jest.fn(),
    findAnyCreateRunButton: () => mockElement,
  },
}));
jest.mock('../../pages/automl/configurePage', () => ({
  automlConfigurePage: new Proxy(
    {},
    {
      get: (() => {
        const methods = new Map<string, ReturnType<typeof jest.fn>>();
        return (_target: object, name: string) => {
          let method = methods.get(name);
          if (!method) {
            method = jest.fn(() =>
              name === 'findCreateRunButton' ? mockCreateRunButton : mockElement,
            );
            methods.set(name, method);
          }
          return method;
        };
      })(),
    },
  ),
}));
jest.mock('../../pages/automl/resultsPage', () => ({
  automlResultsPage: {
    findRunInProgressMessage: jest.fn(() => mockElement),
    findRunStatusLabel: jest.fn(() => mockElement),
    findLeaderboardTable: jest.fn(() => mockElement),
    findTopRankLabel: jest.fn(() => mockElement),
    findReconfigureButton: jest.fn(() => mockElement),
    reload: jest.fn(),
  },
}));

const configuration = yaml.load(
  fs.readFileSync(
    path.join(__dirname, '../../fixtures/e2e/automl/testAutomlConfiguration.yaml'),
    'utf8',
  ),
) as AutomlConfigurationTestData;

const testData: AutomlTestData = {
  projectNamePrefix: 'automl-test',
  dspaSecretName: 'dspa-secret',
  secretName: 's3-secret',
  runName: 'binary-run',
  runDescription: 'Binary run',
  trainingDataFile: 'training.csv',
  taskType: 'binary',
  awsBucket: 'BUCKET_2',
  labelColumn: 'target',
  defaultMetricLabel: 'Accuracy',
  changedMetricKey: 'f1',
  changedMetricLabel: 'F1',
};
const completedRun = {
  trainingDataKey: 'server-resolved-key.csv',
  resultsUrl: '/develop-train/automl/results/project/run-id',
};

const asPromise = <T>(chainable: Cypress.Chainable<T>): Promise<T> =>
  chainable as unknown as Promise<T>;

describe('ensureCompletedAutomlRun', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockCreateRunButton.should.mockReturnValue(mockCreateRunButton);
    jest
      .mocked(loadAutomlConfigurationFixture)
      .mockImplementation(
        () =>
          Promise.resolve(
            configuration,
          ) as unknown as Cypress.Chainable<AutomlConfigurationTestData>,
      );
    Object.values(mockElement).forEach((method) => method.mockReturnValue(mockElement));
    mockElement.then.mockImplementation((callback) =>
      Promise.resolve().then(callback as () => unknown),
    );
    Object.assign(globalThis, {
      // Adapt the Chai assertions used by the flow to Jest without a browser runtime.
      expect: (actual: unknown) => ({
        to: {
          eq: (expected: unknown) => expect(actual).toBe(expected),
          be: {
            a: (expectedType: string) => {
              expect(typeof actual).toBe(expectedType);
              return {
                and: { not: { eq: (expected: unknown) => expect(actual).not.toBe(expected) } },
              };
            },
          },
        },
      }),
      cy: {
        step: jest.fn(),
        visitWithLogin: jest.fn(),
        then: jest.fn((callback: () => unknown) => Promise.resolve().then(callback)),
        wrap: jest.fn((value: unknown) => Promise.resolve(value)),
        intercept: jest.fn(() => mockElement),
        wait: jest.fn((alias: string) =>
          Promise.resolve(
            alias === '@automlReconfiguredRun'
              ? {
                  request: {
                    body: {
                      preset: configuration.reconfigure.preset,
                      top_n: configuration.reconfigure.topN,
                      eval_metric: configuration.defaultMetricKeys.binary,
                      train_data_file_key: completedRun.trainingDataKey,
                    },
                  },
                  response: { statusCode: 200, body: { data: { run_id: 'new-run-id' } } },
                }
              : {
                  response: {
                    statusCode: 201,
                    body: { uploaded: true, key: completedRun.trainingDataKey },
                  },
                },
          ),
        ),
        location: jest.fn(() =>
          Object.assign(Promise.resolve(completedRun.resultsUrl), {
            should: jest.fn(() => mockElement),
          }),
        ),
        url: jest.fn(() =>
          Object.assign(Promise.resolve(completedRun.resultsUrl), { should: jest.fn() }),
        ),
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { expect });
  });

  it('should reject validation data with replacement mode before any setup or UI action', () => {
    expect(() =>
      configureAutomlRun({ ...testData, validationDataFile: 'validation.csv' }, 'project', 'uuid', {
        selectFromBucket: false,
      }),
    ).toThrow('Separate validation data requires selecting training data from the bucket.');

    expect(cy.step).not.toHaveBeenCalled();
    expect(automlExperimentsPage.visit).not.toHaveBeenCalled();
    expect(automlConfigurePage.findUploadFileInput).not.toHaveBeenCalled();
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should keep training-only replacement mode working without selecting from the bucket', async () => {
    await expect(
      asPromise(
        configureAutomlRun(testData, 'project', 'uuid', {
          selectFromBucket: false,
        }),
      ),
    ).resolves.toBe(completedRun.trainingDataKey);

    expect(automlConfigurePage.findUploadFileInput).toHaveBeenCalled();
    expect(automlConfigurePage.findBrowseBucketButton).not.toHaveBeenCalled();
    expect(automlConfigurePage.findValidationUploadInput).not.toHaveBeenCalled();
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should use server-resolved keys for both files after upload collisions', async () => {
    const validationKey = 'server-resolved-validation-2.csv';
    const onValidationDataUploaded = jest.fn();
    Object.assign(cy, {
      wait: jest.fn((alias: string) =>
        Promise.resolve({
          response: {
            statusCode: 201,
            body: {
              uploaded: true,
              key:
                alias === '@automlValidationDataUpload'
                  ? validationKey
                  : completedRun.trainingDataKey,
            },
          },
        }),
      ),
    });

    await expect(
      asPromise(
        configureAutomlRun(
          { ...testData, validationDataFile: 'validation.csv' },
          'project',
          'uuid',
          {
            onValidationDataUploaded,
          },
        ),
      ),
    ).resolves.toBe(completedRun.trainingDataKey);

    expect(onValidationDataUploaded).toHaveBeenCalledWith(validationKey);
    expect(mockElement.should).toHaveBeenCalledWith('contain.text', validationKey);
    expect(mockElement.contains).toHaveBeenCalledWith('td', completedRun.trainingDataKey);
    expect(cy.intercept).toHaveBeenCalledWith('POST', '**/api/v1/s3/files/validation-uuid.csv?*');
    expect(cy.wait).toHaveBeenCalledWith('@automlValidationDataUpload', { responseTimeout: 60000 });
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should restore an existing run and verify completion without uploading again', async () => {
    const state = { ...completedRun };

    await expect(
      asPromise(ensureCompletedAutomlRun(testData, state, 'project', 'uuid')),
    ).resolves.toEqual(completedRun);

    expect(cy.visitWithLogin).toHaveBeenCalledWith(completedRun.resultsUrl, {});
    expect(automlResultsPage.findRunInProgressMessage).toHaveBeenCalled();
    expect(automlResultsPage.findLeaderboardTable).toHaveBeenCalled();
    expect(automlConfigurePage.findUploadFileInput).not.toHaveBeenCalled();
  });

  it('should wait for visible success and allow the leaderboard to load after page bootstrap', () => {
    waitForAutomlRunCompletion(90000);
    return Promise.resolve().then(() => {
      expect(automlResultsPage.findRunStatusLabel).toHaveBeenCalledWith(90000);
      expect(mockElement.should).toHaveBeenCalledWith('be.visible');
      expect(mockElement.and).toHaveBeenCalledWith('have.text', configuration.completedRunStatus);
      expect(automlResultsPage.findLeaderboardTable).toHaveBeenCalledWith(90000);
      const statusOrder = jest.mocked(automlResultsPage.findRunStatusLabel).mock
        .invocationCallOrder[0];
      const leaderboardOrder = jest.mocked(automlResultsPage.findLeaderboardTable).mock
        .invocationCallOrder[0];
      const progressOrder = jest.mocked(automlResultsPage.findRunInProgressMessage).mock
        .invocationCallOrder[0];
      expect(statusOrder).toBeLessThan(leaderboardOrder);
      expect(leaderboardOrder).toBeLessThan(progressOrder);
    });
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should submit a new reconfigured run and restore the source run afterward', async () => {
    await asPromise(verifyAutomlReconfiguration(testData, { ...completedRun }, 'project', 'uuid'));
    expect(cy.intercept).toHaveBeenCalledWith('POST', '**/api/v1/pipeline-runs?namespace=project');
    expect(cy.wait).toHaveBeenCalledWith('@automlReconfiguredRun', { responseTimeout: 60000 });
    expect(automlConfigurePage.findCreateRunButton).toHaveBeenCalled();
    expect(mockCreateRunButton.click).toHaveBeenCalledTimes(1);
    expect(cy.visitWithLogin).toHaveBeenLastCalledWith(completedRun.resultsUrl, {});
    expect(automlResultsPage.findReconfigureButton).toHaveBeenCalledTimes(3);
    expect(automlConfigurePage.findPresetRadio).toHaveBeenCalledWith(
      configuration.reconfigure.preset,
    );
    expect(automlConfigurePage.findPresetRadio).toHaveBeenLastCalledWith(
      configuration.defaultPreset,
    );
  });

  it.each<AutomlSourceRunState>([
    {},
    { trainingDataKey: 'unfinished-upload.csv' },
    { resultsUrl: '/incomplete-source' },
  ])('should create a source run for a selected test with incomplete state %j', async (state) => {
    await expect(
      asPromise(ensureCompletedAutomlRun(testData, state, 'project', 'uuid')),
    ).resolves.toEqual(completedRun);

    expect(state).toEqual(completedRun);
    expect(cy.visitWithLogin).not.toHaveBeenCalled();
    expect(automlExperimentsPage.visit).toHaveBeenCalledTimes(1);
    expect(automlConfigurePage.findUploadFileInput).toHaveBeenCalledTimes(1);
    expect(automlConfigurePage.findCreateRunButton).toHaveBeenCalledTimes(1);
    expect(automlResultsPage.findLeaderboardTable).toHaveBeenCalled();

    await asPromise(ensureCompletedAutomlRun(testData, state, 'project', 'uuid'));

    expect(cy.visitWithLogin).toHaveBeenLastCalledWith(completedRun.resultsUrl, {});
    expect(automlConfigurePage.findCreateRunButton).toHaveBeenCalledTimes(1);
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should read source state when queued commands execute', async () => {
    const state: AutomlSourceRunState = {};
    const result = ensureCompletedAutomlRun(testData, state, 'project', 'uuid');
    Object.assign(state, completedRun);

    await expect(asPromise(result)).resolves.toEqual(completedRun);

    expect(cy.visitWithLogin).toHaveBeenCalledWith(completedRun.resultsUrl, {});
    expect(automlConfigurePage.findCreateRunButton).not.toHaveBeenCalled();
  });
});
