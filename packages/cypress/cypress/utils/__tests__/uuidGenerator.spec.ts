import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { generateTestUUID } from '../uuidGenerator';

const spec = 'cypress/tests/e2e/autorag/testAutoragConfigurationAndRunLifecycle.cy.ts';

const configureCypress = (env: Record<string, string | undefined> = {}, relative = spec): void => {
  Object.assign(globalThis, {
    Cypress: {
      spec: { relative },
      env: jest.fn((key: string) => env[key]),
    },
  });
};

describe('generateTestUUID', () => {
  beforeEach(() => configureCypress());

  it('isolates concurrent matrix lanes running the same spec in one build', () => {
    const lanes = ['ci-dashboard-regression-tags__-AutoRAGCI', 'changedspec-01'];
    const ids = lanes.map((lane) => {
      configureCypress({
        GITHUB_RUN_ID: '50164275597',
        CY_RESULTS_DIR: `/workspace/results/${lane}`,
      });
      return generateTestUUID();
    });

    expect(new Set(ids).size).toBe(lanes.length);
    ids.forEach((id) => expect(id).toMatch(/^\d{6}$/));
  });

  it('reproduces the same identifier for the same lane after spec re-evaluation', () => {
    const env = {
      GITHUB_RUN_ID: '50164275597',
      CY_RESULTS_DIR: '/workspace/results/changedspec-01',
    };
    configureCypress(env);
    const setupId = generateTestUUID();

    configureCypress(env);

    expect(generateTestUUID()).toBe(setupId);
  });

  it('continues to isolate specs and builds', () => {
    configureCypress({ GITHUB_RUN_ID: '50164275597', CY_RESULTS_DIR: '/workspace/results/lane' });
    const originalId = generateTestUUID();

    configureCypress({ GITHUB_RUN_ID: '50164275598', CY_RESULTS_DIR: '/workspace/results/lane' });
    expect(generateTestUUID()).not.toBe(originalId);

    configureCypress(
      { GITHUB_RUN_ID: '50164275597', CY_RESULTS_DIR: '/workspace/results/lane' },
      'cypress/tests/e2e/autorag/testAutoragCompletionPgvector.cy.ts',
    );
    expect(generateTestUUID()).not.toBe(originalId);
  });

  it('uses a stable local lane when CI variables are unavailable', () => {
    const id = generateTestUUID();

    configureCypress();

    expect(generateTestUUID()).toBe(id);
    expect(id).toMatch(/^\d{6}$/);
  });
});
