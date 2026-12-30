import http from 'http';
import https from 'https';
import { AddressInfo } from 'net';
import type { FastifyBaseLogger } from 'fastify';
import { generate } from 'selfsigned';
import type { ModuleFederationConfig } from '@odh-dashboard/app-config';
import { getTrustedCAs } from '../caBundles';
import {
  brandPage,
  getBrandingAddress,
  MAX_PAGE_BRANDING_CHARS,
  PAGE_BRANDING_PATH,
  PAGE_BRANDING_TIMEOUT_MS,
} from '../pageBranding';

jest.mock('../caBundles', () => ({
  getTrustedCAs: jest.fn(),
}));

const PAGE = '<html><head><title>Red Hat OpenShift AI</title></head></html>';
const BRANDED = '<html><head><title>Acme</title></head></html>';
const SKIPPED = 'Page branding skipped, serving the page unbranded: ';

type Received = { method?: string; url?: string; type?: string; body: string };
type Respond = (response: http.ServerResponse) => void;

/** Stand-in for the core-bff in this pod: a listener on 127.0.0.1 that answers with `respond`. */
const startCoreBff = async (respond: Respond, certificate?: { key: string; cert: string }) => {
  const received: Received[] = [];
  const handler: http.RequestListener = (request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      received.push({
        method: request.method,
        url: request.url,
        type: request.headers['content-type'],
        body,
      });
      respond(response);
    });
  };
  const server = certificate
    ? https.createServer(certificate, handler)
    : http.createServer(handler);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, received };
};

type CoreBff = Awaited<ReturnType<typeof startCoreBff>>;

const stop = (coreBff: CoreBff | undefined) =>
  new Promise<void>((resolve) => {
    if (!coreBff?.server.listening) {
      resolve();
      return;
    }
    coreBff.server.closeAllConnections();
    coreBff.server.close(() => resolve());
  });

const createLog = () => ({ warn: jest.fn() } as unknown as FastifyBaseLogger & { warn: jest.Mock });

const answer =
  (status: number, type?: string, body = ''): Respond =>
  (response) => {
    response.writeHead(status, type ? { 'content-type': type } : {});
    response.end(body);
  };

describe('brandPage', () => {
  let coreBff: CoreBff | undefined;

  const send = async (respond: Respond, page = PAGE) => {
    coreBff = await startCoreBff(respond);
    const log = createLog();
    const html = await brandPage({ upstream: `http://127.0.0.1:${coreBff.port}` }, page, log);
    return { html, log, received: coreBff.received };
  };

  afterEach(async () => {
    await stop(coreBff);
    coreBff = undefined;
  });

  it('sends the page to the page route and serves the branded page it gets back', async () => {
    const { html, log, received } = await send(answer(200, 'text/plain; charset=utf-8', BRANDED));

    expect(html).toBe(BRANDED);
    expect(received).toEqual([
      { method: 'POST', url: PAGE_BRANDING_PATH, type: 'text/html; charset=utf-8', body: PAGE },
    ]);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([
    ['no brand', answer(204)],
    ['a 404', answer(404, 'application/json', '{}')],
    ['a 404 with an HTML body', answer(404, 'text/html', '<html></html>')],
    ['a core-bff without the route (its page fallback)', answer(200, 'text/html', '<html></html>')],
    [
      'a core-bff without the route and without index.html',
      answer(500, 'text/plain; charset=utf-8', 'document unavailable\n'),
    ],
  ])('serves the page unchanged and logs nothing for %s', async (_, respond) => {
    const { html, log } = await send(respond);

    expect(html).toBe(PAGE);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it.each([
    [500, 'application/json', '{}'],
    [413, 'application/json', '{}'],
    [405, 'application/json', '{}'],
    [503, undefined, ''],
    [503, 'text/html', '<html></html>'],
    [500, 'text/html', '<html></html>'],
    [500, 'text/plain', 'upstream failed'],
    [503, 'text/plain', 'document unavailable\n'],
  ])(
    'serves the page unchanged and logs one warning when core-bff answers %s %s',
    async (status, type, body) => {
      const { html, log } = await send(answer(status, type, body));

      expect(html).toBe(PAGE);
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(`${SKIPPED}core-bff answered ${status}`);
    },
  );

  it('serves the page unchanged and logs one warning when core-bff is slow', async () => {
    const started = Date.now();
    const { html, log } = await send(() => undefined);

    expect(html).toBe(PAGE);
    expect(Date.now() - started).toBeLessThan(PAGE_BRANDING_TIMEOUT_MS + 1000);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      `${SKIPPED}no answer within ${PAGE_BRANDING_TIMEOUT_MS} ms`,
    );
  });

  it('serves the page unchanged and logs one warning when core-bff is down', async () => {
    coreBff = await startCoreBff(answer(200, 'text/plain', BRANDED));
    const upstream = `http://127.0.0.1:${coreBff.port}`;
    await stop(coreBff);
    const log = createLog();

    const html = await brandPage({ upstream }, PAGE, log);

    expect(html).toBe(PAGE);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining(`${SKIPPED}connect ECONNREFUSED`),
    );
  });

  // A localhost address can resolve to both ::1 and 127.0.0.1; when both refuse, Node rejects with
  // an AggregateError whose message is empty, so the reason comes from its code.
  it('names the reason when core-bff is down at a localhost address', async () => {
    coreBff = await startCoreBff(answer(200, 'text/plain', BRANDED));
    const upstream = `http://localhost:${coreBff.port}`;
    await stop(coreBff);
    const log = createLog();

    const html = await brandPage({ upstream }, PAGE, log);

    expect(html).toBe(PAGE);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/unbranded: .*ECONNREFUSED/));
  });

  it('does not send a page over 4 Mi characters', async () => {
    const page = 'x'.repeat(MAX_PAGE_BRANDING_CHARS + 1);
    const { html, log, received } = await send(answer(200, 'text/plain', BRANDED), page);

    expect(html).toBe(page);
    expect(received).toHaveLength(0);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });
});

