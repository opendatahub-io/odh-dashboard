import https from 'https';
import { AddressInfo, createServer, Socket } from 'net';
import Fastify, { FastifyInstance } from 'fastify';
import { generate } from 'selfsigned';
import { getModuleFederationConfigs } from '@odh-dashboard/app-config';
import { KubeFastifyInstance } from '../../types';
import { getUndiciTLSOptions } from '../../utils/caBundles';
import * as constants from '../../utils/constants';
import { registerProxy } from '../../utils/proxy';
import { CACHE_CONTROL_NO_STORE, rewriteNoStoreCacheHeaders } from '../../utils/securityHeaders';
import moduleFederation from '../module-federation';

jest.mock('../../utils/proxy', () => ({
  ...jest.requireActual('../../utils/proxy'),
  registerProxy: jest.fn(),
}));

jest.mock('../../utils/caBundles', () => ({
  getUndiciTLSOptions: jest.fn(),
}));

jest.mock('@odh-dashboard/app-config', () => ({
  getModuleFederationConfigs: jest.fn(() => [
    {
      name: 'mlflowEmbedded',
      backend: {
        service: { name: 'mlflow', namespace: 'redhat-ods-applications', port: 8443 },
        localService: { host: 'localhost', port: 8443 },
        authorize: true,
        tls: true,
      },
    },
  ]),
}));

type OnError = (reply: unknown, error: unknown) => void;

const createReply = () => {
  const reply = { code: jest.fn(), send: jest.fn() };
  reply.code.mockReturnValue(reply);
  reply.send.mockReturnValue(reply);
  return reply;
};

const createFastify = () =>
  ({
    register: jest.fn(),
    get: jest.fn(),
    log: { info: jest.fn(), error: jest.fn() },
  } as unknown as KubeFastifyInstance);

const getBackendOnError = async (): Promise<OnError> => {
  const fastify = createFastify();
  await moduleFederation(fastify);

  const call = (registerProxy as jest.Mock).mock.calls.find(
    ([, config]) => config.prefix === '/_mf/mlflowEmbedded',
  );
  expect(call).toBeDefined();
  return call[1].onError as OnError;
};

/** Stand-in for the `@fastify/error` instances reply-from raises. */
const proxyError = (code: string, statusCode?: number) =>
  Object.assign(new Error('Service Unavailable'), { code, statusCode });

/** Runs the handler against a real Fastify reply, so the status is really applied. */
const respondWith = async (onError: OnError, error: unknown) => {
  const app = Fastify();
  app.get('/', async (_request, reply) => {
    onError(reply, { error });
  });
  const response = await app.inject({ method: 'GET', url: '/' });
  await app.close();
  return response;
};

describe('module federation proxy error handling', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('forwards the proxy error itself rather than the { error } envelope', async () => {
    const onError = await getBackendOnError();
    const reply = createReply();
    const error = proxyError('FST_REPLY_FROM_SERVICE_UNAVAILABLE', 503);

    onError(reply, { error });

    expect(reply.send).toHaveBeenCalledWith(error);
    // Fastify takes the status off the error; no explicit code is needed.
    expect(reply.code).not.toHaveBeenCalled();
  });

  it('answers with the status the proxy raised instead of 200', async () => {
    const onError = await getBackendOnError();

    const response = await respondWith(
      onError,
      proxyError('FST_REPLY_FROM_SERVICE_UNAVAILABLE', 503),
    );

    expect(response.statusCode).toBe(503);
    expect(JSON.parse(response.body)).toMatchObject({
      statusCode: 503,
      code: 'FST_REPLY_FROM_SERVICE_UNAVAILABLE',
    });
  });

  it('propagates the status of every proxy error, not just service unavailable', async () => {
    const onError = await getBackendOnError();

    const response = await respondWith(onError, proxyError('FST_REPLY_FROM_GATEWAY_TIMEOUT', 504));

    expect(response.statusCode).toBe(504);
  });

  it('falls back to 500 when the proxy error carries no status', async () => {
    const onError = await getBackendOnError();

    const response = await respondWith(onError, proxyError('SOMETHING_ELSE'));

    expect(response.statusCode).toBe(500);
  });

  it('still converts an internal server error into a 503', async () => {
    const onError = await getBackendOnError();
    const reply = createReply();

    onError(reply, { error: proxyError('FST_REPLY_FROM_INTERNAL_SERVER_ERROR', 500) });

    expect(reply.code).toHaveBeenCalledWith(503);
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ error: 'Service Unavailable', statusCode: 503 }),
    );
  });
});

