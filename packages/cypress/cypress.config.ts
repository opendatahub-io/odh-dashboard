import * as path from 'path';
import * as fs from 'fs';
import * as os from 'os';
import { timingSafeEqual } from 'crypto';

// @ts-expect-error: Types are not available for this third-party library
import registerCypressGrep from '@cypress/grep/src/plugin';
import { defineConfig } from 'cypress';
import coverage from '@cypress/code-coverage/task';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore no types available
import cypressHighResolution from 'cypress-high-resolution';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore no types available
import { beforeRunHook, afterRunHook } from 'cypress-mochawesome-reporter/lib';
import { mergeFiles } from 'junit-report-merger';
import { getModuleFederationConfigs } from '@odh-dashboard/app-config';
import {
  cleanupPortalResources,
  ExistingKeycloak,
  PortalResourceCleanup,
} from './scripts/maas-portal-cleanup';
import { interceptSnapshotFile } from './cypress/utils/snapshotUtils';
import { setup as setupWebsockets } from './cypress/support/websockets';
import { env, cypressEnv, BASE_URL } from './cypress/utils/testConfig';
import { extractHttpsUrlsWithLocation } from './cypress/utils/urlExtractor';
import { validateHttpsUrls } from './cypress/utils/urlValidator';
import { logToConsole, LogLevel } from './cypress/utils/logger';
import { getCypressTestPatterns } from './cypress/utils/discoverTestPatterns';
import { setupDataRegistryTasks } from './cypress/utils/api/dataRegistryNodeTask';
import { prepareExistingMaaSPortal, setupMaaSPortalE2E } from './scripts/maas-portal-e2e';
import type { MaaSPortalSetupResult } from './cypress/types';

const getCyEnvVariables = (envVars: Record<string, string | undefined>) => {
  return Object.fromEntries(
    Object.keys(envVars)
      .filter((key) => key.startsWith('CY_'))
      .map((key) => [key, envVars[key]]),
  );
};

const constantTimeEqual = (left: string, right: string): boolean => {
  const leftBuffer = Buffer.from(left, 'utf8');
  const rightBuffer = Buffer.from(right, 'utf8');
  const comparisonLength = Math.max(leftBuffer.length, rightBuffer.length, 1);
  const paddedLeft = Buffer.alloc(comparisonLength);
  const paddedRight = Buffer.alloc(comparisonLength);

  leftBuffer.copy(paddedLeft);
  rightBuffer.copy(paddedRight);

  return timingSafeEqual(paddedLeft, paddedRight) && leftBuffer.length === rightBuffer.length;
};

const resultsDir = path.resolve(
  __dirname,
  env.CY_RESULTS_DIR || 'results',
  env.CY_MOCK ? 'mocked' : 'e2e',
);

const isCI = !!env.CI;

const requiredPortalSetupValue = (value: string | undefined, name: string): string => {
  if (!value?.trim()) {
    throw new Error(`[MaaS Portal E2E setup] Missing ${name}.`);
  }
  return value;
};

const buildMaaSPortalSetupResult = (
  prepared: ReturnType<typeof setupMaaSPortalE2E>,
): MaaSPortalSetupResult => ({
  kubeconfig: prepared.kubeconfig,
  portalUrl: prepared.portalUrl,
  tenantName: prepared.tenantName,
  tenantControlPlaneNamespace: prepared.tenantControlPlaneNamespace,
  tenantNamespace: prepared.tenantNamespace,
  apiGatewayName: prepared.apiGatewayName,
  apiGatewayNamespace: prepared.apiGatewayNamespace,
  organizationId: requiredPortalSetupValue(
    prepared.environment.MAAS_PORTAL_ORGANIZATION_ID,
    'MAAS_PORTAL_ORGANIZATION_ID',
  ),
  userGroups: requiredPortalSetupValue(
    prepared.environment.MAAS_PORTAL_USER_GROUPS,
    'MAAS_PORTAL_USER_GROUPS',
  ).split(','),
  adminUser: {
    AUTH_TYPE: '',
    USERNAME: requiredPortalSetupValue(
      prepared.environment.MAAS_PORTAL_ADMIN_USER_USERNAME,
      'MAAS_PORTAL_ADMIN_USER_USERNAME',
    ),
    PASSWORD: requiredPortalSetupValue(
      prepared.environment.MAAS_PORTAL_ADMIN_USER_PASSWORD,
      'MAAS_PORTAL_ADMIN_USER_PASSWORD',
    ),
  },
  portalUser: {
    AUTH_TYPE: '',
    USERNAME: requiredPortalSetupValue(
      prepared.environment.MAAS_PORTAL_USER_USERNAME,
      'MAAS_PORTAL_USER_USERNAME',
    ),
    PASSWORD: requiredPortalSetupValue(
      prepared.environment.MAAS_PORTAL_USER_PASSWORD,
      'MAAS_PORTAL_USER_PASSWORD',
    ),
  },
});

