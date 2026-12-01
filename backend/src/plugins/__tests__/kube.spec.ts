import { IncomingMessage } from 'http';
import { fastify, FastifyInstance } from 'fastify';
import { HttpError } from '@kubernetes/client-node';
import { isKubeFastifyInstance } from '../../utils';
import kubePlugin from '../kube';

const mockReadConsoleConfig = jest.fn();

jest.mock('@kubernetes/client-node', () => {
  const actual = jest.requireActual('@kubernetes/client-node');
  return {
    ...actual,
    KubeConfig: jest.fn(() => ({
      loadFromDefault: jest.fn(),
      getCurrentContext: () => 'test-context',
      getCurrentUser: jest.fn(),
      makeApiClient: () => ({
        getClusterCustomObject: async () => ({ body: { spec: { clusterID: 'test-cluster' } } }),
        readNamespacedConfigMap: (...args: unknown[]) => mockReadConsoleConfig(...args),
      }),
    })),
  };
});

jest.mock('../../utils/networkUtils', () => ({ applyIpv6AwareIdentityCheck: jest.fn() }));
jest.mock('../../utils/resourceUtils', () => ({
  initializeWatchedResources: jest.fn(),
  cleanupKserveRoleBindings: jest.fn().mockResolvedValue(undefined),
}));

describe('kube plugin console branding', () => {
  let app: FastifyInstance;
  const forbidden = { response: { statusCode: 403, body: { message: 'Forbidden' } } };

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    mockReadConsoleConfig.mockReset();
    app = fastify();
    app.register(kubePlugin);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
  });

  it('should refresh the cached branding after the Dashboard gains permission', async () => {
    mockReadConsoleConfig
      .mockRejectedValueOnce(forbidden)
      .mockRejectedValueOnce(forbidden)
      .mockResolvedValue({
        body: { data: { 'console-config.yaml': 'customization:\n  branding: ocp' } },
      });

    await app.ready();
    if (!isKubeFastifyInstance(app)) {
      throw new Error('Kubernetes plugin was not registered');
    }
    expect(app.kube.clusterBranding).toBe('okd');
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(1);
    expect(mockReadConsoleConfig).toHaveBeenCalledWith('console-config', 'openshift-console');

    await jest.advanceTimersToNextTimerAsync();
    expect(app.kube.clusterBranding).toBe('okd');
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(2);

    await jest.advanceTimersToNextTimerAsync();
    expect(app.kube.clusterBranding).toBe('ocp');

    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(3);
  });

  it('should cancel a pending branding retry when the server closes', async () => {
    mockReadConsoleConfig.mockRejectedValue(forbidden);
    await app.ready();
    await app.close();

    await jest.advanceTimersByTimeAsync(60_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(1);
  });

  it('should not retry when the console config does not exist', async () => {
    mockReadConsoleConfig.mockRejectedValue(
      new HttpError({ statusCode: 404 } as IncomingMessage, { message: 'Not Found' }, 404),
    );
    await app.ready();

    await jest.advanceTimersByTimeAsync(600_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(1);
    if (!isKubeFastifyInstance(app)) {
      throw new Error('Kubernetes plugin was not registered');
    }
    expect(app.kube.clusterBranding).toBe('okd');
  });

  it('should increase the retry delay up to five minutes when the read keeps failing', async () => {
    mockReadConsoleConfig.mockRejectedValue(forbidden);
    await app.ready();

    const retryDelays = [30_000, 60_000, 120_000, 240_000, 300_000, 300_000];
    for (const [index, delay] of retryDelays.entries()) {
      await jest.advanceTimersByTimeAsync(delay - 1);
      expect(mockReadConsoleConfig).toHaveBeenCalledTimes(index + 1);

      await jest.advanceTimersByTimeAsync(1);
      expect(mockReadConsoleConfig).toHaveBeenCalledTimes(index + 2);
    }
  });
});
