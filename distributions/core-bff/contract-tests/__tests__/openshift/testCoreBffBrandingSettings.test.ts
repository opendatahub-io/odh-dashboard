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

// This run starts core-bff with --branding-ui=dashboard, so the settings API exists.
describe('Core BFF Branding settings - dashboard', () => {
  it('should return the stored settings to an admin', async () => {
    const result = expectSuccess(await apiClient.get(settingsPath));
    expect(result).toMatchContract(apiSchema, {
      ref: '#/components/responses/BrandSettingsResponse/content/application~1json/schema',
      status: 200,
    });
    const settings = result.response.data as BrandSettings;
    expect(settings.productName).toBe('Acme AI Cloud');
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

// A Go fixture serves the stores this mock core-bff cannot have: no brand ConfigMap at the root, a
// store whose reads fail under /failing, and the dashboard's brand on xKS under /xks.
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

  it('should not offer the settings API off OpenShift, even for the dashboard brand', async () => {
    for (const path of [settingsPath, filePath('logoLight')]) {
      const error = expectError(await fixtureClient.get(`/xks${path}`), 404);
      expect(error).toMatchContract(apiSchema, {
        ref: '#/components/responses/BFFNotFound/content/application~1json/schema',
        status: 404,
      });
    }
  });
});
