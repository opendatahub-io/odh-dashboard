import { execFile } from 'node:child_process';
import type { CommandLineResult } from '../../types';

const AUTORAG_CLEANUP_MAX_TIMEOUT_MS = 15 * 60 * 1000;
const AUTORAG_CLEANUP_MAX_BUFFER_BYTES = 2 * 1024 * 1024;

export type AutoragCleanupCommandArgs = {
  args: string[];
  timeoutMs: number;
};

export type AutoragCleanupCommandResult = CommandLineResult & {
  timedOut: boolean;
  error?: string;
};

type ExecFileCallback = (
  error: (Error & { code?: number | string; killed?: boolean; signal?: string }) | null,
  stdout: string | Buffer,
  stderr: string | Buffer,
) => void;

export type AutoragCleanupExecFile = (
  file: string,
  args: readonly string[],
  options: {
    encoding: 'utf8';
    maxBuffer: number;
    timeout: number;
  },
  callback: ExecFileCallback,
) => unknown;

const execFileWithUtf8 = execFile as unknown as AutoragCleanupExecFile;

const emptyResult = (
  overrides: Partial<AutoragCleanupCommandResult> = {},
): AutoragCleanupCommandResult => ({
  exitCode: 1,
  stdout: '',
  stderr: '',
  timedOut: false,
  ...overrides,
});

const asText = (value: string | Buffer): string =>
  typeof value === 'string' ? value : value.toString('utf8');

const isValidArgs = (value: unknown): value is AutoragCleanupCommandArgs =>
  typeof value === 'object' &&
  value !== null &&
  'args' in value &&
  Array.isArray(value.args) &&
  value.args.every((arg) => typeof arg === 'string') &&
  'timeoutMs' in value &&
  typeof value.timeoutMs === 'number' &&
  Number.isInteger(value.timeoutMs) &&
  value.timeoutMs > 0 &&
  value.timeoutMs <= AUTORAG_CLEANUP_MAX_TIMEOUT_MS;

/**
 * Run an oc cleanup operation outside Cypress's command queue.
 *
 * Cleanup commands intentionally resolve failures as results. This lets the caller preserve
 * ordered teardown and decide whether a command failure is warning-only or fatal without
 * allowing a child-process timeout to abort the remaining Cypress queue.
 */
export const createAutoragCleanupCommandTask =
  (execFileImpl: AutoragCleanupExecFile = execFileWithUtf8) =>
  (value: unknown): Promise<AutoragCleanupCommandResult> => {
    if (!isValidArgs(value)) {
      return Promise.resolve(
        emptyResult({
          stderr: 'Invalid AutoRAG cleanup command arguments.',
        }),
      );
    }

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result: AutoragCleanupCommandResult): void => {
        if (!settled) {
          settled = true;
          resolve(result);
        }
      };

      try {
        execFileImpl(
          'oc',
          value.args,
          {
            encoding: 'utf8',
            maxBuffer: AUTORAG_CLEANUP_MAX_BUFFER_BYTES,
            timeout: value.timeoutMs,
          },
          (error, stdout, stderr) => {
            const stdoutText = asText(stdout);
            const stderrText = asText(stderr);
            if (!error) {
              finish({
                exitCode: 0,
                stdout: stdoutText,
                stderr: stderrText,
                timedOut: false,
              });
              return;
            }

            const timedOut = error.killed === true || error.code === 'ETIMEDOUT';
            const numericExitCode = typeof error.code === 'number' ? error.code : undefined;
            finish({
              exitCode: numericExitCode ?? (timedOut ? 124 : 1),
              stdout: stdoutText,
              stderr: stderrText || error.message,
              timedOut,
              error: error.message,
            });
          },
        );
      } catch (error) {
        finish(
          emptyResult({
            stderr: error instanceof Error ? error.message : String(error),
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    });
  };

export const setupAutoragCleanupTasks = (on: Cypress.PluginEvents): void => {
  on('task', {
    autoragCleanupCommand: createAutoragCleanupCommandTask(),
  });
};
