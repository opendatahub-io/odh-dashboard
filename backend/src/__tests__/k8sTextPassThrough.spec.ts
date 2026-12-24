import { createServer } from 'node:http';
import { fastify } from 'fastify';
import fastifyAccepts from '@fastify/accepts';
import k8sRoute from '../routes/api/k8s/index';

jest.mock('../utils/constants', () => ({
  ...jest.requireActual('../utils/constants'),
  DEV_MODE: true,
}));

const sdkAccept = 'text/plain, application/json';
const browserAccept = 'text/html,application/xhtml+xml,*/*;q=0.8';
const status = {
  kind: 'Status',
  apiVersion: 'v1',
  status: 'Failure',
  message: 'previous terminated container "model" in pod "predictor" not found',
  reason: 'BadRequest',
  code: 400,
};

describe('Kubernetes text pass-through', () => {
  const app = fastify();
  let upstreamReply: { code: number; body: string; contentType: string };
  const upstream = createServer((_req, reply) => {
    reply.writeHead(upstreamReply.code, { 'Content-Type': upstreamReply.contentType });
    reply.end(upstreamReply.body);
  });

  beforeAll(async () => {
    await new Promise<void>((resolve, reject) => {
      upstream.once('error', reject);
      upstream.listen(0, '127.0.0.1', resolve);
    });
    const address = upstream.address();
    if (!address || typeof address === 'string') {
      throw new Error('Expected a TCP server address');
    }
    app.decorate('kube', {
      config: {
        getCurrentCluster: () => ({ server: `http://127.0.0.1:${address.port}` }),
        applyToRequest: async () => undefined,
      },
    });
    await app.register(fastifyAccepts);
    await app.register(k8sRoute, { prefix: '/api/k8s' });
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve, reject) => {
      upstream.close((error) => (error ? reject(error) : resolve()));
    });
  });

  const fetchLogs = (accept: string) =>
    app.inject({
      url: '/api/k8s/api/v1/namespaces/test/pods/predictor/log?container=model',
      headers: { accept, 'x-forwarded-access-token': 'test-token' },
    });

  it.each([
    { code: 400, accept: sdkAccept, body: status },
    {
      code: 403,
      accept: sdkAccept,
      body: { ...status, code: 403, reason: 'Forbidden', message: 'Pod logs are forbidden' },
    },
    {
      code: 404,
      accept: sdkAccept,
      body: { ...status, reason: 'NotFound', message: 'Pod not found' },
    },
    { code: 400, accept: browserAccept, body: status },
  ])(
    'should preserve HTTP $code and the Kubernetes Status for $accept',
    async ({ code, accept, body }) => {
      upstreamReply = { code, body: JSON.stringify(body), contentType: 'application/json' };

      const response = await fetchLogs(accept);

      expect(response.statusCode).toBe(code);
      expect(response.headers['content-type']).toContain('application/json');
      expect(response.json()).toEqual(body);
    },
  );

  it.each([
    { code: 502, body: 'upstream service unavailable' },
    { code: 503, body: '' },
  ])('should preserve HTTP $code even without a Kubernetes Status body', async ({ code, body }) => {
    upstreamReply = { code, body, contentType: 'text/plain' };

    const response = await fetchLogs(sdkAccept);

    expect(response.statusCode).toBe(code);
    expect(response.json()).toEqual({
      apiVersion: 'v1',
      kind: 'Status',
      status: 'Failure',
      code,
      reason: 'DashboardProxyError',
      message: 'Kubernetes request failed',
    });
  });

  it('should forward structured startup failures without logging them as unhandled errors', async () => {
    const startup = { ...status, message: 'container "main" is waiting to start: PodInitializing' };
    upstreamReply = { code: 400, body: JSON.stringify(startup), contentType: 'application/json' };
    const logError = jest.spyOn(app.log, 'error');
    try {
      const response = await fetchLogs(sdkAccept);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toEqual(startup);
      expect(JSON.stringify(logError.mock.calls)).not.toContain('Unhandled error during Kube call');
    } finally {
      logError.mockRestore();
    }
  });

  it('should log a safe diagnostic for a non-Status upstream failure', async () => {
    upstreamReply = {
      code: 502,
      body: 'upstream connect error or disconnect/reset before headers. Authorization: Bearer test-secret\nforged log line',
      contentType: 'text/plain',
    };
    const logError = jest.spyOn(app.log, 'error');
    try {
      const response = await fetchLogs(sdkAccept);
      expect(response.statusCode).toBe(502);
      expect(response.json()).toMatchObject({ message: 'Kubernetes request failed' });
      expect(logError).toHaveBeenCalledWith(
        expect.objectContaining({ statusCode: 502, diagnostic: 'upstream connection failure' }),
        'Kube text proxy received a non-Status error response',
      );
      expect(JSON.stringify(logError.mock.calls)).not.toMatch(/test-secret|forged log line/);
      expect(response.body).not.toMatch(/test-secret|forged log line|upstream connection failure/);
    } finally {
      logError.mockRestore();
    }
  });

  it.each([
    { accept: sdkAccept, body: 'model started\nready\n' },
    { accept: sdkAccept, body: JSON.stringify(status) },
    { accept: browserAccept, body: 'model started\nready\n' },
  ])('should return successful text unchanged for $accept ($body)', async ({ accept, body }) => {
    upstreamReply = { code: 200, body, contentType: 'text/plain' };

    const response = await fetchLogs(accept);

    expect(response.statusCode).toBe(200);
    expect(response.headers['content-type']).toContain('text/plain');
    expect(response.body).toBe(body);
  });
});
