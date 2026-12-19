/**
 * Local dev smoke tests: assert that the stack started by `pnpm run dev` really serves.
 *
 * Opt-in — these tests talk to already-running dev servers:
 *
 *   KUBECONFIG=scripts/local-dev/kubeconfig.yaml pnpm run dev   # terminal 1
 *   pnpm run test:local-dev-smoke                               # terminal 2
 *
 * CI runs the same pair in .github/workflows/wip-package-json-run-targets.yml. The fixture
 * kubeconfig is what lets the backend boot on a machine with no cluster; /api/health only
 * asserts that a kube context exists, which the fixture provides.
 *
 * Override the endpoints with ODH_LOCAL_DEV_SMOKE_FRONTEND_URL / ..._BACKEND_URL and the
 * readiness budget with ODH_LOCAL_DEV_SMOKE_TIMEOUT_MS (default 8 minutes: a cold rspack
 * dev compile is the slow part).
 */

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const TIMEOUT_MS = Number(process.env.ODH_LOCAL_DEV_SMOKE_TIMEOUT_MS ?? 8 * 60 * 1000);
const BACKEND_URL = process.env.ODH_LOCAL_DEV_SMOKE_BACKEND_URL ?? 'http://localhost:4000';
const FRONTEND_URL = process.env.ODH_LOCAL_DEV_SMOKE_FRONTEND_URL ?? 'http://localhost:4010';

const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Poll a URL until it answers with an acceptable status. Dev servers open their port before
 * the first compile finishes, so tests wait for content rather than for a listening socket.
 */
async function waitForHttp(url, { acceptStatus = () => true } = {}) {
  const deadline = Date.now() + TIMEOUT_MS;
  let lastOutcome = 'no response yet';

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (acceptStatus(response.status)) {
        return response;
      }
      lastOutcome = `HTTP ${response.status}`;
      await response.body?.cancel();
    } catch (error) {
      lastOutcome = error.message;
    }
    await sleep(1000);
  }

  throw new Error(`timed out after ${TIMEOUT_MS}ms waiting for ${url} (last: ${lastOutcome})`);
}

async function readJson(response, description) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${description} returned non-JSON body: ${text.slice(0, 200)}`);
  }
}

describe(
  'local dev stack',
  {
    skip:
      process.env.ODH_LOCAL_DEV_SMOKE !== '1' &&
      'set ODH_LOCAL_DEV_SMOKE=1 with `pnpm run dev` running',
  },
  () => {
    it('backend dev server answers /api/health', { timeout: TIMEOUT_MS + 15_000 }, async () => {
      const response = await waitForHttp(`${BACKEND_URL}/api/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await readJson(response, 'backend /api/health'), { health: 'ok' });
    });

    it('frontend dev server serves the SPA shell', { timeout: TIMEOUT_MS + 15_000 }, async () => {
      const response = await waitForHttp(`${FRONTEND_URL}/`);
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type') ?? '', /text\/html/);

      const html = await response.text();
      assert.match(html, /id="root"/, 'index.html should contain the React root element');
      assert.match(html, /<script[^>]+src="\/app\.js"/, 'index.html should load the dev bundle');
    });

    it(
      'frontend dev server serves the compiled bundle',
      { timeout: TIMEOUT_MS + 15_000 },
      async () => {
        const response = await waitForHttp(`${FRONTEND_URL}/app.js`);
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type') ?? '', /javascript/);

        // The dev bundle is tens of MB; a few KB proves devMiddleware is serving real output
        // without pulling the whole bundle over the wire in every smoke run.
        const reader = response.body?.getReader();
        assert.ok(reader, 'expected a readable body for /app.js');
        const { value } = await reader.read();
        await reader.cancel();
        assert.ok(value && value.byteLength > 1024, 'expected a non-empty bundle chunk');
      },
    );

    it('frontend proxies /api to the local backend', { timeout: TIMEOUT_MS + 15_000 }, async () => {
      const response = await waitForHttp(`${FRONTEND_URL}/api/health`);
      assert.equal(response.status, 200);
      assert.deepEqual(await readJson(response, 'proxied /api/health'), { health: 'ok' });
    });
  },
);