type ModuleFederationConfigs = ReturnType<typeof getModuleFederationConfigs>;

const CORE_BFF_SERVICE = { name: 'odh-dashboard', namespace: 'opendatahub' };
const CORE_BFF_SERVICE_HOSTNAME = 'odh-dashboard.opendatahub.svc';

/** Matches dashboard-operator core-bff shape with one extra header wired in for tests. */
const coreBffConfig = (port: number): ModuleFederationConfigs[number] => ({
  name: 'coreBff',
  proxyService: [
    {
      path: '/core-bff/api',
      pathRewrite: '/api',
      tls: true,
      authorize: true,
      service: { ...CORE_BFF_SERVICE, port },
      headers: { 'X-Configured-Header': 'configured-value' },
    },
  ],
});

const persesConfig: ModuleFederationConfigs[number] = {
  name: 'perses',
  proxyService: [
    {
      path: '/perses/api',
      pathRewrite: '',
      tls: true,
      authorize: false,
      service: { name: 'perses', namespace: 'observability', port: 8080 },
    },
  ],
};

const registeredOptions = (prefix: string) => {
  const call = jest
    .mocked(registerProxy)
    .mock.calls.find(([, options]) => options.prefix === prefix);
  expect(call).toBeDefined();
  return call?.[1];
};

describe('module federation proxy targets', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should send the core-bff API to the core-bff in this pod and keep its other options', async () => {
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce([coreBffConfig(8943)]);

    await moduleFederation(createFastify());

    expect(registeredOptions('/core-bff/api')).toEqual({
      prefix: '/core-bff/api',
      rewritePrefix: '/api',
      authorize: true,
      tls: true,
      service: { ...CORE_BFF_SERVICE, port: 8943 },
      local: undefined,
      headers: { 'X-Configured-Header': 'configured-value' },
      rewriteHeaders: rewriteNoStoreCacheHeaders,
      upstream: 'https://127.0.0.1:8943',
      connect: { servername: CORE_BFF_SERVICE_HOSTNAME },
      onError: expect.any(Function),
    });
  });

  it('should keep the Service address for every other module proxy', async () => {
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce([
      coreBffConfig(8943),
      persesConfig,
      {
        name: 'mlflowEmbedded',
        backend: {
          remoteEntry: '/remoteEntry.js',
          service: { name: 'mlflow', namespace: 'opendatahub', port: 8443 },
          tls: true,
        },
      },
    ]);

    await moduleFederation(createFastify());

    const perses = registeredOptions('/perses/api');
    expect(perses).toEqual({
      prefix: '/perses/api',
      rewritePrefix: '',
      authorize: false,
      tls: true,
      service: { name: 'perses', namespace: 'observability', port: 8080 },
      local: undefined,
      headers: undefined,
      rewriteHeaders: rewriteNoStoreCacheHeaders,
    });
    expect(perses).not.toHaveProperty('upstream');
    expect(perses).not.toHaveProperty('connect');
    const mlflow = registeredOptions('/_mf/mlflowEmbedded');
    expect(mlflow).not.toHaveProperty('upstream');
    expect(mlflow).not.toHaveProperty('connect');
  });

  it('should pick the core-bff by its entry name, not by the proxy path', async () => {
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce([
      {
        name: 'otherModule',
        proxyService: [
          {
            path: '/core-bff/api',
            tls: true,
            service: { name: 'other', namespace: 'opendatahub', port: 8443 },
          },
        ],
      },
    ]);

    await moduleFederation(createFastify());

    const options = registeredOptions('/core-bff/api');
    expect(options).not.toHaveProperty('upstream');
    expect(options).not.toHaveProperty('connect');
    expect(options).not.toHaveProperty('onError');
  });

  it('should use the local service target for the core-bff API in local development', async () => {
    jest.replaceProperty(constants, 'DEV_MODE', true);
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce([
      {
        name: 'coreBff',
        proxyService: [
          {
            path: '/core-bff/api',
            pathRewrite: '/api',
            tls: false,
            authorize: true,
            service: { ...CORE_BFF_SERVICE, port: 8843 },
            localService: { host: 'localhost', port: 9112 },
          },
        ],
      },
    ]);

    await moduleFederation(createFastify());

    const options = registeredOptions('/core-bff/api');
    expect(options?.upstream).toBe('http://localhost:9112');
    expect(options).not.toHaveProperty('connect');
  });
});

