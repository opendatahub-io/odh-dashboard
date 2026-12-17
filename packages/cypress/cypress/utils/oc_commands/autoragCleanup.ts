import type {
  AutoragCleanupCommandArgs,
  AutoragCleanupCommandResult,
} from './autoragCleanupNodeTask';

export const runAutoragCleanupOcCommand = (
  args: string[],
  timeoutMs: number,
): Cypress.Chainable<Cypress.Exec> =>
  cy
    .task<AutoragCleanupCommandResult>(
      'autoragCleanupCommand',
      { args, timeoutMs } satisfies AutoragCleanupCommandArgs,
      { log: false, timeout: timeoutMs + 10_000 },
    )
    .then(({ exitCode, stdout, stderr }) => ({ exitCode, stdout, stderr }));
