import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { fastify, FastifyInstance } from 'fastify';
import {
  buildContentSecurityPolicy,
  CSP_NONCE_PLACEHOLDER,
  SEGMENT_TELEMETRY_ORIGIN,
} from '@odh-dashboard/app-config/security-policy';
import {
  CACHE_CONTROL_NO_STORE,
  CROSS_ORIGIN_OPENER_POLICY,
  REFERRER_POLICY,
  X_CONTENT_TYPE_OPTIONS,
  X_DNS_PREFETCH_CONTROL,
  X_FRAME_OPTIONS,
} from '../utils/securityHeaders';

/**
 * Guards the SPA-serving wiring in `app.ts` — `@fastify/static` (v6 -> v10) and
 * `@fastify/view` (v9 -> v12). Both are major bumps whose APIs changed, and neither is
 * covered by the Cypress suite: local dev serves assets from the webpack dev server on
 * :4010, so the backend's own static/view path only runs in production.
 *
 * `setHeaders` in particular changed signature — the old `(res) => res.setHeader(...)`
 * form makes every asset request return 500 on v10, which would break the whole app.
 *
 * `register-routes` is mocked so this needs no cluster. The mock still registers the real
 * root route inside `initializeApp`, because `reply.view` is decorated only within that
 * encapsulation — registering it as a sibling would not reproduce production.
 */