/** Certificates are generated on each run, so no private key is stored in the repo. */
const createCertificateAuthority = (commonName: string) =>
  generate([{ name: 'commonName', value: commonName }], {
    keyType: 'ec',
    algorithm: 'sha256',
    extensions: [
      { name: 'basicConstraints', cA: true, critical: true },
      {
        name: 'keyUsage',
        keyCertSign: true,
        cRLSign: true,
        digitalSignature: true,
        critical: true,
      },
    ],
  });

const createServerCertificate = (
  ca: Awaited<ReturnType<typeof createCertificateAuthority>>,
  hostname: string,
) =>
  generate([{ name: 'commonName', value: hostname }], {
    keyType: 'ec',
    algorithm: 'sha256',
    ca: { key: ca.private, cert: ca.cert },
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames: [{ type: 2, value: hostname }] },
    ],
  });

type UpstreamRequest = {
  method?: string;
  url?: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
};

/** Stub core-bff for this pod—a TLS listener that only accepts connections on 127.0.0.1. */
const startLoopbackCoreBff = async (certificate: { key: string; cert: string }) => {
  const requests: UpstreamRequest[] = [];
  const server = https.createServer(certificate, (request, response) => {
    let body = '';
    request.on('data', (chunk) => {
      body += chunk;
    });
    request.on('end', () => {
      requests.push({ method: request.method, url: request.url, headers: request.headers, body });
      response.writeHead(201, {
        'content-type': 'application/json',
        'cache-control': 'public, max-age=600',
      });
      response.end(JSON.stringify({ answeredBy: 'core-bff in this pod' }));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, requests };
};

/** Assembles Fastify with production proxy registration and a bare-bones kube decorator stub. */
const createProxyApp = async (configs: ModuleFederationConfigs): Promise<FastifyInstance> => {
  jest.mocked(getModuleFederationConfigs).mockReturnValueOnce(configs);
  const app = Fastify();
  app.decorate('kube', { config: { applyToRequest: async () => undefined } });
  await app.register(async (instance) => moduleFederation(instance as KubeFastifyInstance));
  await app.ready();
  return app;
};

describe('core-bff API calls over loopback', () => {
  let trustedCa: Awaited<ReturnType<typeof createCertificateAuthority>>;
  let upstream: Awaited<ReturnType<typeof startLoopbackCoreBff>> | undefined;
  let app: FastifyInstance | undefined;

  const start = async (certificate: { private: string; cert: string }) => {
    upstream = await startLoopbackCoreBff({ key: certificate.private, cert: certificate.cert });
    app = await createProxyApp([coreBffConfig(upstream.port), persesConfig]);
    return { app, upstream };
  };

  /** The connection test call the dashboard makes today (connectionTestService.ts). */
  const postConnectionTest = (proxyApp: FastifyInstance) =>
    proxyApp.inject({
      method: 'POST',
      url: '/core-bff/api/v1/connections/test?dryRun=true',
      headers: {
        [constants.USER_ACCESS_TOKEN]: 'user-token',
        'content-type': 'application/json',
      },
      payload: { type: 's3' },
    });

  const getCoreBff = (proxyApp: FastifyInstance) =>
    proxyApp.inject({
      method: 'GET',
      url: '/core-bff/api/v1/user',
      headers: { [constants.USER_ACCESS_TOKEN]: 'user-token' },
    });

  beforeAll(async () => {
    trustedCa = await createCertificateAuthority('Test service CA');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(registerProxy)
      .mockImplementation(
        jest.requireActual<typeof import('../../utils/proxy')>('../../utils/proxy').registerProxy,
      );
    // Stubbed getUndiciTLSOptions exposes just the test CA for the fake upstream.
    jest
      .mocked(getUndiciTLSOptions)
      .mockReturnValue({ connect: { ca: [Buffer.from(trustedCa.cert)] } });
  });

  afterEach(async () => {
    await app?.close();
    await new Promise<void>((resolve) => {
      if (!upstream) {
        resolve();
        return;
      }
      upstream.server.closeAllConnections();
      upstream.server.close(() => resolve());
    });
    app = undefined;
    upstream = undefined;
    jest.mocked(registerProxy).mockReset();
    jest.mocked(getUndiciTLSOptions).mockReset();
  });

  it('should be answered by the core-bff in this pod, not the Service', async () => {
    // Two upstreams: the Service name, which does not answer in this test (as another pod's
    // core-bff would not), and the loopback core-bff, which does.
    const { upstream: local, app: proxyApp } = await start(
      await createServerCertificate(trustedCa, CORE_BFF_SERVICE_HOSTNAME),
    );

    const response = await getCoreBff(proxyApp);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ answeredBy: 'core-bff in this pod' });
    expect(local.requests).toHaveLength(1);
  });

  it('should keep the path rewrite, body, headers, authorization and no-store rewrite', async () => {
    const { upstream: local, app: proxyApp } = await start(
      await createServerCertificate(trustedCa, CORE_BFF_SERVICE_HOSTNAME),
    );

    const response = await postConnectionTest(proxyApp);

    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ answeredBy: 'core-bff in this pod' });
    expect(local.requests).toEqual([
      expect.objectContaining({
        method: 'POST',
        url: '/api/v1/connections/test?dryRun=true',
        body: JSON.stringify({ type: 's3' }),
      }),
    ]);
    expect(local.requests[0].headers).toMatchObject({
      authorization: 'Bearer user-token',
      'x-configured-header': 'configured-value',
    });
    expect(response.headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
  });

  it('should answer 503 while the core-bff in this pod refuses connections', async () => {
    const { upstream: local, app: proxyApp } = await start(
      await createServerCertificate(trustedCa, CORE_BFF_SERVICE_HOSTNAME),
    );
    // As while core-bff restarts: nothing listens on its port, so the connection is refused.
    await new Promise<void>((resolve) => {
      local.server.close(() => resolve());
    });

    const response = await getCoreBff(proxyApp);

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'Service Unavailable',
      message: "Module federation service 'coreBff' is currently unavailable",
      statusCode: 503,
    });
  });

  it('should refuse a certificate issued for another name', async () => {
    const { upstream: local, app: proxyApp } = await start(
      await createServerCertificate(trustedCa, 'other-service.opendatahub.svc'),
    );

    const response = await getCoreBff(proxyApp);

    expect(response.statusCode).toBe(500);
    expect(response.json().message).toContain(
      `Host: ${CORE_BFF_SERVICE_HOSTNAME}. is not in the cert's altnames`,
    );
    expect(local.requests).toHaveLength(0);
  });

  it('should refuse a certificate from a CA that is not in the trusted bundle', async () => {
    const untrustedCa = await createCertificateAuthority('Untrusted CA');
    const { upstream: local, app: proxyApp } = await start(
      await createServerCertificate(untrustedCa, CORE_BFF_SERVICE_HOSTNAME),
    );

    const response = await getCoreBff(proxyApp);

    expect(response.statusCode).toBe(500);
    expect(response.json().message).toBe('unable to verify the first certificate');
    expect(local.requests).toHaveLength(0);
  });
});

