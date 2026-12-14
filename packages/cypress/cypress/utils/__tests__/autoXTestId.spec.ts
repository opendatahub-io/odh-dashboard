import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { generateAutoXTestId } from '../autoXTestId';

const spec = 'cypress/tests/e2e/automl/testAutomlBinaryClassification.cy.ts';
const configureCypress = (env: Record<string, string> = {}, relative = spec): void => {
  Object.assign(globalThis, {
    Cypress: { spec: { relative }, env: jest.fn((key: string) => env[key]) },
  });
};

describe('generateAutoXTestId', () => {
  beforeEach(() => configureCypress());

  it('should isolate concurrent jobs running the same spec in the same build', () => {
    const jobs = ['ci-dashboard-regression-tags__-AutoMLCI', 'changedspec-01', 'full-coverage-01'];
    const ids = jobs.map((job) => {
      configureCypress({
        GITHUB_RUN_ID: '47710079786',
        CY_RESULTS_DIR: `/workspace/results/${job}`,
      });
      return generateAutoXTestId();
    });

    expect(new Set(ids).size).toBe(jobs.length);
    ids.forEach((id) => expect(id).toMatch(/^[0-9a-f]{8}$/));
  });

  it('should reproduce the setup ID for cleanup after spec re-evaluation', () => {
    const env = {
      GITHUB_RUN_ID: '47710079786',
      CY_RESULTS_DIR: '/workspace/results/changedspec-01',
    };
    configureCypress(env);
    const setupId = generateAutoXTestId();

    configureCypress({ ...env });

    expect(generateAutoXTestId()).toBe(setupId);
  });

  it('should isolate specs and builds even without a results directory', () => {
    configureCypress({ BUILD_NUMBER: '123' });
    const originalId = generateAutoXTestId();
    configureCypress({ BUILD_NUMBER: '124' });
    expect(generateAutoXTestId()).not.toBe(originalId);
    configureCypress(
      { BUILD_NUMBER: '123' },
      'cypress/tests/e2e/automl/testAutomlTimeseries.cy.ts',
    );
    expect(generateAutoXTestId()).not.toBe(originalId);
  });

  it('should prefer the Jenkins build number over the GitHub run ID', () => {
    configureCypress({ BUILD_NUMBER: '123', GITHUB_RUN_ID: '456' });
    const id = generateAutoXTestId();
    configureCypress({ BUILD_NUMBER: '123', GITHUB_RUN_ID: '789' });
    expect(generateAutoXTestId()).toBe(id);
  });

  it('should provide a stable local ID without CI variables', () => {
    const id = generateAutoXTestId();
    configureCypress();
    expect(generateAutoXTestId()).toBe(id);
    expect(id).toMatch(/^[0-9a-f]{8}$/);
  });
});
