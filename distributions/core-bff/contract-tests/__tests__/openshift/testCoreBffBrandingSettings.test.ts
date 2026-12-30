/**
 * @jest-environment node
 */
import { resolve } from 'path';
import {
  ContractApiClient,
  startGoTestFixture,
  type GoTestFixture,
} from '@odh-dashboard/contract-tests';
import {
  apiClient,
  unauthenticatedClient,
  restrictedClient,
  apiSchema,
  expectSuccess,
  expectError,
} from '../helpers';

type BrandSettingsFile = { key: string; contentType: string; size: number; sha256: string };

type BrandSettings = {
  productName: string;
  portalName: string;
  aboutText: string;
  files: Record<string, BrandSettingsFile>;
  resourceVersion: string;
  changedAt: string;
  status: { state: string; message: string };
};

const settingsPath = '/api/v1/branding/settings';
const filePath = (slot: string) => `${settingsPath}/files/${slot}`;

type FormPart = { name: string; value: string | Buffer; fileName?: string };

// multipart builds a multipart/form-data body by hand, so the test controls every part.
const multipart = (parts: FormPart[]): { body: Buffer; contentType: string } => {
  const boundary = 'contract-test-boundary';
  const chunks: Buffer[] = [];
  for (const part of parts) {
    const disposition = part.fileName
      ? `form-data; name="${part.name}"; filename="${part.fileName}"`
      : `form-data; name="${part.name}"`;
    const type = part.fileName ? 'Content-Type: application/octet-stream\r\n' : '';
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: ${disposition}\r\n${type}\r\n`));
    chunks.push(Buffer.isBuffer(part.value) ? part.value : Buffer.from(part.value));
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` };
};

const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x07]);

// noVersion is the precondition for the empty version a missing ConfigMap reads as.
const noVersion = { 'If-None-Match': '*' };

const save = (
  client: ContractApiClient,
  path: string,
  ifMatch: string,
  parts: FormPart[],
  preconditions: Record<string, string> = {},
) => {
  const { body, contentType } = multipart(parts);
  const headers: Record<string, string> = { 'Content-Type': contentType, ...preconditions };
  if (ifMatch) {
    headers['If-Match'] = ifMatch;
  }
  return client.put(path, body, { headers });
};

const reset = (
  client: ContractApiClient,
  path: string,
  ifMatch: string,
  preconditions: Record<string, string> = {},
) => {
  const headers: Record<string, string> = { ...preconditions };
  if (ifMatch) {
    headers['If-Match'] = ifMatch;
  }
  return client.delete(path, { headers });
};

// brandedPage sends a page with its own title through core-bff, as Node does with the dashboard's.
const brandedPage = async (client: ContractApiClient, prefix: string): Promise<unknown> => {
  const { response } = expectSuccess(
    await client.post(`${prefix}/page-branding`, '<head><title>Own title</title></head>', {
      headers: { 'Content-Type': 'text/html' },
    }),
  );
  return response.data;
};

// resetStore clears the brand under path and returns the version of the empty ConfigMap, so a test
// does not depend on what the tests before it stored.
const resetStore = async (client: ContractApiClient, path: string): Promise<string> => {
  const loaded = expectSuccess(await client.get(path)).response.data as BrandSettings;
  expectSuccess(await reset(client, path, loaded.resourceVersion));
  return (expectSuccess(await client.get(path)).response.data as BrandSettings).resourceVersion;
};

const errorMessage = (data: unknown): string =>
  (data as { error: { message: string } }).error.message;

const noPrecondition =
  'send If-Match with the resourceVersion you loaded, or If-None-Match: * when it was empty; reload the branding settings and try again';
const changed =
  'the branding settings were changed since they were loaded; reload them and try again';