describe('brand file pass-through registration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const brandingRegistered = () =>
    jest.mocked(registerProxy).mock.calls.some(([, options]) => options.prefix === '/branding');

  it('should send /branding to the core-bff in this pod for GET and HEAD only, with a 2 s limit', async () => {
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce([coreBffConfig(8943)]);

    await moduleFederation(createFastify());

    expect(registeredOptions('/branding')).toEqual({
      prefix: '/branding',
      rewritePrefix: '/branding',
      tls: true,
      service: { ...CORE_BFF_SERVICE, port: 8943 },
      local: undefined,
      upstream: 'https://127.0.0.1:8943',
      connect: { servername: CORE_BFF_SERVICE_HOSTNAME },
      httpMethods: ['GET', 'HEAD'],
      timeout: 2000,
      onError: expect.any(Function),
    });
  });

  it.each<[string, ModuleFederationConfigs]>([
    ['without a module federation config', []],
    ['without a core-bff entry', [persesConfig]],
    [
      'when only another entry has the core-bff API path',
      [
        {
          name: 'otherModule',
          proxyService: [
            {
              path: '/core-bff/api',
              tls: true,
              service: { name: 'other', namespace: 'opendatahub', port: 8443 },
            },
          ],
        },
      ],
    ],
  ])('should add no /branding route %s', async (_, configs) => {
    jest.mocked(getModuleFederationConfigs).mockReturnValueOnce(configs);

    await moduleFederation(createFastify());

    expect(brandingRegistered()).toBe(false);
  });
});

