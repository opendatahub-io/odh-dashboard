import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { provisionProjectForAutoX } from '../autoXPipelines';
import { createAndVerifyProject, createCleanProject } from '../projectChecker';
import { createAutoXProject } from '../oc_commands/autoXProject';
import { createAutoXDspaCABundle } from '../oc_commands/autoXDspa';

jest.mock('../oc_commands/autoXProject', () => ({ createAutoXProject: jest.fn() }));

jest.mock('../projectChecker', () => ({
  createAndVerifyProject: jest.fn(),
  createCleanProject: jest.fn(),
}));
jest.mock('../autoXS3', () => ({
  resolveAutoXS3Endpoint: (endpoint: string) => endpoint,
  assertAutoXDataConnectionEndpoint: jest.fn(),
}));
jest.mock('../oc_commands/dataConnection', () => ({ createDataConnection: jest.fn() }));
jest.mock('../oc_commands/autoXDspa', () => ({
  createAutoXDspaCABundle: jest.fn(),
  assertAutoXDspaCABundleReference: jest.fn(),
}));
jest.mock('../oc_commands/dspa', () => ({
  createDSPASecret: jest.fn(),
  createDSPA: () => ({ exitCode: 0 }),
}));
jest.mock('../s3Buckets', () => ({
  AWS_BUCKETS: {
    AWS_ACCESS_KEY_ID: 'test-key',
    AWS_SECRET_ACCESS_KEY: 'test-secret',
    BUCKET_2: { NAME: 'test-bucket', REGION: 'test-region', ENDPOINT: 'https://s3.test' },
  },
  parseS3Endpoint: () => ({ host: 's3.test', scheme: 'https' }),
}));

const projectCreated = (
  _name: string,
  _replace: boolean,
  onProjectCreated: () => void,
): ReturnType<typeof createAutoXProject> =>
  Promise.resolve().then(() => {
    onProjectCreated();
    return true;
  }) as unknown as ReturnType<typeof createAutoXProject>;
const asPromise = <T>(value: Cypress.Chainable<T>): Promise<T> => value as unknown as Promise<T>;

describe('provisionProjectForAutoX project ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(createAutoXProject).mockImplementation(projectCreated);
    jest
      .mocked(createAndVerifyProject)
      .mockReturnValue(Promise.resolve(true) as unknown as Cypress.Chainable<boolean>);
    jest
      .mocked(createCleanProject)
      .mockReturnValue(Promise.resolve(true) as unknown as Cypress.Chainable<boolean>);
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should keep replacement behavior for existing callers', async () => {
    await asPromise(provisionProjectForAutoX('project', 'secret', 'BUCKET_2'));
    expect(createCleanProject).toHaveBeenCalledWith('project');
    expect(createAutoXProject).not.toHaveBeenCalled();
    expect(createAndVerifyProject).not.toHaveBeenCalled();
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should use the existing verification helper without an ownership callback', async () => {
    await asPromise(
      provisionProjectForAutoX('project', 'secret', 'BUCKET_2', { replaceExistingProject: false }),
    );
    expect(createAndVerifyProject).toHaveBeenCalledWith('project');
    expect(createAutoXProject).not.toHaveBeenCalled();
    expect(createCleanProject).not.toHaveBeenCalled();
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should record ownership only after non-destructive creation succeeds', async () => {
    const onProjectCreated = jest.fn();
    const provisioning = provisionProjectForAutoX('project', 'secret', 'BUCKET_2', {
      replaceExistingProject: false,
      onProjectCreated,
    });
    expect(onProjectCreated).not.toHaveBeenCalled();
    await asPromise(provisioning);
    expect(createAutoXProject).toHaveBeenCalledWith('project', false, onProjectCreated);
    expect(createAndVerifyProject).not.toHaveBeenCalled();
    expect(createCleanProject).not.toHaveBeenCalled();
    expect(onProjectCreated).toHaveBeenCalledTimes(1);
    expect(onProjectCreated.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(createAutoXDspaCABundle).mock.invocationCallOrder[0],
    );
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should not claim ownership or provision pipelines when a project already exists', async () => {
    const onProjectCreated = jest.fn();
    jest
      .mocked(createAutoXProject)
      .mockImplementation(
        () =>
          Promise.reject(new Error('Project already exists')) as unknown as ReturnType<
            typeof createAutoXProject
          >,
      );

    await expect(
      asPromise(
        provisionProjectForAutoX('project', 'secret', 'BUCKET_2', {
          replaceExistingProject: false,
          onProjectCreated,
        }),
      ),
    ).rejects.toThrow('Project already exists');

    expect(createCleanProject).not.toHaveBeenCalled();
    expect(onProjectCreated).not.toHaveBeenCalled();
    expect(createAutoXDspaCABundle).not.toHaveBeenCalled();
  });

  // eslint-disable-next-line cypress/no-async-tests -- Jest awaits stubbed commands.
  it('should retain ownership when project creation succeeds but verification fails', async () => {
    const onProjectCreated = jest.fn();
    jest.mocked(createAutoXProject).mockImplementation(
      (_name, _replace, onCreated) =>
        Promise.resolve().then(() => {
          onCreated();
          throw new Error('Readiness check failed');
        }) as unknown as ReturnType<typeof createAutoXProject>,
    );

    await expect(
      asPromise(
        provisionProjectForAutoX('project', 'secret', 'BUCKET_2', {
          replaceExistingProject: false,
          onProjectCreated,
        }),
      ),
    ).rejects.toThrow('Readiness check failed');

    expect(onProjectCreated).toHaveBeenCalledTimes(1);
    expect(createAutoXDspaCABundle).not.toHaveBeenCalled();
  });
});
