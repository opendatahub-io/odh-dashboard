import { IncomingMessage } from 'http';
import { fastify, FastifyInstance } from 'fastify';
import { HttpError } from '@kubernetes/client-node';
import { isKubeFastifyInstance } from '../../utils';
import kubePlugin from '../kube';

const mockReadConsoleConfig = jest.fn();
const mockReadClusterVersion = jest.fn();
const mockDiscoverApiGroups = jest.fn();

jest.mock('@kubernetes/client-node', () => {
  const actual = jest.requireActual('@kubernetes/client-node');
  return {
    ...actual,
    KubeConfig: jest.fn(() => ({
      loadFromDefault: jest.fn(),
      getCurrentContext: () => 'test-context',
      getCurrentUser: jest.fn(),
      makeApiClient: () => ({
        getClusterCustomObject: (...args: unknown[]) => mockReadClusterVersion(...args),
        getAPIVersions: () => mockDiscoverApiGroups(),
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
  const missingConfig = new HttpError(
    { statusCode: 404 } as IncomingMessage,
    { message: 'Not Found' },
    404,
  );

  beforeEach(() => {
    jest.useFakeTimers({ doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate'] });
    mockReadConsoleConfig.mockReset();
    mockReadClusterVersion
      .mockReset()
      .mockResolvedValue({ body: { spec: { clusterID: 'test-cluster' } } });
    mockDiscoverApiGroups.mockReset();
    app = fastify();
    app.register(kubePlugin);
  });

  afterEach(async () => {
    await app.close();
    jest.useRealTimers();
    jest.restoreAllMocks();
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

  it('should stop retrying a missing console config when discovery confirms a non-OpenShift cluster', async () => {
    mockReadClusterVersion.mockRejectedValue(forbidden);
    mockDiscoverApiGroups.mockResolvedValue({ body: { groups: [{ name: 'apps' }] } });
    mockReadConsoleConfig.mockRejectedValue(missingConfig);
    await app.ready();

    await jest.advanceTimersByTimeAsync(600_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(1);
    expect(mockDiscoverApiGroups).toHaveBeenCalledTimes(1);
    if (!isKubeFastifyInstance(app)) {
      throw new Error('Kubernetes plugin was not registered');
    }
    expect(app.kube.clusterBranding).toBe('okd');
  });

  it.each(['from ClusterVersion', 'from API discovery', 'unknown'])(
    'should retry a missing console config when OpenShift detection is %s',
    async (detection) => {
      if (detection === 'from API discovery') {
        mockReadClusterVersion.mockRejectedValue(forbidden);
        mockDiscoverApiGroups.mockResolvedValue({
          body: { groups: [{ name: 'config.openshift.io' }] },
        });
      } else if (detection === 'unknown') {
        mockReadClusterVersion.mockRejectedValue(forbidden);
        mockDiscoverApiGroups.mockRejectedValue(forbidden);
      }
      mockReadConsoleConfig
        .mockRejectedValueOnce(forbidden)
        .mockRejectedValueOnce(missingConfig)
        .mockResolvedValue({
          body: { data: { 'console-config.yaml': 'customization: { branding: ocp }' } },
        });

      await app.ready();
      if (!isKubeFastifyInstance(app)) {
        throw new Error('Kubernetes plugin was not registered');
      }
      expect(app.kube.clusterBranding).toBe('okd');

      await jest.advanceTimersByTimeAsync(90_000);
      expect(mockReadConsoleConfig).toHaveBeenCalledTimes(3);
      expect(mockDiscoverApiGroups).toHaveBeenCalledTimes(
        detection === 'from ClusterVersion' ? 0 : 1,
      );
      expect(app.kube.clusterBranding).toBe('ocp');
    },
  );

  it('should log a retry failure at debug level and report when a later 404 stops retries', async () => {
    const errorLog = jest.spyOn(app.log, 'error');
    const debugLog = jest.spyOn(app.log, 'debug');
    mockReadClusterVersion.mockRejectedValue(forbidden);
    mockDiscoverApiGroups.mockResolvedValue({ body: { groups: [{ name: 'apps' }] } });
    mockReadConsoleConfig
      .mockRejectedValueOnce(forbidden)
      .mockRejectedValueOnce(forbidden)
      .mockRejectedValueOnce(missingConfig);
    await app.ready();
    expect(errorLog).toHaveBeenCalledWith('Failed to retrieve console cluster info: Forbidden');

    await jest.advanceTimersByTimeAsync(30_000);
    expect(debugLog).toHaveBeenCalledWith('Failed to retrieve console cluster info: Forbidden');

    await jest.advanceTimersByTimeAsync(60_000);
    expect(errorLog).toHaveBeenCalledWith(expect.stringContaining('Branding retries stopped.'));

    await jest.advanceTimersByTimeAsync(600_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(3);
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

  it('should warn once about a missing OpenShift console config and keep retrying', async () => {
    const warnLog = jest.spyOn(app.log, 'warn');
    mockReadConsoleConfig.mockRejectedValue(missingConfig);
    await app.ready();

    await jest.advanceTimersByTimeAsync(449_999);
    expect(warnLog).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1);
    expect(warnLog).toHaveBeenCalledWith(
      'Console ConfigMap openshift-console/console-config is still missing. Retrying every 5 minutes.',
    );

    await jest.advanceTimersByTimeAsync(600_000);
    expect(mockReadConsoleConfig).toHaveBeenCalledTimes(7);
    expect(warnLog).toHaveBeenCalledTimes(1);

    mockReadConsoleConfig.mockResolvedValue({
      body: { data: { 'console-config.yaml': 'customization: { branding: ocp }' } },
    });
    await jest.advanceTimersByTimeAsync(300_000);
    if (!isKubeFastifyInstance(app)) {
      throw new Error('Kubernetes plugin was not registered');
    }
    expect(app.kube.clusterBranding).toBe('ocp');
  });
});
