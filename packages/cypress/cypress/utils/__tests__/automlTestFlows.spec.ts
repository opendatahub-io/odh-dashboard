import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { automlConfigurePage } from '../../pages/automl/configurePage';
import { automlResultsPage } from '../../pages/automl/resultsPage';
import type { AutomlTestData } from '../../types';
import { ensureCompletedAutomlRun } from '../automlTestFlows';
import type { AutomlSourceRunState } from '../automlTestFlows';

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
    pathWithDefaults: () => '/experiments',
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
            method = jest.fn(() => mockElement);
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
  },
}));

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
    Object.values(mockElement).forEach((method) => method.mockReturnValue(mockElement));
    mockElement.then.mockImplementation((callback) =>
      Promise.resolve().then(callback as () => unknown),
    );
    Object.assign(globalThis, {
      // Upload assertions use Cypress's Chai global; this test exercises run setup and reuse.
      expect: () => ({
        to: {
          eq: jest.fn(),
          be: { a: () => ({ and: { not: { eq: jest.fn() } } }) },
        },
      }),
      cy: {
        step: jest.fn(),
        visitWithLogin: jest.fn(),
        then: jest.fn((callback: () => unknown) => Promise.resolve().then(callback)),
        wrap: jest.fn((value: unknown) => Promise.resolve(value)),
        intercept: jest.fn(() => mockElement),
        wait: jest.fn(() =>
          Promise.resolve({
            response: {
              statusCode: 201,
              body: { uploaded: true, key: completedRun.trainingDataKey },
            },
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

  it.each<AutomlSourceRunState>([
    {},
    { trainingDataKey: 'unfinished-upload.csv' },
    { resultsUrl: '/incomplete-source' },
  ])('should create a source run for a selected test with incomplete state %j', async (state) => {
    await expect(
      asPromise(ensureCompletedAutomlRun(testData, state, 'project', 'uuid')),
    ).resolves.toEqual(completedRun);

    expect(state).toEqual(completedRun);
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