export default defineConfig({
  experimentalMemoryManagement: true,
  // Disable watching only if env variable `CY_WATCH=false`
  watchForFileChanges: env.CY_WATCH ? env.CY_WATCH !== 'false' : undefined,
  // Use relative path as a workaround to https://github.com/cypress-io/cypress/issues/6406
  reporter: '../../node_modules/cypress-multi-reporters',
  reporterOptions: {
    reporterEnabled: 'cypress-mochawesome-reporter, mocha-junit-reporter',
    mochaJunitReporterReporterOptions: {
      mochaFile: `${resultsDir}/junit/junit-[hash].xml`,
      includePending: true,
    },
    cypressMochawesomeReporterReporterOptions: {
      charts: true,
      embeddedScreenshots: false,
      ignoreVideos: false,
      inlineAssets: true,
      reportDir: resultsDir,
      videoOnFailOnly: true,
    },
  },
  chromeWebSecurity: false,
  viewportWidth: 1920,
  viewportHeight: 1080,
  videoCompression: true,
  numTestsKeptInMemory: 1,
  video: true,
  screenshotsFolder: `${resultsDir}/screenshots`,
  videosFolder: `${resultsDir}/videos`,
  env: {
    ...getCyEnvVariables(env),
    ...cypressEnv,
    MOCK: !!env.CY_MOCK,
    RECORD: !!env.CY_RECORD,
    WS_PORT: env.CY_WS_PORT ?? '9002',
    coverage: !!env.CY_COVERAGE,
    codeCoverage: {
      exclude: [path.resolve(__dirname, '../../third_party/**')],
    },
    ODH_PRODUCT_NAME: env.ODH_PRODUCT_NAME,
    BUILD_NUMBER: env.BUILD_NUMBER || '',
    GITHUB_RUN_ID: env.GITHUB_RUN_ID || '',
    resolution: 'high',
    grepFilterSpecs: true,
    mfConfigs: getModuleFederationConfigs(true),
  },
  defaultCommandTimeout: 10000,
  requestTimeout: 10000,
  e2e: {
    // Keep the application's Content-Security-Policy instead of stripping it.
    // Cypress always removes the directives it needs for its own instrumentation
    // (frame-ancestors, navigate-to, require-trusted-types-for, sandbox, trusted-types)
    // and, with this option enabled, removes or rewrites the six it can be told to allow
    // (child-src, default-src, frame-src, form-action, script-src, script-src-elem). Every other
    // directive is enforced as in production, so frame-src, form-action and
    // frame-ancestors coverage comes from the policy parity tests, not from here.
    // Violations fail the spec via cypress/support/cspViolations.ts, which also checks
    // that the document carried a policy.
    experimentalCspAllowList: true,
    injectDocumentDomain: true,
    baseUrl: BASE_URL,
    userAgent: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
    specPattern: env.CY_MOCK
      ? ['cypress/tests/mocked/**/*.cy.ts', ...getCypressTestPatterns('mocked')]
      : env.CY_RECORD
      ? 'cypress/tests/mocked/**/*.scy.ts'
      : ['cypress/tests/e2e/**/*.cy.ts', ...getCypressTestPatterns('e2e')],
    experimentalInteractiveRunEvents: true,
    setupNodeEvents(on, config) {
      const ociSecretFiles = new Set<string>();
      const secureTempFiles = new Set<string>();
      let portalCleanup: (() => void) | undefined;
      let portalSetupResult: MaaSPortalSetupResult | undefined;
      // Holds the client secret, so it stays in Node and is not part of the setup result.
      let existingKeycloak: ExistingKeycloak | undefined;
      const originalKubeconfig = process.env.KUBECONFIG;
      const cleanupPortal = (): void => {
        if (!portalCleanup) {
          return;
        }
        const cleanup = portalCleanup;
        portalSetupResult = undefined;
        existingKeycloak = undefined;
        try {
          cleanup();
          portalCleanup = undefined;
        } finally {
          if (originalKubeconfig === undefined) {
            delete process.env.KUBECONFIG;
          } else {
            process.env.KUBECONFIG = originalKubeconfig;
          }
        }
      };
      process.once('exit', () => {
        try {
          cleanupPortal();
        } catch (error) {
          console.error('[MaaS Portal E2E] Cleanup failed while Cypress was exiting.', error);
        }
      });
      const cleanupOnSignal = (signal: 'SIGINT' | 'SIGTERM'): void => {
        try {
          cleanupPortal();
        } catch (error) {
          console.error(`[MaaS Portal E2E] Cleanup failed after ${signal}.`, error);
        }
        process.exit(signal === 'SIGINT' ? 130 : 143);
      };
      process.once('SIGINT', () => cleanupOnSignal('SIGINT'));
      process.once('SIGTERM', () => cleanupOnSignal('SIGTERM'));
      const deleteOCISecretFile = (filePath: string): void => {
        if (ociSecretFiles.has(filePath)) {
          fs.rmSync(path.dirname(filePath), { recursive: true, force: true });
          ociSecretFiles.delete(filePath);
        }
      };
      const deleteSecureTempFile = (filePath: string): void => {
        if (secureTempFiles.has(filePath)) {
          fs.rmSync(path.dirname(filePath), { recursive: true, force: true });
          secureTempFiles.delete(filePath);
        }
      };

      registerCypressGrep(config);
      cypressHighResolution(on, config);
      // Rspack MF runtime is a data:text/javascript URI; nyc HTML reports ENAMETOOLONG on it.
      /* eslint-disable @typescript-eslint/consistent-type-assertions */
      coverage(
        ((event: string, handler: unknown) => {
          if (
            event === 'task' &&
            handler &&
            typeof handler === 'object' &&
            'combineCoverage' in handler
          ) {
            const tasks = handler as { combineCoverage: (sent: string) => unknown };
            const original = tasks.combineCoverage.bind(tasks);
            tasks.combineCoverage = (sent: string) => {
              const map = JSON.parse(sent) as Record<string, unknown>;
              for (const key of Object.keys(map)) {
                if (/data:text|__module_federation/i.test(key)) {
                  delete map[key];
                }
              }
              return original(JSON.stringify(map));
            };
          }
          (on as (eventName: string, eventHandler: unknown) => void)(event, handler);
        }) as Cypress.PluginEvents,
        config,
      );
      /* eslint-enable @typescript-eslint/consistent-type-assertions */
      setupWebsockets(on, config);
      setupDataRegistryTasks(on, config);

      on('before:browser:launch', (browser, launchOptions) => {
        if (browser.family === 'chromium' && isCI) {
          launchOptions.args.push('--disable-dev-shm-usage');
          launchOptions.args.push('--disable-gpu');
          launchOptions.args.push('--disable-software-rasterizer');
          launchOptions.args.push('--js-flags=--max-old-space-size=4096');
        }
        return launchOptions;
      });

      on('task', {
        compareSecretValues({ actual, expected }: { actual: unknown; expected: unknown }) {
          if (typeof actual !== 'string' || typeof expected !== 'string') {
            return false;
          }
          return constantTimeEqual(actual, expected);
        },
        createSecureTempFile(content: string) {
          const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cypress-secret-'));
          const filePath = path.join(directory, 'manifest.yaml');
          try {
            fs.chmodSync(directory, 0o700);
            fs.writeFileSync(filePath, content, { flag: 'wx', mode: 0o600 });
            secureTempFiles.add(filePath);
            return filePath;
          } catch (error) {
            fs.rmSync(directory, { recursive: true, force: true });
            throw error;
          }
        },
        deleteSecureTempFile(filePath: string) {
          deleteSecureTempFile(filePath);
          return null;
        },
        maasPortalSetup() {
          if (portalSetupResult) {
            return portalSetupResult;
          }
          if (portalCleanup) {
            throw new Error('MaaS Portal cleanup must succeed before starting another setup.');
          }
          const prepared = setupMaaSPortalE2E();
          portalCleanup = prepared.cleanup;
          process.env.KUBECONFIG = prepared.environment.KUBECONFIG;
          portalSetupResult = buildMaaSPortalSetupResult(prepared);
          return portalSetupResult;
        },
        async maasPortalExisting() {
          if (portalSetupResult) {
            return portalSetupResult;
          }
          if (portalCleanup) {
            throw new Error('MaaS Portal cleanup must succeed before starting another setup.');
          }
          const prepared = await prepareExistingMaaSPortal();
          if ('skipReason' in prepared) {
            return prepared;
          }
          portalCleanup = prepared.cleanup;
          process.env.KUBECONFIG = prepared.environment.KUBECONFIG;
          existingKeycloak = prepared.existingKeycloak;
          portalSetupResult = buildMaaSPortalSetupResult(prepared);
          return portalSetupResult;
        },
        maasPortalCleanup() {
          cleanupPortal();
          portalSetupResult = undefined;
          return null;
        },
        maasPortalResourceCleanup(input: PortalResourceCleanup) {
          return cleanupPortalResources(input, undefined, existingKeycloak);
        },
        createOCISecretFile(content: Record<string, unknown>) {
          const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'oci-data-connection-secret-'));
          const filePath = path.join(directory, 'secret.json');
          try {
            fs.chmodSync(directory, 0o700);
            fs.writeFileSync(filePath, JSON.stringify(content), { flag: 'wx', mode: 0o600 });
            ociSecretFiles.add(filePath);
            return filePath;
          } catch (error) {
            fs.rmSync(directory, { recursive: true, force: true });
            throw error;
          }
        },
        deleteOCISecretFile(filePath: string) {
          deleteOCISecretFile(filePath);
          return null;
        },
        readJSON(filePath: string) {
          const absPath = path.resolve(__dirname, filePath);
          if (fs.existsSync(absPath)) {
            try {
              return Promise.resolve(JSON.parse(fs.readFileSync(absPath, 'utf8')));
            } catch {
              // return default value
            }
          }

          return Promise.resolve({});
        },

        extractHttpsUrls(directory: string) {
          return extractHttpsUrlsWithLocation(directory);
        },
        validateHttpsUrls(urls: string[]) {
          return validateHttpsUrls(urls);
        },
        log(message) {
          return logToConsole(LogLevel.INFO, message);
        },
        error(message) {
          return logToConsole(LogLevel.ERROR, message);
        },
        table(message) {
          return logToConsole(LogLevel.TABLE, message);
        },
        deleteFile(filePath: string) {
          try {
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
            return Promise.resolve(null);
          } catch (error) {
            return Promise.resolve(null);
          }
        },
      });

      if (config.env.CY_RECORD) {
        on('before:spec', (spec) => {
          // delete previous snapshots for the spec
          try {
            fs.unlinkSync(interceptSnapshotFile(spec.absolute));
          } catch {
            // ignore
          }
        });
      }

      // Delete videos for specs without failing or retried tests
      on('after:spec', (spec, results) => {
        if (spec.relative.includes('e2e/maasPortal/')) {
          cleanupPortal();
        }
        for (const filePath of ociSecretFiles) {
          deleteOCISecretFile(filePath);
        }
        for (const filePath of secureTempFiles) {
          deleteSecureTempFile(filePath);
        }
        if (results.video) {
          const failures =
            !Array.isArray(results.tests) ||
            results.tests.some((test) =>
              test.attempts[config.env.MOCK ? 'every' : 'some'](
                (attempt) => attempt.state === 'failed',
              ),
            );
          if (!failures) {
            try {
              fs.unlinkSync(results.video);
            } catch {
              // video file may not exist if disk was full
            }
          }
        }
      });

      on('before:run', async (details) => {
        // cypress-mochawesome-reporter
        await beforeRunHook(details);
      });

      on('after:run', async () => {
        try {
          await afterRunHook();
        } catch (e) {
          console.warn('mochawesome report generation failed:', e);
        }

        try {
          const outputFile = path.join(resultsDir, 'junit-report.xml');
          const inputFiles = [path.join(resultsDir, 'junit', '*.xml')];
          await mergeFiles(outputFile, inputFiles);
        } catch (e) {
          console.warn('junit report merge failed:', e);
        }
      });

      // Apply retries only for tests in the "e2e" folder. 2 retries by default, after a test failure.
      // Set CY_RETRY=N env var for the number of retries (CY_RETRY=0 means no retries).
      const retryConfig =
        config.env.CY_RETRY !== undefined
          ? { runMode: Math.max(0, parseInt(config.env.CY_RETRY) || 0), openMode: 0 }
          : !config.env.CY_RECORD
          ? { runMode: 2, openMode: 0 }
          : config.retries;

      return {
        ...config,
        retries: retryConfig,
      };
    },
  },
});