const BRAND_FILE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
const BRAND_FILE_HEADERS = {
  'content-type': 'image/png',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': 'public, max-age=31536000, immutable',
  'content-length': String(BRAND_FILE.length),
};

/** A hand-written SVG logo, served as core-bff serves an SVG, with a charset. */
const SVG_FILE = Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>',
);
const SVG_FILE_HEADERS = {
  'content-type': 'image/svg+xml; charset=utf-8',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  'cross-origin-resource-policy': 'same-origin',
  'cache-control': CACHE_CONTROL_NO_STORE,
  'content-length': String(SVG_FILE.length),
};

const BRAND_FILES: Record<string, { body: Buffer; headers: Record<string, string> }> = {
  '/branding/favicon.png': { body: BRAND_FILE, headers: BRAND_FILE_HEADERS },
  '/branding/logo-light.svg': { body: SVG_FILE, headers: SVG_FILE_HEADERS },
};

/** Stub core-bff for this pod that serves the brand files above, or never answers. */
const startBrandFileCoreBff = async (certificate: { key: string; cert: string }, answer = true) => {
  const requests: UpstreamRequest[] = [];
  const server = https.createServer(certificate, (request, response) => {
    requests.push({ method: request.method, url: request.url, headers: request.headers, body: '' });
    if (!answer) {
      return;
    }
    const file = BRAND_FILES[(request.url ?? '').split('?')[0]];
    if (!file) {
      response.writeHead(404);
      response.end();
      return;
    }
    response.writeHead(200, file.headers);
    response.end(request.method === 'HEAD' ? undefined : file.body);
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, requests };
};

describe('brand files over loopback', () => {
  let trustedCa: Awaited<ReturnType<typeof createCertificateAuthority>>;
  let upstream: Awaited<ReturnType<typeof startBrandFileCoreBff>> | undefined;
  let app: FastifyInstance | undefined;

  const start = async (answer = true, hostname = CORE_BFF_SERVICE_HOSTNAME) => {
    const certificate = await createServerCertificate(trustedCa, hostname);
    upstream = await startBrandFileCoreBff(
      { key: certificate.private, cert: certificate.cert },
      answer,
    );
    app = await createProxyApp([coreBffConfig(upstream.port)]);
    return { app, upstream };
  };

  beforeAll(async () => {
    trustedCa = await createCertificateAuthority('Test service CA');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    jest
      .mocked(registerProxy)
      .mockImplementation(
        jest.requireActual<typeof import('../../utils/proxy')>('../../utils/proxy').registerProxy,
      );
    jest
      .mocked(getUndiciTLSOptions)
      .mockReturnValue({ connect: { ca: [Buffer.from(trustedCa.cert)] } });
  });

  afterEach(async () => {
    await app?.close();
    await new Promise<void>((resolve) => {
      if (!upstream) {
        resolve();
        return;
      }
      upstream.server.closeAllConnections();
      upstream.server.close(() => resolve());
    });
    app = undefined;
    upstream = undefined;
    jest.mocked(registerProxy).mockReset();
    jest.mocked(getUndiciTLSOptions).mockReset();
  });

  it('should pass a brand file through with its own headers and bytes', async () => {
    const { app: proxyApp, upstream: local } = await start();

    const response = await proxyApp.inject({ method: 'GET', url: '/branding/favicon.png?v=abc' });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject(BRAND_FILE_HEADERS);
    expect(response.rawPayload).toEqual(BRAND_FILE);
    expect(local.requests).toEqual([
      expect.objectContaining({ method: 'GET', url: '/branding/favicon.png?v=abc' }),
    ]);
    expect(local.requests[0].headers.authorization).toBeUndefined();
  });

  it('should pass an SVG file through with its charset, CSP, cache policy and bytes unchanged', async () => {
    const { app: proxyApp } = await start();

    const response = await proxyApp.inject({
      method: 'GET',
      url: '/branding/logo-light.svg?v=old',
    });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject(SVG_FILE_HEADERS);
    expect(response.rawPayload).toEqual(SVG_FILE);
  });

  it('should pass HEAD through with the same headers', async () => {
    const { app: proxyApp } = await start();

    const response = await proxyApp.inject({ method: 'HEAD', url: '/branding/favicon.png?v=abc' });

    expect(response.statusCode).toBe(200);
    expect(response.headers).toMatchObject(BRAND_FILE_HEADERS);
    expect(response.rawPayload).toHaveLength(0);
  });

  it.each(['POST', 'PUT', 'DELETE'] as const)('should not pass %s through', async (method) => {
    const { app: proxyApp, upstream: local } = await start();

    const response = await proxyApp.inject({ method, url: '/branding/favicon.png' });

    expect(response.statusCode).toBe(404);
    expect(local.requests).toHaveLength(0);
  });

  it('should answer 503 without the TLS error text for a certificate issued for another name', async () => {
    const { app: proxyApp, upstream: local } = await start(true, 'other-service.opendatahub.svc');
    const logged = jest.spyOn(proxyApp.log, 'error');

    const response = await proxyApp.inject({ method: 'GET', url: '/branding/favicon.png?v=abc' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({
      error: 'Service Unavailable',
      message: "Module federation service 'coreBff' is currently unavailable",
      statusCode: 503,
    });
    expect(response.payload).not.toContain(CORE_BFF_SERVICE_HOSTNAME);
    expect(local.requests).toHaveLength(0);
    // The reason stays in the server log.
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining(
          `Host: ${CORE_BFF_SERVICE_HOSTNAME}. is not in the cert's`,
        ),
      }),
      "Brand files from module federation service 'coreBff' are unavailable",
    );
  });

  it('should answer 504 when the core-bff in this pod does not answer within 2 s', async () => {
    const { app: proxyApp } = await start(false);
    const started = Date.now();

    const response = await proxyApp.inject({ method: 'GET', url: '/branding/favicon.png?v=abc' });

    expect(response.statusCode).toBe(504);
    expect(Date.now() - started).toBeLessThan(4000);
  });

  it('should answer 504 when the core-bff in this pod stalls the TLS handshake', async () => {
    const sockets: Socket[] = [];
    // TCP connect succeeds; TLS handshake never completes.
    const stalled = createServer((socket) => {
      sockets.push(socket);
    });
    await new Promise<void>((resolve) => {
      stalled.listen(0, '127.0.0.1', resolve);
    });
    try {
      app = await createProxyApp([coreBffConfig((stalled.address() as AddressInfo).port)]);
      const started = Date.now();

      const response = await app.inject({ method: 'GET', url: '/branding/favicon.png?v=abc' });

      expect(sockets).toHaveLength(1);
      expect(response.statusCode).toBe(504);
      expect(Date.now() - started).toBeLessThan(4000);
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await new Promise<void>((resolve) => {
        stalled.close(() => resolve());
      });
    }
  }, 15000);
});
