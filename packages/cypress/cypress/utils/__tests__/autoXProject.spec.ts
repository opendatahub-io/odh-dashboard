import { afterEach, beforeEach, describe, expect as assert, it, jest } from '@jest/globals';
import { createAutoXProject } from '../oc_commands/autoXProject';
import { pollUntilSuccess, waitForNamespace } from '../oc_commands/baseCommands';

jest.mock('../oc_commands/baseCommands', () => ({
  pollUntilSuccess: jest.fn(),
  waitForNamespace: jest.fn(),
  ensureAdminOcSession: jest.fn(),
}));

const result = (exitCode = 0, stdout = '') => ({ exitCode, stdout, stderr: 'test command result' });
const exec = jest.fn<(command: string) => Promise<ReturnType<typeof result>>>();
const asPromise = <T>(value: Cypress.Chainable<T>): Promise<T> => value as unknown as Promise<T>;
const originalCy = globalThis.cy;

describe('AutoX project creation ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    exec.mockResolvedValue(result());
    jest
      .mocked(waitForNamespace)
      .mockReturnValue(Promise.resolve() as unknown as ReturnType<typeof waitForNamespace>);
    jest
      .mocked(pollUntilSuccess)
      .mockReturnValue(Promise.resolve() as unknown as ReturnType<typeof pollUntilSuccess>);
    Object.assign(globalThis, {
      cy: { exec, log: jest.fn(), wrap: (value: unknown) => Promise.resolve(value) },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy });
  });

  /* eslint-disable cypress/no-async-tests -- Jest awaits stubbed Cypress commands. */
  it.each(['namespace wait', 'dashboard label', 'readiness poll'])(
    'should record ownership before a failing %s check',
    async (failure) => {
      const onProjectCreated = jest.fn();
      if (failure === 'namespace wait') {
        jest
          .mocked(waitForNamespace)
          .mockReturnValue(
            Promise.reject(new Error(failure)) as unknown as ReturnType<typeof waitForNamespace>,
          );
      } else if (failure === 'dashboard label') {
        exec.mockImplementation((command) =>
          command.startsWith('oc label')
            ? Promise.reject(new Error(failure))
            : Promise.resolve(result()),
        );
      } else {
        jest
          .mocked(pollUntilSuccess)
          .mockReturnValue(
            Promise.reject(new Error(failure)) as unknown as ReturnType<typeof pollUntilSuccess>,
          );
      }

      await assert(
        asPromise(createAutoXProject('project', false, onProjectCreated)),
      ).rejects.toThrow();

      assert(onProjectCreated).toHaveBeenCalledTimes(1);
      assert(onProjectCreated.mock.invocationCallOrder[0]).toBeLessThan(
        jest.mocked(waitForNamespace).mock.invocationCallOrder[0],
      );
    },
  );

  it('should leave ownership unset when oc new-project rejects an existing project', async () => {
    const onProjectCreated = jest.fn();
    exec.mockResolvedValue(result(1));

    await assert(asPromise(createAutoXProject('project', false, onProjectCreated))).rejects.toThrow(
      'Failed to create AutoX project',
    );

    assert(onProjectCreated).not.toHaveBeenCalled();
    assert(waitForNamespace).not.toHaveBeenCalled();
  });

  it('should label and verify a newly created project before provisioning continues', async () => {
    const onProjectCreated = jest.fn();
    await assert(asPromise(createAutoXProject('project', false, onProjectCreated))).resolves.toBe(
      true,
    );

    assert(exec).toHaveBeenNthCalledWith(1, "oc new-project 'project'", {
      failOnNonZeroExit: false,
    });
    assert(exec).toHaveBeenNthCalledWith(
      2,
      "oc label namespace 'project' opendatahub.io/dashboard=true --overwrite",
    );
    assert(pollUntilSuccess).toHaveBeenCalledTimes(1);
    assert(exec.mock.calls.some(([command]) => command.startsWith('oc delete'))).toBe(false);
  });

  it('should wait for its own partial project to be deleted before recreating it', async () => {
    const onProjectCreated = jest.fn();
    await asPromise(createAutoXProject('project', true, onProjectCreated));

    assert(exec).toHaveBeenNthCalledWith(1, 'oc delete project project --wait --ignore-not-found', {
      failOnNonZeroExit: false,
      timeout: 180000,
    });
    assert(exec).toHaveBeenNthCalledWith(
      2,
      "oc wait --for=delete namespace/'project' --timeout=120s",
      { timeout: 130000 },
    );
    assert(exec).toHaveBeenNthCalledWith(3, "oc new-project 'project'", {
      failOnNonZeroExit: false,
    });
    assert(onProjectCreated).toHaveBeenCalledTimes(1);
  });

  it('should not recreate a project when deletion fails', async () => {
    const onProjectCreated = jest.fn();
    exec.mockResolvedValue(result(1));
    await assert(asPromise(createAutoXProject('project', true, onProjectCreated))).rejects.toThrow(
      'Command failed',
    );
    assert(exec).toHaveBeenCalledTimes(1);
    assert(onProjectCreated).not.toHaveBeenCalled();
  });
  /* eslint-enable cypress/no-async-tests */
});