// This run starts core-bff with --branding-ui=dashboard, so the settings API exists.
describe('Core BFF Branding settings - dashboard', () => {
  it('should return the stored settings to an admin', async () => {
    const result = expectSuccess(await apiClient.get(settingsPath));
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const settings = result.response.data as BrandSettings;
    expect(settings.productName).toBe('');
    expect(settings.portalName).toBe('Acme Model Portal');
    expect(settings.aboutText).toBe('Acme AI Cloud is the AI platform for Acme.');
    expect(Object.keys(settings.files).toSorted()).toEqual(['favicon', 'logoLight']);
    expect(settings.files.logoLight).toMatchObject({
      key: 'logo-light.png',
      contentType: 'image/png',
    });
    expect(settings.files.favicon).toMatchObject({ key: 'favicon.png', contentType: 'image/png' });
    for (const file of Object.values(settings.files)) {
      expect(file.size).toBeGreaterThan(0);
      expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
    }
    expect(settings.resourceVersion).not.toBe('');
    expect(settings.status).toEqual({ state: 'Live', message: '' });
  });

  it('should serve each stored file without caching', async () => {
    const { response } = expectSuccess(await apiClient.get(settingsPath));
    const settings = response.data as BrandSettings;
    for (const [slot, stored] of Object.entries(settings.files)) {
      const file = expectSuccess(await apiClient.get(filePath(slot)));
      const { headers } = file.response;
      expect(headers['content-type']).toBe(stored.contentType);
      expect(headers['content-length']).toBe(String(stored.size));
      expect(headers['cache-control']).toBe(
        'no-cache, no-store, private, max-age=0, must-revalidate',
      );
      expect(headers['x-content-type-options']).toBe('nosniff');
      expect(headers['content-security-policy']).toBe(
        "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      );
      expect(headers['cross-origin-resource-policy']).toBe('same-origin');
    }
  });

  it('should return 404 for an empty or unknown slot', async () => {
    for (const slot of ['logoDark', 'portalFavicon', 'logo-light.png', 'unknown']) {
      const error = expectError(await apiClient.get(filePath(slot)), 404);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BFFNotFound/content/application~1json/schema',
        status: 404,
      });
    }
  });

  it('should return 403 to a user who is not an admin', async () => {
    for (const path of [settingsPath, filePath('logoLight')]) {
      const error = expectError(await restrictedClient.get(path), 403);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BFFForbidden/content/application~1json/schema',
        status: 403,
      });
    }
  });

  it('should return 401 without a token', async () => {
    for (const path of [settingsPath, filePath('logoLight')]) {
      const error = expectError(await unauthenticatedClient.get(path), 401);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/Unauthorized/content/application~1json/schema',
        status: 401,
      });
    }
  });
});

// Saves and resets that this mock core-bff refuses before it writes, so the stored brand above
// stays as it is.
describe('Core BFF Branding settings - refused writes', () => {
  let version = '';

  beforeAll(async () => {
    const { response } = expectSuccess(await apiClient.get(settingsPath));
    version = (response.data as BrandSettings).resourceVersion;
  });

  it('should refuse a save or reset without one precondition or with one that does not hold', async () => {
    const cases: [string, Record<string, string>, string][] = [
      ['', {}, noPrecondition],
      [version, noVersion, noPrecondition],
      ['', { 'If-None-Match': version }, noPrecondition],
      ['', noVersion, changed],
      ['0', {}, changed],
      [`"${version}"`, {}, changed],
    ];
    for (const [ifMatch, preconditions, message] of cases) {
      for (const result of [
        await save(
          apiClient,
          settingsPath,
          ifMatch,
          [{ name: 'productName', value: 'Other' }],
          preconditions,
        ),
        await reset(apiClient, settingsPath, ifMatch, preconditions),
      ]) {
        const error = expectError(result, 409);
        expect(error).toMatchContract(apiSchema, {
          ref: '#/components/responses/BrandSettingsConflict/content/application~1json/schema',
          status: 409,
        });
        expect(errorMessage(error.data)).toBe(message);
      }
    }
  });

  it('should refuse a form that is not valid', async () => {
    const error = expectError(
      await apiClient.put(settingsPath, '{"productName":"Other"}', {
        headers: { 'If-Match': version },
      }),
      400,
    );
    expect(error).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsInvalid/content/application~1json/schema',
      status: 400,
    });
    expect(errorMessage(error.data)).toBe('the request is not valid multipart/form-data');

    const unknown = expectError(
      await save(apiClient, settingsPath, version, [
        { name: 'productName', value: 'Other' },
        { name: 'CANARY', value: 'CANARY' },
      ]),
      400,
    );
    expect(errorMessage(unknown.data)).toBe('the form has a field that is not a branding setting');
    expect(JSON.stringify(unknown.data)).not.toContain('CANARY');
  });

  it('should refuse a request over 1 MiB', async () => {
    const error = expectError(
      await save(apiClient, settingsPath, version, [
        { name: 'productName', value: 'Other' },
        { name: 'logoLight', value: Buffer.alloc(1 << 20), fileName: 'CANARY.png' },
      ]),
      413,
    );
    expect(error).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsTooLarge/content/application~1json/schema',
      status: 413,
    });
    expect(errorMessage(error.data)).toBe('the request is larger than 1 MiB');
  });

  it('should refuse a user who is not an admin, and a request without a token', async () => {
    for (const result of [
      await save(restrictedClient, settingsPath, version, [
        { name: 'productName', value: 'Other' },
      ]),
      await reset(restrictedClient, settingsPath, version),
    ]) {
      const error = expectError(result, 403);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BrandSettingsForbidden/content/application~1json/schema',
        status: 403,
      });
      expect(errorMessage(error.data)).toBe('insufficient permissions for this operation');
    }
    for (const result of [
      await save(unauthenticatedClient, settingsPath, version, [
        { name: 'productName', value: 'Other' },
      ]),
      await reset(unauthenticatedClient, settingsPath, version),
    ]) {
      expectError(result, 401);
    }
  });

  it('should leave the stored brand as it was', async () => {
    const { response } = expectSuccess(await apiClient.get(settingsPath));
    expect((response.data as BrandSettings).resourceVersion).toBe(version);
  });
});

