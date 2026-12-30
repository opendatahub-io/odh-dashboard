import fs from 'fs';
import http from 'http';
import { AddressInfo } from 'net';
import path from 'path';
import ejs from 'ejs';
import { getModuleFederationConfigs } from '@odh-dashboard/app-config';
import { CSP_NONCE_PLACEHOLDER } from '@odh-dashboard/app-config/security-policy';
import root from '../root';
import {
  CACHE_CONTROL_NO_STORE,
  CSP_HEADER_REPORT_ONLY,
  CSP_MODE_ENV_VAR,
} from '../../utils/securityHeaders';

jest.mock('@odh-dashboard/app-config', () => ({
  ...jest.requireActual('@odh-dashboard/app-config'),
  getModuleFederationConfigs: jest.fn(() => []),
}));

type Handler = (request: unknown, reply: unknown) => Promise<unknown>;

const buildReply = () => {
  const headers: Record<string, string> = {};
  let sent: string | undefined;

  const reply = {
    header: (name: string, value: string) => {
      headers[name.toLowerCase()] = value;
      return reply;
    },
    getHeader: (name: string) => headers[name.toLowerCase()],
    type: (value: string) => {
      headers['content-type'] = value;
      return reply;
    },
    send: (payload: string) => {
      sent = payload;
      return reply;
    },
  };

  return { reply, headers, body: () => sent };
};

const registerRoute = async (): Promise<Handler> => {
  const handlers: Handler[] = [];
  const fastify = {
    log: { error: jest.fn() },
    get: (_path: string, handler: Handler) => handlers.push(handler),
    view: async (_page: string, data: { mfRemotesJson?: string }) =>
      `<html><head><script nonce="${CSP_NONCE_PLACEHOLDER}">x</script>` +
      `<script type="application/json">${data.mfRemotesJson ?? ''}</script></head></html>`,
  };

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await root(fastify as any);
  expect(handlers).toHaveLength(1);
  return handlers[0];
};

describe('SPA shell CSP nonce', () => {
  const originalCspMode = process.env[CSP_MODE_ENV_VAR];

  beforeEach(() => {
    // These tests read the Report-Only header. Pin the mode instead of relying on the
    // ambient environment or on the temporary unset-means-Report-Only default, which the
    // enforcement follow-up flips.
    process.env[CSP_MODE_ENV_VAR] = 'report-only';
  });

  afterEach(() => {
    if (originalCspMode === undefined) {
      delete process.env[CSP_MODE_ENV_VAR];
    } else {
      process.env[CSP_MODE_ENV_VAR] = originalCspMode;
    }
  });

  it('writes the header nonce into the document', async () => {
    const handler = await registerRoute();
    const { reply, headers, body } = buildReply();

    await handler({}, reply);

    const policy = headers[CSP_HEADER_REPORT_ONLY.toLowerCase()];
    const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];

    expect(nonce).toBeTruthy();
    expect(body()).toContain(`nonce="${nonce}"`);
    expect(body()).not.toContain(CSP_NONCE_PLACEHOLDER);
  });

  it('uses a different nonce per response', async () => {
    const handler = await registerRoute();

    const first = buildReply();
    await handler({}, first.reply);
    const second = buildReply();
    await handler({}, second.reply);

    const nonceOf = (headers: Record<string, string>) =>
      /'nonce-([^']+)'/.exec(headers[CSP_HEADER_REPORT_ONLY.toLowerCase()])?.[1];

    expect(nonceOf(first.headers)).toBeTruthy();
    expect(nonceOf(first.headers)).not.toBe(nonceOf(second.headers));
  });
});

/** Resolve the monorepo root by walking parents until pnpm-workspace.yaml exists, keeping paths stable if this spec moves. */
const findRepoRoot = (start: string): string => {
  let dir = start;
  while (dir !== path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) {
      return dir;
    }
    dir = path.dirname(dir);
  }
  throw new Error(`Could not find pnpm-workspace.yaml in ${start} or any folder above it`);
};

