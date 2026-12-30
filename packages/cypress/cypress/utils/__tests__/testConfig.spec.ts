import fs from 'fs';
import os from 'os';
import path from 'path';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect as assert,
  it,
  jest,
} from '@jest/globals';
import YAML from 'yaml';
import type * as TestConfigModule from '../testConfig';

jest.mock('dotenv', () => ({ config: jest.fn() }));

const withTestConfig = (verify: (config: typeof TestConfigModule) => void) => {
  jest.isolateModules(() => {
    verify(jest.requireActual<typeof TestConfigModule>('../testConfig'));
  });
};

describe('testConfig', () => {
  const originalEnv = process.env;
  let directory: string;
  let configPath: string;

  beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'cypress-test-config-'));
    configPath = path.join(directory, 'test-variables.yml');
    fs.writeFileSync(
      configPath,
      YAML.stringify({
        ODH_DASHBOARD_URL: 'https://dashboard.example.test',
        APPLICATIONS_NAMESPACE: { APPLICATIONS_NAMESPACE: 'live-applications' },
        AWS_CLI_IMAGE: 'live-cli-image',
        S3: { BUCKET_1: {}, BUCKET_2: {}, BUCKET_3: {} },
      }),
    );
  });

  beforeEach(() => {
    process.env = {
      CY_TEST_CONFIG: configPath,
      BASE_URL: 'http://localhost:9001',
      AWS_CLI_IMAGE: 'local-cli-image',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  afterAll(() => {
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('should ignore live-cluster YAML values in mocked mode', () => {
    process.env.CY_MOCK = '1';

    withTestConfig(({ BASE_URL, cypressEnv, loadTestConfig }) => {
      assert(loadTestConfig(process.env)).toBeUndefined();
      assert(BASE_URL).toBe('http://localhost:9001');
      assert(cypressEnv.APPLICATIONS_NAMESPACE).toBeUndefined();
      assert(cypressEnv.AWS_CLI_IMAGE).toBe('local-cli-image');
    });
  });

  it('should not try to read the YAML file in mocked mode', () => {
    process.env.CY_MOCK = '1';
    process.env.CY_TEST_CONFIG = path.join(directory, 'missing.yml');

    withTestConfig(({ BASE_URL, loadTestConfig }) => {
      assert(loadTestConfig(process.env)).toBeUndefined();
      assert(BASE_URL).toBe('http://localhost:9001');
    });
  });

  it.each([undefined, '1'])('should load live-cluster YAML when CY_RECORD is %s', (record) => {
    if (record) {
      process.env.CY_RECORD = record;
    }

    withTestConfig(({ BASE_URL, cypressEnv, loadTestConfig }) => {
      assert(loadTestConfig(process.env)?.ODH_DASHBOARD_URL).toBe('https://dashboard.example.test');
      assert(BASE_URL).toBe('https://dashboard.example.test');
      assert(cypressEnv.APPLICATIONS_NAMESPACE).toEqual({
        APPLICATIONS_NAMESPACE: 'live-applications',
      });
      assert(cypressEnv.AWS_CLI_IMAGE).toBe('live-cli-image');
    });
  });

  it('should fall back to environment values without a YAML config', () => {
    delete process.env.CY_TEST_CONFIG;

    withTestConfig(({ BASE_URL, cypressEnv, loadTestConfig }) => {
      assert(loadTestConfig(process.env)).toBeUndefined();
      assert(BASE_URL).toBe('http://localhost:9001');
      assert(cypressEnv.AWS_CLI_IMAGE).toBe('local-cli-image');
    });
  });

  it.each([
    [undefined, undefined, '4040'],
    [undefined, '5050', '5050'],
    ['1', undefined, '4040'],
    ['1', '5050', '5050'],
  ])(
    'should prioritize the proxy with CY_MOCK=%s and PROXY_PORT=%s',
    (mock, port, expectedPort) => {
      process.env.CYPRESS_E2E_PROXY = 'true';
      if (mock) {
        process.env.CY_MOCK = mock;
      }
      if (port) {
        process.env.PROXY_PORT = port;
      }

      withTestConfig(({ BASE_URL }) => {
        assert(BASE_URL).toBe(`http://localhost:${expectedPort}`);
      });
    },
  );
});