// A Go fixture serves the stores this mock core-bff cannot have: no brand ConfigMap at the root, a
// store whose reads fail under /failing, the dashboard's brand on xKS under /xks, and a brand that
// saves write to under /store, which the portal's core-bff reads under /store-portal.
describe('Core BFF Branding settings - stores the mock cannot have', () => {
  let fixture: GoTestFixture | undefined;
  let fixtureClient: ContractApiClient;

  beforeAll(async () => {
    fixture = await startGoTestFixture({
      bffDir: resolve(__dirname, '../../../bff'),
      packagePath: './internal/api',
      testName: 'TestBrandSettingsContractFixtureServer',
    });
    // The fixture checks tokens against envtest, whose cluster admin has this token.
    fixtureClient = new ContractApiClient({
      baseUrl: fixture.url,
      defaultHeaders: { 'x-forwarded-access-token': 'FAKE_CLUSTER_ADMIN_TOKEN' },
    });
  }, 180000);

  afterAll(async () => {
    await fixture?.stop();
  });

  it('should answer with an empty version when the ConfigMap is missing', async () => {
    const result = expectSuccess(await fixtureClient.get(settingsPath));
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    expect(result.response.data).toEqual({
      productName: '',
      portalName: '',
      aboutText: '',
      files: {},
      resourceVersion: '',
      changedAt: '',
      status: { state: 'None', message: '' },
    });
  });

  it('should return 404 for a file when the ConfigMap is missing', async () => {
    const error = expectError(await fixtureClient.get(filePath('logoLight')), 404);
    expect(error).toMatchContract(apiSchema, {
      ref: '#/components/responses/BFFNotFound/content/application~1json/schema',
      status: 404,
    });
  });

  it('should return 500 on both routes when the ConfigMap read fails', async () => {
    for (const path of [settingsPath, filePath('logoLight')]) {
      const error = expectError(await fixtureClient.get(`/failing${path}`), 500);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/InternalServerError/content/application~1json/schema',
        status: 500,
      });
      expect(JSON.stringify(error.data)).not.toContain('CANARY');
    }
  });

  it('should refuse a save or reset with If-Match when the ConfigMap is missing', async () => {
    for (const result of [
      await save(fixtureClient, settingsPath, '7', [{ name: 'productName', value: 'Other' }]),
      await reset(fixtureClient, settingsPath, '7'),
    ]) {
      const error = expectError(result, 409);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BrandSettingsConflict/content/application~1json/schema',
        status: 409,
      });
      expect(errorMessage(error.data)).toBe(changed);
    }
  });

  it('should reset a missing ConfigMap with If-None-Match: * without creating it', async () => {
    const done = expectSuccess(await reset(fixtureClient, settingsPath, '', noVersion));
    expect(done.response.status).toBe(204);
    const { response } = expectSuccess(await fixtureClient.get(settingsPath));
    expect((response.data as BrandSettings).resourceVersion).toBe('');
  });

  it('should create a missing ConfigMap on a save with If-None-Match: *', async () => {
    const created = expectSuccess(
      await save(
        fixtureClient,
        `/missing${settingsPath}`,
        '',
        [{ name: 'productName', value: 'First AI' }],
        noVersion,
      ),
    );
    expect(created).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const saved = created.response.data as BrandSettings;
    expect(saved.productName).toBe('First AI');
    expect(saved.resourceVersion).toBe('2');

    const again = expectError(
      await save(
        fixtureClient,
        `/missing${settingsPath}`,
        '',
        [{ name: 'productName', value: 'Second' }],
        noVersion,
      ),
      409,
    );
    expect(again).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsConflict/content/application~1json/schema',
      status: 409,
    });
    expect(errorMessage(again.data)).toBe(changed);
  });

  it('should refuse a save to a missing ConfigMap the caller may not update, creating nothing', async () => {
    const error = expectError(
      await save(
        fixtureClient,
        `/denied${settingsPath}`,
        '',
        [{ name: 'productName', value: 'First AI' }],
        noVersion,
      ),
      403,
    );
    expect(error).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsForbidden/content/application~1json/schema',
      status: 403,
    });
    expect(errorMessage(error.data)).toBe(
      'your account is not allowed to change the brand settings',
    );
    const { response } = expectSuccess(await fixtureClient.get(`/denied${settingsPath}`));
    expect((response.data as BrandSettings).resourceVersion).toBe('');
  });

  it('should save, save again with the returned version, refuse the old one, and reset', async () => {
    const first = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, '7', [
        { name: 'productName', value: '  Other AI  ' },
        { name: 'logoDark', value: png, fileName: 'dark.png' },
        { name: 'remove', value: 'favicon' },
      ]),
    );
    expect(first).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const saved = first.response.data as BrandSettings;
    expect(saved.productName).toBe('Other AI');
    expect(saved.portalName).toBe('');
    expect(Object.keys(saved.files).toSorted()).toEqual(['logoDark', 'logoLight']);
    expect(saved.resourceVersion).toBe('8');
    expect(saved.changedAt).not.toBe('');
    expect(saved.status).toEqual({ state: 'Live', message: '' });

    const second = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, saved.resourceVersion, [
        { name: 'productName', value: 'Second' },
      ]),
    );
    expect((second.response.data as BrandSettings).resourceVersion).toBe('9');

    const stale = expectError(
      await save(fixtureClient, `/store${settingsPath}`, saved.resourceVersion, [
        { name: 'productName', value: 'Third' },
      ]),
      409,
    );
    expect(errorMessage(stale.data)).toBe(changed);

    const rules = expectError(
      await save(fixtureClient, `/store${settingsPath}`, '9', [
        { name: 'productName', value: 'Acme <b>' },
      ]),
      400,
    );
    expect(rules).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsInvalid/content/application~1json/schema',
      status: 400,
    });
    expect(errorMessage(rules.data)).toBe(
      'productName: must not contain <, > or control characters',
    );

    const done = expectSuccess(await reset(fixtureClient, `/store${settingsPath}`, '9'));
    expect(done.response.status).toBe(204);
    const again = expectSuccess(await reset(fixtureClient, `/store${settingsPath}`, '10'));
    expect(again.response.status).toBe(204);

    const { response } = expectSuccess(await fixtureClient.get(`/store${settingsPath}`));
    expect(response.data).toMatchObject({
      productName: '',
      files: {},
      resourceVersion: '10',
      status: { state: 'None', message: '' },
    });
  });

  it('should save an SVG file and serve it with charset=utf-8', async () => {
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><rect width="1" height="1"/></svg>';
    const { response } = expectSuccess(await fixtureClient.get(`/store${settingsPath}`));
    const loaded = response.data as BrandSettings;
    const result = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, loaded.resourceVersion, [
        { name: 'productName', value: 'Other AI' },
        { name: 'logoLight', value: svg, fileName: 'light.svg' },
      ]),
    );
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const saved = result.response.data as BrandSettings;
    expect(saved.files.logoLight).toMatchObject({
      key: 'logo-light.svg',
      contentType: 'image/svg+xml; charset=utf-8',
      size: Buffer.byteLength(svg),
    });

    const file = expectSuccess(await fixtureClient.get(`/store${filePath('logoLight')}`));
    expect(file.response.headers['content-type']).toBe('image/svg+xml; charset=utf-8');
    expect(file.response.headers['content-length']).toBe(String(Buffer.byteLength(svg)));

    const done = expectSuccess(
      await reset(fixtureClient, `/store${settingsPath}`, saved.resourceVersion),
    );
    expect(done.response.status).toBe(204);
  });

  it('should save a brand with only a logo, which both UIs serve under their own title', async () => {
    const version = await resetStore(fixtureClient, `/store${settingsPath}`);
    const result = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, version, [
        { name: 'productName', value: '' },
        { name: 'portalName', value: ' ' },
        { name: 'aboutText', value: '' },
        { name: 'logoLight', value: png, fileName: 'light.png' },
      ]),
    );
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const saved = result.response.data as BrandSettings;
    expect(saved).toMatchObject({ productName: '', portalName: '', aboutText: '' });
    expect(Object.keys(saved.files)).toEqual(['logoLight']);
    expect(saved.status).toEqual({ state: 'Live', message: '' });

    const v = saved.files.logoLight.sha256.slice(0, 16);
    for (const [prefix, publicPath] of [
      ['/store', '/'],
      ['/store-portal', '/maas-portal/'],
    ]) {
      // The portal's core-bff has not read the save yet: asking for the new file makes it read.
      const logo = expectSuccess(
        await fixtureClient.get(`${prefix}/branding/logo-light.png`, { params: { v } }),
      );
      expect(logo.response.headers['content-type']).toBe('image/png');
      expect(logo.response.headers['cache-control']).toBe('public, max-age=31536000, immutable');

      const config = expectSuccess(await fixtureClient.get(`${prefix}/api/v1/branding/config`));
      expect(config).toMatchContract(apiSchema, {
        ref: '#/components/schemas/BrandConfig',
        status: 200,
      });
      const url = `${publicPath}branding/logo-light.png?v=${v}`;
      expect(config.response.data).toEqual({
        version: saved.resourceVersion,
        status: { state: 'Live', message: '' },
        page: { logoLight: url, logoDark: url },
      });
      expect(await brandedPage(fixtureClient, prefix)).toBe(
        `<head><title>Own title</title><script id="branding-json" type="application/json">${JSON.stringify(
          { logoLight: url, logoDark: url },
        )}</script></head>`,
      );
    }
  });

  it('should store an empty brand when a save clears the last value', async () => {
    const version = await resetStore(fixtureClient, `/store${settingsPath}`);
    const loaded = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, version, [
        { name: 'productName', value: 'Other AI' },
        { name: 'logoLight', value: png, fileName: 'light.png' },
      ]),
    ).response.data as BrandSettings;
    const result = expectSuccess(
      await save(fixtureClient, `/store${settingsPath}`, loaded.resourceVersion, [
        { name: 'productName', value: '' },
        { name: 'remove', value: 'logoLight' },
      ]),
    );
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const saved = result.response.data as BrandSettings;
    expect(saved).toMatchObject({
      productName: '',
      files: {},
      status: { state: 'None', message: '' },
    });
    expect(saved.resourceVersion).not.toBe(loaded.resourceVersion);

    const config = expectSuccess(await fixtureClient.get('/store/api/v1/branding/config'));
    expect(config.response.data).toEqual({
      version: saved.resourceVersion,
      status: { state: 'None', message: '' },
    });
    const { response } = expectSuccess(
      await fixtureClient.post('/store/page-branding', '<head><title>Own title</title></head>', {
        headers: { 'Content-Type': 'text/html' },
      }),
    );
    expect(response.status).toBe(204);
  });

  it('should answer a save with every field empty on a missing ConfigMap without creating it', async () => {
    const result = expectSuccess(
      await save(fixtureClient, settingsPath, '', [{ name: 'productName', value: '' }], noVersion),
    );
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    expect(result.response.data).toMatchObject({
      resourceVersion: '',
      files: {},
      status: { state: 'None', message: '' },
    });
    const { response } = expectSuccess(await fixtureClient.get(settingsPath));
    expect((response.data as BrandSettings).resourceVersion).toBe('');
  });

  it("should answer 403 when the API server refuses the caller's write", async () => {
    for (const result of [
      await save(fixtureClient, `/forbidden${settingsPath}`, '7', [
        { name: 'productName', value: 'Other' },
      ]),
      await reset(fixtureClient, `/forbidden${settingsPath}`, '7'),
    ]) {
      const error = expectError(result, 403);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BrandSettingsForbidden/content/application~1json/schema',
        status: 403,
      });
      expect(errorMessage(error.data)).toBe(
        'your account is not allowed to change the brand settings',
      );
      expect(JSON.stringify(error.data)).not.toContain('CANARY');
    }
  });

  it('should not offer the settings API off OpenShift, even for the dashboard brand', async () => {
    for (const path of [settingsPath, filePath('logoLight')]) {
      const error = expectError(await fixtureClient.get(`/xks${path}`), 404);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BFFNotFound/content/application~1json/schema',
        status: 404,
      });
    }
    for (const result of [
      await save(fixtureClient, `/xks${settingsPath}`, '7', [
        { name: 'productName', value: 'Other' },
      ]),
      await reset(fixtureClient, `/xks${settingsPath}`, '7'),
    ]) {
      const error = expectError(result, 404);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BFFNotFound/content/application~1json/schema',
        status: 404,
      });
    }
  });
});