/** Certificates are generated on each run, as in module-federation.spec.ts. */
const createCertificateAuthority = () =>
  generate([{ name: 'commonName', value: 'Test service CA' }], {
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

describe('brandPage over TLS', () => {
  const servername = 'odh-dashboard.opendatahub.svc';
  let ca: Awaited<ReturnType<typeof createCertificateAuthority>>;
  let coreBff: CoreBff | undefined;

  beforeAll(async () => {
    ca = await createCertificateAuthority();
  });

  beforeEach(() => {
    jest.mocked(getTrustedCAs).mockReturnValue([Buffer.from(ca.cert)]);
  });

  afterEach(async () => {
    await stop(coreBff);
    coreBff = undefined;
  });

  const send = async (hostname: string) => {
    const certificate = await createServerCertificate(ca, hostname);
    coreBff = await startCoreBff(answer(200, 'text/plain', BRANDED), {
      key: certificate.private,
      cert: certificate.cert,
    });
    const log = createLog();
    const html = await brandPage(
      { upstream: `https://127.0.0.1:${coreBff.port}`, connect: { servername } },
      PAGE,
      log,
    );
    return { html, log };
  };

  it('checks the certificate against the Service name', async () => {
    const { html, log } = await send(servername);

    expect(html).toBe(BRANDED);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('refuses a certificate issued for another name', async () => {
    const { html, log } = await send('other-service.opendatahub.svc');

    expect(html).toBe(PAGE);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining(`Host: ${servername}. is not in the cert's altnames`),
    );
  });

  it('passes rejectUnauthorized: true and the Service name to https.request', async () => {
    const request = jest.spyOn(https, 'request');
    try {
      await send(servername);

      expect(request).toHaveBeenCalledTimes(1);
      expect(request).toHaveBeenCalledWith(
        expect.any(URL),
        expect.objectContaining({ rejectUnauthorized: true, servername }),
        expect.any(Function),
      );
    } finally {
      request.mockRestore();
    }
  });
});

describe('getBrandingAddress', () => {
  const coreBffApi = {
    path: '/core-bff/api',
    pathRewrite: '/api',
    tls: false,
    service: { name: 'odh-dashboard', namespace: 'opendatahub', port: 8843 },
  };

  it('is the core-bff in this pod when the core-bff entry has an API proxy', () => {
    expect(getBrandingAddress([{ name: 'coreBff', proxyService: [coreBffApi] }])).toEqual({
      upstream: 'http://127.0.0.1:8843',
    });
  });

  it.each<[string, ModuleFederationConfig[]]>([
    ['there is no module federation config', []],
    [
      'there is no core-bff entry',
      [{ name: 'perses', proxyService: [{ ...coreBffApi, path: '/perses/api' }] }],
    ],
    [
      'the core-bff entry has no API proxy',
      [{ name: 'coreBff', proxyService: [{ ...coreBffApi, path: '/other' }] }],
    ],
    [
      'another entry has the core-bff API path',
      [{ name: 'otherModule', proxyService: [coreBffApi] }],
    ],
  ])('is undefined (branding off) when %s', (_, configs) => {
    expect(getBrandingAddress(configs)).toBeUndefined();
  });
});
