import { afterEach, beforeEach, describe, expect as assert, it, jest } from '@jest/globals';
import { createAndVerifyProject, createCleanProject } from '../projectChecker';
import { createOpenShiftProject } from '../oc_commands/project';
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
const originalExpect = globalThis.expect;

describe('project creation ownership', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    exec.mockImplementation((command) =>
      Promise.resolve(
        result(
          0,
          command.startsWith('oc get project') ? 'project.project.openshift.io/project' : '',
        ),
      ),
    );
    jest
      .mocked(waitForNamespace)
      .mockReturnValue(Promise.resolve() as unknown as ReturnType<typeof waitForNamespace>);
    jest
      .mocked(pollUntilSuccess)
      .mockReturnValue(Promise.resolve() as unknown as ReturnType<typeof pollUntilSuccess>);
    Object.assign(globalThis, {
      cy: { exec, log: jest.fn(), wrap: (value: unknown) => Promise.resolve(value) },
      expect: (actual: unknown) => ({
        to: { equal: (value: unknown) => assert(actual).toBe(value) },
      }),
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy, expect: originalExpect });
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
          Promise.resolve(result(command.startsWith('oc label') ? 1 : 0)),
        );
      } else {
        jest
          .mocked(pollUntilSuccess)
          .mockReturnValue(
            Promise.reject(new Error(failure)) as unknown as ReturnType<typeof pollUntilSuccess>,
          );
      }

      await assert(
        asPromise(createAndVerifyProject('project', undefined, onProjectCreated)),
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

    await assert(
      asPromise(createAndVerifyProject('project', undefined, onProjectCreated)),
    ).rejects.toThrow('Command failed');

    assert(onProjectCreated).not.toHaveBeenCalled();
    assert(waitForNamespace).not.toHaveBeenCalled();
  });

  it('should preserve creation, display name, labeling and readiness behavior without a callback', async () => {
    await assert(asPromise(createOpenShiftProject('project', 'Display Name'))).resolves.toEqual(
      result(),
    );

    assert(exec).toHaveBeenNthCalledWith(
      1,
      "oc new-project project --display-name='Display Name'",
      { failOnNonZeroExit: false },
    );
    assert(waitForNamespace).toHaveBeenCalledWith('project', 30, 1000);
    assert(exec).toHaveBeenNthCalledWith(
      2,
      'oc label namespace project opendatahub.io/dashboard=true --overwrite',
      { failOnNonZeroExit: false },
    );
    assert(pollUntilSuccess).toHaveBeenCalledTimes(1);
  });

  it.each([false, true])(
    'should forward ownership through createCleanProject with an existing project: %s',
    async (existing) => {
      const onProjectCreated = jest.fn();
      const onCleanup = jest.fn();
      let reads = 0;
      exec.mockImplementation((command) => {
        if (command.startsWith('oc get project')) {
          reads++;
          const exists = existing ? reads !== 2 : reads !== 1;
          return Promise.resolve(
            result(exists ? 0 : 1, exists ? 'project.project.openshift.io/project' : ''),
          );
        }
        return Promise.resolve(result());
      });

      await assert(
        asPromise(createCleanProject('project', onCleanup, onProjectCreated)),
      ).resolves.toBe(true);

      assert(onProjectCreated).toHaveBeenCalledTimes(1);
      assert(onCleanup).toHaveBeenCalledTimes(1);
      assert(onCleanup.mock.invocationCallOrder[0]).toBeLessThan(
        onProjectCreated.mock.invocationCallOrder[0],
      );
      assert(exec.mock.calls.some(([command]) => command.startsWith('oc delete project'))).toBe(
        existing,
      );
    },
  );
  /* eslint-enable cypress/no-async-tests */
});
