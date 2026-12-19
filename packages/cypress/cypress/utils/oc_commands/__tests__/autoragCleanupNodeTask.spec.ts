import { describe, expect, it, jest } from '@jest/globals';
import {
  createAutoragCleanupCommandTask,
  type AutoragCleanupExecFile,
} from '../autoragCleanupNodeTask';

describe('createAutoragCleanupCommandTask', () => {
  it('returns successful command output', async () => {
    const execFile = jest.fn<AutoragCleanupExecFile>((_file, _args, _options, callback) => {
      callback(null, 'project/project-a\n', '');
    });
    const task = createAutoragCleanupCommandTask(execFile);

    await expect(
      task({ args: ['get', 'project', 'project-a', '-o', 'name'], timeoutMs: 30_000 }),
    ).resolves.toMatchObject({
      exitCode: 0,
      stdout: 'project/project-a\n',
      stderr: '',
      timedOut: false,
    });
    expect(execFile).toHaveBeenCalledWith(
      'oc',
      ['get', 'project', 'project-a', '-o', 'name'],
      expect.objectContaining({ timeout: 30_000 }),
      expect.any(Function),
    );
  });

  it('converts a child-process timeout into a result', async () => {
    const execFile = jest.fn<AutoragCleanupExecFile>((_file, _args, _options, callback) => {
      const error = Object.assign(new Error('command timed out'), {
        code: 'ETIMEDOUT',
        killed: true,
      });
      callback(error, '', '');
    });
    const task = createAutoragCleanupCommandTask(execFile);

    await expect(
      task({ args: ['delete', 'project', 'project-a'], timeoutMs: 30_000 }),
    ).resolves.toMatchObject({
      exitCode: 124,
      timedOut: true,
      stderr: 'command timed out',
    });
  });

  it('returns invalid argument failures without spawning a process', async () => {
    const execFile = jest.fn<AutoragCleanupExecFile>();
    const task = createAutoragCleanupCommandTask(execFile);

    await expect(task({ args: ['get'], timeoutMs: 0 })).resolves.toMatchObject({
      exitCode: 1,
      timedOut: false,
    });
    expect(execFile).not.toHaveBeenCalled();
  });
});