describe('app static and view wiring', () => {
  let publicDir: string;
  let app: FastifyInstance;

  const HASHED_ASSET = 'app.db5954bb8ab62ecf.js';
  const SCRIPT_BREAKOUT = '</script><script>window.__xss = true</script>';
  const originalModuleFederationConfig = process.env.MODULE_FEDERATION_CONFIG;

  beforeAll(() => {
    publicDir = fs.mkdtempSync(path.join(os.tmpdir(), 'odh-app-spec-'));
    // Mirrors frontend/src/index.html — ejs delimiter is '?' (set in app.ts)
    fs.writeFileSync(
      path.join(publicDir, 'index.html'),
      '<!doctype html><html><head><script nonce="' +
        CSP_NONCE_PLACEHOLDER +
        '">1</script><script id="mf-remotes-json" type="application/json"><?- mfRemotesJson ?></script></head><body>app</body></html>',
    );
    fs.writeFileSync(path.join(publicDir, HASHED_ASSET), 'console.log(1);');
    fs.writeFileSync(path.join(publicDir, 'vendor.js'), 'console.log(2);');
    fs.writeFileSync(path.join(publicDir, 'logo.png'), 'png');
    fs.writeFileSync(path.join(publicDir, 'rhoai-favicon.svg'), '<svg/>');
    fs.mkdirSync(path.join(publicDir, 'sub'));
    fs.writeFileSync(path.join(publicDir, 'sub', 'test.html'), '<html><body>stub</body></html>');
  });

  afterAll(() => {
    fs.rmSync(publicDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    jest.resetModules();
    // publicDir is resolved when app.ts is first evaluated, so set it before requiring.
    process.env.ODH_STATIC_DIR = publicDir;
    process.env.MODULE_FEDERATION_CONFIG = JSON.stringify([
      {
        name: 'testRemote',
        backend: {
          remoteEntry: SCRIPT_BREAKOUT,
          service: { name: 'test-service', namespace: 'test-namespace', port: 8080 },
        },
      },
    ]);
    // registerRoutes must register the root route *inside* initializeApp's context, as it
    // does in production — `reply.view` is only decorated within that encapsulation.
    jest.doMock('../register-routes', () => ({
      registerPlugins: jest.fn().mockResolvedValue(undefined),
      registerRoutes: jest.fn(async (instance: FastifyInstance) => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        await instance.register(require('../routes/root').default);
        instance.get('/api/health', async () => ({ status: 'ok' }));
        instance.get('/api/status', async () => ({ userName: 'test' }));
        // Minimal WebSocket route for 101 header testing (no auth required).
        instance.get('/ws-header-test', { websocket: true }, (socket) => {
          socket.close();
        });
      }),
    }));

    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { initializeApp } = require('../app');

    app = fastify();
    await app.register(initializeApp);
    await app.ready();
  });

  afterEach(async () => {
    await app.close();
    delete process.env.ODH_STATIC_DIR;
    if (originalModuleFederationConfig === undefined) {
      delete process.env.MODULE_FEDERATION_CONFIG;
    } else {
      process.env.MODULE_FEDERATION_CONFIG = originalModuleFederationConfig;
    }
  });

  describe('security headers', () => {
    const expectBrowserSecurityHeaders = (headers: Record<string, unknown>): void => {
      expect(headers['x-content-type-options']).toBe(X_CONTENT_TYPE_OPTIONS);
      expect(headers['cross-origin-opener-policy']).toBe(CROSS_ORIGIN_OPENER_POLICY);
      expect(headers['x-frame-options']).toBe(X_FRAME_OPTIONS);
      expect(headers['x-dns-prefetch-control']).toBe(X_DNS_PREFETCH_CONTROL);
      expect(headers['referrer-policy']).toBe(REFERRER_POLICY);
    };

    const nonceOf = (policy: unknown): string =>
      /'nonce-([^']+)'/.exec(String(policy ?? ''))?.[1] ?? '';

    // Every response carries its own nonce, in the header and in the document body.
    const expectEnforcingCsp = (headers: Record<string, unknown>): string => {
      const policy = headers['content-security-policy'];
      const nonce = nonceOf(policy);
      expect(nonce).not.toBe('');
      expect(policy).toBe(buildContentSecurityPolicy(nonce));
      return nonce;
    };

    const expectReportOnlyCsp = (headers: Record<string, unknown>): string => {
      const policy = headers['content-security-policy-report-only'];
      const nonce = nonceOf(policy);
      expect(nonce).not.toBe('');
      expect(policy).toBe(buildContentSecurityPolicy(nonce));
      expect(headers['content-security-policy']).toBeUndefined();
      return nonce;
    };

    const expectNoCsp = (headers: Record<string, unknown>): void => {
      expect(headers['content-security-policy']).toBeUndefined();
      expect(headers['content-security-policy-report-only']).toBeUndefined();
    };

    it('should set browser security headers and no-store on HTML', async () => {
      delete process.env.CSP_MODE;
      const response = await app.inject({ method: 'GET', url: '/projects' });

      expect(response.statusCode).toBe(200);
      expectBrowserSecurityHeaders(response.headers);
      const nonce = expectReportOnlyCsp(response.headers);
      expect(response.body).toContain(`nonce="${nonce}"`);
      expect(response.body).not.toContain(CSP_NONCE_PLACEHOLDER);
      expect(response.headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
    });

    it('should default to Report-Only on the SPA shell', async () => {
      delete process.env.CSP_MODE;
      const response = await app.inject({ method: 'GET', url: '/' });

      expect(response.statusCode).toBe(200);
      expectReportOnlyCsp(response.headers);
      expect(response.headers['content-security-policy-report-only']).toContain(
        SEGMENT_TELEMETRY_ORIGIN,
      );
    });

    it('should send the enforcing header when CSP_MODE=enforce', async () => {
      const originalMode = process.env.CSP_MODE;
      process.env.CSP_MODE = 'enforce';
      try {
        const response = await app.inject({ method: 'GET', url: '/projects' });

        expect(response.statusCode).toBe(200);
        expectEnforcingCsp(response.headers);
        expect(response.headers['content-security-policy-report-only']).toBeUndefined();
      } finally {
        if (originalMode === undefined) {
          delete process.env.CSP_MODE;
        } else {
          process.env.CSP_MODE = originalMode;
        }
      }
    });

    it('should send the Report-Only header when CSP_MODE=report-only', async () => {
      const originalMode = process.env.CSP_MODE;
      process.env.CSP_MODE = 'report-only';
      try {
        const response = await app.inject({ method: 'GET', url: '/projects' });

        expect(response.statusCode).toBe(200);
        expectReportOnlyCsp(response.headers);
      } finally {
        if (originalMode === undefined) {
          delete process.env.CSP_MODE;
        } else {
          process.env.CSP_MODE = originalMode;
        }
      }
    });

    it('should fail closed to the enforcing header for an unknown CSP_MODE', async () => {
      const originalMode = process.env.CSP_MODE;
      process.env.CSP_MODE = 'off';
      try {
        const response = await app.inject({ method: 'GET', url: '/projects' });

        expectEnforcingCsp(response.headers);
      } finally {
        if (originalMode === undefined) {
          delete process.env.CSP_MODE;
        } else {
          process.env.CSP_MODE = originalMode;
        }
      }
    });

    it('should not set a CSP on non-document responses', async () => {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      const hashed = await app.inject({ method: 'GET', url: `/${HASHED_ASSET}` });
      const unhashed = await app.inject({ method: 'GET', url: '/vendor.js' });
      const image = await app.inject({ method: 'GET', url: '/logo.png' });

      for (const response of [health, hashed, unhashed, image]) {
        expectNoCsp(response.headers);
      }
    });

    // Only the SPA entry document gets the policy. Other HTML files are static assets
    // handed over verbatim by @fastify/static, and the Go core-bff mirrors this.
    it('should not set a CSP on static HTML files other than the entry document', async () => {
      const response = await app.inject({ method: 'GET', url: '/sub/test.html' });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      expectBrowserSecurityHeaders(response.headers);
      expectNoCsp(response.headers);
    });

    it('should keep host static file cache policies', async () => {
      const hashed = await app.inject({ method: 'GET', url: `/${HASHED_ASSET}` });
      const unhashed = await app.inject({ method: 'GET', url: '/vendor.js' });
      const image = await app.inject({ method: 'GET', url: '/logo.png' });

      expectBrowserSecurityHeaders(hashed.headers);
      expect(hashed.headers['cache-control']).toBe('public, max-age=31536000, immutable');
      expect(unhashed.headers['cache-control']).toBe('no-cache');
      expect(image.headers['cache-control']).toBe('public, max-age=86400');
    });

    it('should set no-store on API responses', async () => {
      const health = await app.inject({ method: 'GET', url: '/api/health' });
      const status = await app.inject({ method: 'GET', url: '/api/status' });

      for (const response of [health, status]) {
        expectBrowserSecurityHeaders(response.headers);
        expect(response.headers['cache-control']).toBe(CACHE_CONTROL_NO_STORE);
      }
      expect(health.json()).toEqual({ status: 'ok' });
    });
  });

  describe('WebSocket 101 security headers', () => {
    it('should include nosniff on WebSocket upgrade responses', async () => {
      const address = await app.listen({ port: 0 });
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const WebSocket = require('ws') as typeof import('ws');

      await new Promise<void>((resolve, reject) => {
        const ws = new WebSocket(`${address.replace('http', 'ws')}/ws-header-test`);

        ws.on('upgrade', (response: { headers: Record<string, string> }) => {
          try {
            expect(response.headers['x-content-type-options']).toBe(X_CONTENT_TYPE_OPTIONS);
            resolve();
          } catch (err) {
            reject(err);
          } finally {
            ws.close();
          }
        });

        ws.on('error', (err: Error) => {
          reject(new Error(`WebSocket connection error: ${err.message}`));
        });
      });
    });
  });

  describe('@fastify/static cache headers', () => {
    it('should serve a hashed asset as immutable', async () => {
      const response = await app.inject({ method: 'GET', url: `/${HASHED_ASSET}` });

      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    });

    it('should serve an unhashed script as no-cache', async () => {
      const response = await app.inject({ method: 'GET', url: '/vendor.js' });

      expect(response.statusCode).toBe(200);
      expect(response.headers['cache-control']).toBe('no-cache');
    });

    it.each(['/logo.png', '/rhoai-favicon.svg'])(
      'should serve the unhashed image %s with a short cache',
      async (url) => {
        const response = await app.inject({ method: 'GET', url });

        expect(response.statusCode).toBe(200);
        expect(response.headers['cache-control']).toBe('public, max-age=86400');
      },
    );

    it('should not 500 while applying setHeaders', async () => {
      // The v6 `(res) => res.setHeader(...)` form throws on v10 and 500s every asset.
      const response = await app.inject({ method: 'GET', url: `/${HASHED_ASSET}` });

      expect(response.statusCode).not.toBe(500);
    });

    it('should 500 every asset with the v6 setHeaders form', async () => {
      const legacy = fastify();
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      await legacy.register(require('@fastify/static'), {
        root: publicDir,
        wildcard: false,
        index: false,
        setHeaders: (res: { setHeader: (name: string, value: string) => void }) => {
          res.setHeader('Cache-Control', 'no-cache');
        },
      });
      await legacy.ready();

      const response = await legacy.inject({ method: 'GET', url: `/${HASHED_ASSET}` });

      expect(response.statusCode).toBe(500);

      await legacy.close();
    });

    it('should serve /index.html through the SPA route so it carries the policy', async () => {
      // globIgnore keeps index.html off the static plugin, so this hit reaches the same
      // route as `/` and a deep link — the only place the CSP is applied.
      delete process.env.CSP_MODE;
      const response = await app.inject({ method: 'GET', url: '/index.html' });

      expect(response.statusCode).toBe(200);
      expect(response.headers['content-type']).toContain('text/html');
      const policy = String(response.headers['content-security-policy-report-only'] ?? '');
      const nonce = /'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce).toBeTruthy();
      expect(policy).toBe(buildContentSecurityPolicy(nonce));
      expect(response.body).toContain(`nonce="${nonce}"`);
    });

    it('should not auto-serve index.html for the static root', async () => {
      // `index: false` — '/' must fall through to the view route, not the static plugin.
      const response = await app.inject({ method: 'GET', url: '/' });

      expect(response.headers['cache-control']).toBe(
        'no-cache, no-store, private, max-age=0, must-revalidate',
      );
    });
  });

  describe('@fastify/view EJS rendering', () => {
    it('should render index.html for an SPA deep link', async () => {
      const response = await app.inject({ method: 'GET', url: '/projects' });

      expect(response.statusCode).toBe(200);
      expect(response.body).toContain('mf-remotes-json');
      expect(response.headers['cache-control']).toBe(
        'no-cache, no-store, private, max-age=0, must-revalidate',
      );
    });

    it('should interpolate the template rather than emit raw EJS tags', async () => {
      const response = await app.inject({ method: 'GET', url: '/projects' });

      expect(response.statusCode).toBe(200);
      expect(response.body).not.toContain('<?');
      expect(response.body).not.toContain('mfRemotesJson');
    });

    it('should render federation configuration without allowing a script breakout', async () => {
      const response = await app.inject({ method: 'GET', url: '/projects' });
      const jsonMatch = response.body.match(
        /<script id="mf-remotes-json" type="application\/json">(.*?)<\/script>/,
      );

      expect(response.statusCode).toBe(200);
      // Two script elements: the inline bootstrap and the JSON data block.
      expect(response.body.match(/<script/g)).toHaveLength(2);
      expect(response.body).not.toContain(SCRIPT_BREAKOUT);
      expect(jsonMatch).not.toBeNull();
      expect(JSON.parse(jsonMatch?.[1] ?? '')).toEqual([
        { name: 'testRemote', remoteEntry: SCRIPT_BREAKOUT },
      ]);
    });
  });
});