/**
 * The dashboard's real page, filled in the way it is served: the build writes the title and adds
 * the tab icon link, then Node's EJS view (delimiter `?`, as in app.ts) writes the federation JSON.
 */
const dashboardTemplate = path.join(findRepoRoot(__dirname), 'frontend/src/index.html');
const renderDashboardPage = (data: { mfRemotesJson?: string }): string => {
  const template = fs.readFileSync(dashboardTemplate, 'utf8');
  expect(template).toContain('<%= htmlRspackPlugin.options.title %>');
  expect(template).toContain(`nonce="${CSP_NONCE_PLACEHOLDER}"`);
  const built = template
    .replace('<%= htmlRspackPlugin.options.title %>', 'Red Hat OpenShift AI')
    .replace('</head>', '<link href="/odh-favicon.svg" rel="icon"></head>');
  return ejs.render(built, data, { delimiter: '?' });
};

type Received = { method?: string; url?: string; body: string };

/** Stand-in for the core-bff in this pod on 127.0.0.1. It brands the way core-bff does. */
const startCoreBff = async (
  status: number,
  branded = '<title>Acme &amp; Co</title><script id="branding-json" type="application/json">{"appName":"Acme \\u0026 Co"}</script>',
) => {
  const received: Received[] = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8');
    request.on('data', (chunk: string) => {
      body += chunk;
    });
    request.on('end', () => {
      received.push({ method: request.method, url: request.url, body });
      if (status !== 200) {
        response.writeHead(status);
        response.end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(body.replace(/<title>[^<]*<\/title>/, branded));
    });
  });
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address() as AddressInfo;
  return { server, port, received };
};

const coreBffConfigs = (port: number): ReturnType<typeof getModuleFederationConfigs> => [
  {
    name: 'coreBff',
    proxyService: [
      {
        path: '/core-bff/api',
        pathRewrite: '/api',
        tls: false,
        service: { name: 'odh-dashboard', namespace: 'opendatahub', port },
      },
    ],
  },
];

