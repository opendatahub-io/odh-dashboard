import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { runAutoragCleanupOcCommand } from '../autoragCleanup';
import { runAwsCliInCluster } from '../s3Cleanup';

jest.mock('../autoragCleanup', () => ({
  runAutoragCleanupOcCommand: jest.fn(),
}));
jest.mock('../feastS3', () => ({
  getFeastS3Config: jest.fn(),
  getS3CaBundle: jest.fn(),
}));
jest.mock('../../s3Buckets', () => ({
  AWS_BUCKETS: {},
}));
jest.mock('../../maskSensitiveInfo', () => ({
  maskSensitiveInfo: (value: string) => `masked:${value}`,
}));

const mockRunAutoragCleanupOcCommand = jest.mocked(runAutoragCleanupOcCommand);
const originalCy = globalThis.cy;
const originalCypress = globalThis.Cypress;

const asPromise = <T>(chainable: Cypress.Chainable<T>): Promise<T> =>
  chainable as unknown as Promise<T>;

const asChainable = <T>(value: T): Cypress.Chainable<T> =>
  Promise.resolve(value) as unknown as Cypress.Chainable<T>;

const commandResult = (exitCode: number, stderr = ''): Cypress.Exec =>
  ({ exitCode, stdout: '', stderr } as Cypress.Exec);

describe('runAwsCliInCluster', () => {
  beforeEach(() => {
    mockRunAutoragCleanupOcCommand.mockReset();
    Object.assign(globalThis, {
      cy: {
        task: jest.fn((name: string) =>
          name === 'createSecureTempFile' ? asChainable('/tmp/aws-secret') : asChainable(undefined),
        ),
        wrap: (value: unknown) => Promise.resolve(value),
        log: jest.fn(),
      },
      Cypress: {
        env: jest.fn(() => undefined),
      },
    });
  });

  afterEach(() => {
    Object.assign(globalThis, { cy: originalCy, Cypress: originalCypress });
  });

  it('does not start the AWS CLI pod when Secret apply fails', async () => {
    mockRunAutoragCleanupOcCommand
      .mockReturnValueOnce(asChainable(commandResult(1, 'apply failed')))
      .mockReturnValueOnce(asChainable(commandResult(0)));

    const result = await asPromise(
      runAwsCliInCluster({
        namespace: 'test-project',
        podName: 'test-pod',
        region: 'us-east-1',
        awsCliArgs: ['s3', 'ls'],
      }),
    );

    expect(result.exitCode).toBe(1);
    expect(mockRunAutoragCleanupOcCommand).toHaveBeenCalledTimes(2);
    expect(mockRunAutoragCleanupOcCommand.mock.calls[0][0]).toEqual([
      'apply',
      '-f',
      '/tmp/aws-secret',
    ]);
    expect(mockRunAutoragCleanupOcCommand.mock.calls[1][0]).toEqual([
      'delete',
      'secret',
      'test-pod-creds',
      '-n',
      'test-project',
      '--ignore-not-found',
    ]);
    expect(mockRunAutoragCleanupOcCommand).not.toHaveBeenCalledWith(
      expect.arrayContaining(['run', 'test-pod']),
      expect.any(Number),
    );
  });

  it('returns a failed result when temporary credential deletion fails', async () => {
    mockRunAutoragCleanupOcCommand
      .mockReturnValueOnce(asChainable(commandResult(0)))
      .mockReturnValueOnce(asChainable(commandResult(0)))
      .mockReturnValueOnce(asChainable(commandResult(124, 'delete timed out')));

    const result = await asPromise(
      runAwsCliInCluster({
        namespace: 'test-project',
        podName: 'test-pod',
        region: 'us-east-1',
        awsCliArgs: ['s3', 'ls'],
      }),
    );

    expect(result.exitCode).toBe(124);
    expect(result.stderr).toContain('Failed to delete credentials Secret test-pod-creds');
    expect(result.stderr).toContain('masked:delete timed out');
  });

  it('honors failOnNonZeroExit after attempting credential deletion', async () => {
    mockRunAutoragCleanupOcCommand
      .mockReturnValueOnce(asChainable(commandResult(0)))
      .mockReturnValueOnce(asChainable(commandResult(0)))
      .mockReturnValueOnce(asChainable(commandResult(1, 'delete denied')));

    await expect(
      asPromise(
        runAwsCliInCluster({
          namespace: 'test-project',
          podName: 'test-pod',
          region: 'us-east-1',
          awsCliArgs: ['s3', 'ls'],
          failOnNonZeroExit: true,
        }),
      ),
    ).rejects.toThrow('Failed to delete credentials Secret test-pod-creds');
    expect(mockRunAutoragCleanupOcCommand).toHaveBeenCalledTimes(3);
  });
});
