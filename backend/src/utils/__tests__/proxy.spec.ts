import httpProxy from '@fastify/http-proxy';
import { KubeFastifyInstance } from '../../types';
import { ProxyConnectOptions, proxyService, registerProxy } from '../proxy';
import { getUndiciTLSOptions } from '../caBundles';

jest.mock('@fastify/http-proxy', () => ({
  __esModule: true,
  default: jest.fn(),
}));

jest.mock('../caBundles', () => ({
  getUndiciTLSOptions: jest.fn(() => ({ connect: { ca: [Buffer.from('service-ca')] } })),
}));

describe('proxy registration', () => {
  const createFastify = () =>
    ({
      register: jest.fn(),
      log: { info: jest.fn(), error: jest.fn() },
    } as unknown as KubeFastifyInstance);

  const expectedUndiciOptions = { connect: { ca: [Buffer.from('service-ca')] } };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('should pass CA bundles to undici for proxyService', async () => {
    const fastify = createFastify();
    const plugin = proxyService(
      null,
      { name: 'model-registry', namespace: 'models', internalPort: 8443 },
      { host: 'localhost', port: 8443 },
    );

    await plugin(fastify);

    expect(fastify.register).toHaveBeenCalledWith(
      httpProxy,
      expect.objectContaining({ undici: expectedUndiciOptions }),
    );
    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici.connect.rejectUnauthorized).toBeUndefined();
  });

  it('should pass CA bundles to undici for registerProxy', async () => {
    const fastify = createFastify();

    await registerProxy(fastify, {
      prefix: '/api/model-registry',
      service: { name: 'model-registry', namespace: 'models', port: 8443 },
    });

    expect(fastify.register).toHaveBeenCalledWith(
      httpProxy,
      expect.objectContaining({ undici: expectedUndiciOptions }),
    );
    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici.connect.rejectUnauthorized).toBeUndefined();
  });

  it('should not load undici TLS options for proxyService when TLS is disabled', async () => {
    const fastify = createFastify();
    const plugin = proxyService(
      null,
      { name: 'model-registry', namespace: 'models', internalPort: 8080 },
      { host: 'localhost', port: 8080 },
      undefined,
      false,
    );

    await plugin(fastify);

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici).toBeUndefined();
    expect(getUndiciTLSOptions).not.toHaveBeenCalled();
  });

  it('should send registerProxy traffic to a given address and check its certificate by name', async () => {
    const fastify = createFastify();
    // Production getUndiciTLSOptions reuses one object; if we mutated it, the test would catch that.
    const sharedTLSOptions = { connect: { ca: [Buffer.from('service-ca')] } };
    jest.mocked(getUndiciTLSOptions).mockReturnValueOnce(sharedTLSOptions);

    await registerProxy(fastify, {
      prefix: '/core-bff/api',
      service: { name: 'odh-dashboard', namespace: 'opendatahub', port: 8943 },
      upstream: 'https://127.0.0.1:8943',
      connect: { servername: 'odh-dashboard.opendatahub.svc' },
    });

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.upstream).toBe('https://127.0.0.1:8943');
    expect(options.replyOptions.getUpstream()).toBe('https://127.0.0.1:8943');
    expect(options.undici).toEqual({
      connect: {
        ca: [Buffer.from('service-ca')],
        servername: 'odh-dashboard.opendatahub.svc',
        rejectUnauthorized: true,
      },
    });
    // The common trusted-CA connect settings that other proxies share must stay untouched.
    expect(sharedTLSOptions).toEqual({ connect: { ca: [Buffer.from('service-ca')] } });
    expect(options.undici.connect).not.toBe(sharedTLSOptions.connect);
  });

  it('should take only the certificate name from connect and keep certificate checks on', async () => {
    const fastify = createFastify();
    const widerConnect = {
      servername: 'odh-dashboard.opendatahub.svc',
      rejectUnauthorized: false,
      ca: [Buffer.from('caller-ca')],
    } as ProxyConnectOptions;

    await registerProxy(fastify, {
      prefix: '/core-bff/api',
      service: { name: 'odh-dashboard', namespace: 'opendatahub', port: 8943 },
      upstream: 'https://127.0.0.1:8943',
      connect: widerConnect,
    });

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici.connect).toEqual({
      ca: [Buffer.from('service-ca')],
      servername: 'odh-dashboard.opendatahub.svc',
      rejectUnauthorized: true,
    });
  });

  it('should keep the Service address for registerProxy when no address is given', async () => {
    const fastify = createFastify();

    await registerProxy(fastify, {
      prefix: '/perses/api',
      service: { name: 'perses', namespace: 'observability', port: 8080 },
    });

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.upstream).toBe('https://perses.observability.svc.cluster.local:8080');
    expect(options.undici).toEqual(expectedUndiciOptions);
  });

  it('should not load undici TLS options for registerProxy when TLS is disabled', async () => {
    const fastify = createFastify();

    await registerProxy(fastify, {
      prefix: '/api/model-registry',
      service: { name: 'model-registry', namespace: 'models', port: 8080 },
      tls: false,
    });

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici).toBeUndefined();
    expect(getUndiciTLSOptions).not.toHaveBeenCalled();
  });

  it.each([
    ['https', true, { connect: { ca: [Buffer.from('service-ca')] }, connectTimeout: 2000 }],
    ['http', false, { connectTimeout: 2000 }],
  ])('should limit the connection as well when a timeout is given (%s)', async (_, tls, undici) => {
    const fastify = createFastify();

    await registerProxy(fastify, {
      prefix: '/branding',
      service: { name: 'odh-dashboard', namespace: 'opendatahub', port: 8943 },
      tls,
      timeout: 2000,
    });

    const options = (fastify.register as jest.Mock).mock.calls[0][1];
    expect(options.undici).toEqual(undici);
    expect(options.replyOptions.timeout).toBe(2000);
  });
});
