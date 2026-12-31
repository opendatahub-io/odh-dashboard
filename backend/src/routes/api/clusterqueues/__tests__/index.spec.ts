import { IncomingMessage } from 'http';
import { fastify, FastifyInstance } from 'fastify';
import { HttpError } from '@kubernetes/client-node';
import { KubeFastifyInstance } from '../../../../types';
import { proxyCall, ProxyError, ProxyErrorType } from '../../../../utils/httpUtils';
import clusterQueuesRoute from '../index';

jest.mock('../../../../utils/httpUtils', () => ({
  ...jest.requireActual('../../../../utils/httpUtils'),
  proxyCall: jest.fn(),
}));

jest.mock('../../../../utils/fileUtils', () => ({ logRequestDetails: jest.fn() }));

const mockProxyCall = jest.mocked(proxyCall);
const mockGetClusterCustomObject = jest.fn();

const localQueue = (name: string, clusterQueue: string) => ({
  metadata: { name, namespace: 'my-project' },
  spec: { clusterQueue },
});

const mockLocalQueues = (...items: ReturnType<typeof localQueue>[]) =>
  mockProxyCall.mockResolvedValue([
    JSON.stringify({ kind: 'LocalQueueList', items }),
    { code: 200 },
  ]);

const mockStatusFailure = (code: number, message: string) =>
  mockProxyCall.mockResolvedValue([
    JSON.stringify({ kind: 'Status', status: 'Failure', code, message }),
    { code },
  ]);

const httpError = (statusCode: number) =>
  new HttpError({ statusCode } as IncomingMessage, { message: 'internal detail' }, statusCode);

const clusterQueue = (name: string) => ({
  apiVersion: 'kueue.x-k8s.io/v1beta2',
  kind: 'ClusterQueue',
  metadata: { name, uid: 'secret-uid', annotations: { note: 'secret-annotation' } },
  spec: {
    cohortName: 'secret-cohort',
    namespaceSelector: { matchLabels: { team: 'secret-team' } },
    preemption: { withinClusterQueue: 'LowerPriority' },
    resourceGroups: [
      {
        coveredResources: ['cpu', 'memory', 'secret.com/gpu'],
        flavors: [
          {
            name: 'default-flavor',
            resources: [
              { name: 'cpu', nominalQuota: '100', borrowingLimit: '7', lendingLimit: '8' },
              { name: 'memory', nominalQuota: '64Gi' },
              { name: 'secret.com/gpu', nominalQuota: '4' },
            ],
          },
        ],
      },
    ],
  },
  status: {
    admittedWorkloads: 12,
    pendingWorkloads: 34,
    pendingWorkloadsStatus: {
      clusterQueuePendingWorkload: [{ name: 'secret-workload', namespace: 'secret-namespace' }],
    },
    conditions: [{ type: 'Active', message: 'secret-condition' }],
    flavorsUsage: [{ name: 'default-flavor', resources: [{ name: 'cpu', total: '39' }] }],
    flavorsReservation: [
      {
        name: 'default-flavor',
        resources: [
          { name: 'cpu', total: '40', borrowed: '5' },
          { name: 'memory', total: '20Gi' },
          { name: 'secret.com/gpu', total: '2' },
        ],
      },
    ],
  },
});

const exposedClusterQueue = (name: string) => ({
  apiVersion: 'kueue.x-k8s.io/v1beta2',
  kind: 'ClusterQueue',
  metadata: { name },
  spec: {
    resourceGroups: [
      {
        coveredResources: ['cpu', 'memory'],
        flavors: [
          {
            name: 'default-flavor',
            resources: [
              { name: 'cpu', nominalQuota: '100' },
              { name: 'memory', nominalQuota: '64Gi' },
            ],
          },
        ],
      },
    ],
  },
  status: {
    flavorsReservation: [
      {
        name: 'default-flavor',
        resources: [
          { name: 'cpu', total: '40' },
          { name: 'memory', total: '20Gi' },
        ],
      },
    ],
  },
});