describe('SPA shell branding on the real dashboard page', () => {
  const originalCspMode = process.env[CSP_MODE_ENV_VAR];
  let coreBff: Awaited<ReturnType<typeof startCoreBff>> | undefined;

  const serve = async (configs: ReturnType<typeof getModuleFederationConfigs>) => {
    jest.mocked(getModuleFederationConfigs).mockReturnValue(configs);
    const handlers: Handler[] = [];
    const log = { error: jest.fn(), warn: jest.fn() };
    const fastify = {
      log,
      get: (_path: string, handler: Handler) => handlers.push(handler),
      view: async (_page: string, data: { mfRemotesJson?: string }) => renderDashboardPage(data),
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    await root(fastify as any);
    const { reply, headers, body } = buildReply();
    await handlers[0]({}, reply);
    const nonce = /'nonce-([^']+)'/.exec(headers[CSP_HEADER_REPORT_ONLY.toLowerCase()])?.[1];
    expect(nonce).toBeTruthy();
    return { headers, body: body() ?? '', nonce: nonce ?? '', log };
  };

  beforeEach(() => {
    process.env[CSP_MODE_ENV_VAR] = 'report-only';
  });

  afterEach(async () => {
    jest.mocked(getModuleFederationConfigs).mockReset().mockReturnValue([]);
    if (originalCspMode === undefined) {
      delete process.env[CSP_MODE_ENV_VAR];
    } else {
      process.env[CSP_MODE_ENV_VAR] = originalCspMode;
    }
    await new Promise<void>((resolve) => {
      if (!coreBff?.server.listening) {
        resolve();
        return;
      }
      coreBff.server.closeAllConnections();
      coreBff.server.close(() => resolve());
    });
    coreBff = undefined;
  });

  it('serves the page core-bff branded, with the nonce in every script tag and no-store', async () => {
    coreBff = await startCoreBff(200);
    const { headers, body, nonce, log } = await serve(coreBffConfigs(coreBff.port));

    expect(coreBff.received).toHaveLength(1);
    expect(coreBff.received[0]).toMatchObject({ method: 'POST', url: '/page-branding' });
    expect(coreBff.received[0].body).toContain(`nonce="${CSP_NONCE_PLACEHOLDER}"`);
    expect(coreBff.received[0].body).not.toContain(nonce);

    expect(body).toContain('<title>Acme &amp; Co</title><script id="branding-json"');
    const scriptNonces = [...body.matchAll(/<script\b[^>]*\bnonce="([^"]*)"/g)].map((m) => m[1]);
    expect(scriptNonces.length).toBeGreaterThan(0);
    expect(scriptNonces).toEqual(scriptNonces.map(() => nonce));
    expect(body).not.toContain(CSP_NONCE_PLACEHOLDER);
    expect(headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('leaves brand text that core-bff wrote with the nonce placeholder encoded as it is', async () => {
    // Brand strings from core-bff can encode the placeholder's first underscore as &#95; in HTML or
    // \u005f in JSON; nonce replacement must leave those escapes alone and not rewrite them.
    const titleText = `Acme ${CSP_NONCE_PLACEHOLDER.replace('_', '&#95;')} AI`;
    const dataText = `{"appName":"Acme ${CSP_NONCE_PLACEHOLDER.replace('_', '\\u005f')} AI"}`;
    coreBff = await startCoreBff(
      200,
      `<title>${titleText}</title><script id="branding-json" type="application/json">${dataText}</script>`,
    );
    const { body, nonce } = await serve(coreBffConfigs(coreBff.port));

    expect(body).toContain(`<title>${titleText}</title>`);
    expect(body).toContain(
      `<script id="branding-json" type="application/json">${dataText}</script>`,
    );
    expect(JSON.parse(dataText)).toEqual({ appName: `Acme ${CSP_NONCE_PLACEHOLDER} AI` });
    const scriptNonces = [...body.matchAll(/<script\b[^>]*\bnonce="([^"]*)"/g)].map((m) => m[1]);
    expect(scriptNonces.length).toBeGreaterThan(0);
    expect(scriptNonces).toEqual(scriptNonces.map(() => nonce));
    expect(body).not.toContain(CSP_NONCE_PLACEHOLDER);
  });

  it('serves the page byte for byte, with no-store and no log, when there is no brand', async () => {
    coreBff = await startCoreBff(204);
    const { headers, body, nonce, log } = await serve(coreBffConfigs(coreBff.port));

    expect(coreBff.received).toHaveLength(1);
    expect(body).toBe(
      renderDashboardPage({ mfRemotesJson: undefined }).replaceAll(CSP_NONCE_PLACEHOLDER, nonce),
    );
    expect(headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it('serves the page and logs one warning when core-bff is down', async () => {
    coreBff = await startCoreBff(200);
    const { port } = coreBff;
    await new Promise<void>((resolve) => {
      coreBff?.server.close(() => resolve());
    });
    const { body, nonce, log } = await serve(coreBffConfigs(port));

    expect(body).toBe(
      renderDashboardPage({ mfRemotesJson: undefined }).replaceAll(CSP_NONCE_PLACEHOLDER, nonce),
    );
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalledWith(
      expect.stringContaining('Page branding skipped, serving the page unbranded: '),
    );
  });

  it('makes no branding call without a core-bff proxy in the module federation config', async () => {
    coreBff = await startCoreBff(200);
    const { headers, body, nonce, log } = await serve([]);

    expect(coreBff.received).toHaveLength(0);
    expect(body).toBe(
      renderDashboardPage({ mfRemotesJson: undefined }).replaceAll(CSP_NONCE_PLACEHOLDER, nonce),
    );
    expect(headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
    expect(log.warn).not.toHaveBeenCalled();
  });
});