describe('cluster queues route', () => {
  let app: FastifyInstance;

  const get = (path: string) =>
    app.inject({ method: 'GET', url: path, headers: { 'x-forwarded-access-token': 'user-token' } });

  beforeEach(async () => {
    jest.resetAllMocks();
    app = fastify();
    app.decorate('kube', {
      config: { getCurrentCluster: () => ({ server: 'https://cluster' }) },
      customObjectsApi: { getClusterCustomObject: mockGetClusterCustomObject },
    });
    mockGetClusterCustomObject.mockImplementation((_group, _version, _plural, name) =>
      Promise.resolve({ body: clusterQueue(name) }),
    );
    await clusterQueuesRoute(app as KubeFastifyInstance);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
  });

  it('should return only the exposed fields of the referenced cluster queues', async () => {
    mockLocalQueues(localQueue('a', 'team-queue'), localQueue('b', 'team-queue'));

    const response = await get('/my-project');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual([exposedClusterQueue('team-queue')]);
    expect(response.body).not.toContain('secret');
    expect(mockProxyCall).toHaveBeenCalledTimes(1);
    expect(mockProxyCall.mock.calls[0][1].headers['x-forwarded-access-token']).toBe('user-token');
    expect(mockProxyCall.mock.calls[0][2]).toStrictEqual({
      method: 'GET',
      url: 'https://cluster/apis/kueue.x-k8s.io/v1beta2/namespaces/my-project/localqueues',
    });
    expect(mockGetClusterCustomObject.mock.calls).toEqual([
      ['kueue.x-k8s.io', 'v1beta2', 'clusterqueues', 'team-queue'],
    ]);
  });

  it('should ignore cluster queues named by the client', async () => {
    mockLocalQueues(localQueue('a', 'team-queue'));

    const response = await get('/my-project?clusterQueue=other-queue&name=other-queue');

    expect(response.json()).toStrictEqual([exposedClusterQueue('team-queue')]);
    expect(mockGetClusterCustomObject).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])(
    'should return %s without reading cluster queues when the user cannot list local queues',
    async (code) => {
      mockStatusFailure(code, 'localqueues is forbidden');

      const response = await get('/other-project');

      expect(response.statusCode).toBe(code);
      expect(response.json().message).toBe('localqueues is forbidden');
      expect(mockGetClusterCustomObject).not.toHaveBeenCalled();
    },
  );

  it('should fail closed when the user check cannot be made', async () => {
    mockProxyCall.mockRejectedValue(
      new ProxyError(ProxyErrorType.SETUP_FAILURE, 'No access token provided by oauth.'),
    );

    const response = await get('/my-project');

    expect(response.statusCode).toBe(500);
    expect(mockGetClusterCustomObject).not.toHaveBeenCalled();
  });

  it('should return 404 without reading cluster queues when the Kueue CRDs are missing', async () => {
    mockProxyCall.mockResolvedValue(['404 page not found\n', { code: 404 }]);

    const response = await get('/my-project');

    expect(response.statusCode).toBe(404);
    expect(mockGetClusterCustomObject).not.toHaveBeenCalled();
  });

  it('should return an empty list when the project has no local queue', async () => {
    mockLocalQueues();

    const response = await get('/my-project');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual([]);
    expect(mockGetClusterCustomObject).not.toHaveBeenCalled();
  });

  it('should skip a referenced cluster queue that does not exist', async () => {
    mockLocalQueues(localQueue('a', 'missing-queue'), localQueue('b', 'team-queue'));
    mockGetClusterCustomObject.mockRejectedValueOnce(httpError(404));

    const response = await get('/my-project');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toStrictEqual([exposedClusterQueue('team-queue')]);
  });

  it('should not report a dashboard service account failure as a user permission error', async () => {
    mockLocalQueues(localQueue('a', 'team-queue'));
    mockGetClusterCustomObject.mockRejectedValue(httpError(403));

    const response = await get('/my-project');

    expect(response.statusCode).toBe(500);
    expect(response.body).not.toContain('internal detail');
  });

  it('should keep a cluster queue without resource groups or status', async () => {
    mockLocalQueues(localQueue('a', 'team-queue'));
    mockGetClusterCustomObject.mockResolvedValue({ body: { spec: {} } });

    const response = await get('/my-project');

    expect(response.json()).toStrictEqual([
      {
        apiVersion: 'kueue.x-k8s.io/v1beta2',
        kind: 'ClusterQueue',
        metadata: { name: 'team-queue' },
        spec: {},
        status: {},
      },
    ]);
  });

  it.each(['..%2F..%2Fdefault', 'My-Project', 'a'.repeat(64), '-project', 'a%3Fwatch'])(
    'should reject the invalid namespace %s',
    async (namespace) => {
      const response = await get(`/${namespace}`);

      expect(response.statusCode).toBe(400);
      expect(mockProxyCall).not.toHaveBeenCalled();
      expect(mockGetClusterCustomObject).not.toHaveBeenCalled();
    },
  );
});
