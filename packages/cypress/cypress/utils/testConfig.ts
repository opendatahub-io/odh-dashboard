/* eslint-disable no-barrel-files/no-barrel-files */

import fs from 'fs';
import path from 'path';
import { env } from 'process';
import dotenv from 'dotenv';
import YAML from 'yaml';
import type { UserAuthConfig, TestConfig, AWSS3BucketDetails, AWSS3Buckets } from '../types';

[
  `.env.cypress${env.CY_MOCK ? '.mock' : ''}.local`,
  `.env.cypress${env.CY_MOCK ? '.mock' : ''}`,
  '.env.local',
  '.env',
].forEach((file) =>
  dotenv.config({
    path: path.resolve(__dirname, '../../../../frontend', file),
  }),
);

console.log('CY_TEST_CONFIG:', env.CY_MOCK ? 'skipped because CY_MOCK is set' : env.CY_TEST_CONFIG);

export const loadTestConfig = (configEnv: NodeJS.ProcessEnv): TestConfig | undefined =>
  configEnv.CY_TEST_CONFIG && !configEnv.CY_MOCK
    ? YAML.parse(fs.readFileSync(configEnv.CY_TEST_CONFIG).toString())
    : undefined;

const testConfig = loadTestConfig(env);

export const BASE_URL = env.CYPRESS_E2E_PROXY
  ? `http://localhost:${env.PROXY_PORT || '4040'}`
  : testConfig?.ODH_DASHBOARD_URL || env.BASE_URL || '';
const ODH_DASHBOARD_CANONICAL_URL =
  testConfig?.ODH_DASHBOARD_CANONICAL_URL || env.ODH_DASHBOARD_CANONICAL_URL;

const LDAP_CONTRIBUTOR_USER: UserAuthConfig = testConfig?.TEST_USER_3 ?? {
  AUTH_TYPE: env.TEST_USER_3_AUTH_TYPE || '',
  USERNAME: env.TEST_USER_3_USERNAME || '',
  PASSWORD: env.TEST_USER_3_PASSWORD || '',
};

const LDAP_CONTRIBUTOR_GROUP: UserAuthConfig = testConfig?.TEST_USER_3 ?? {
  AUTH_TYPE: env.TEST_USER_3_AUTH_TYPE || '',
  USERNAME: `${env.TEST_USER_3_USERNAME ?? ''}-group`,
  PASSWORD: env.TEST_USER_3_PASSWORD || '',
};

const HTPASSWD_CLUSTER_ADMIN_USER: UserAuthConfig = testConfig?.OCP_ADMIN_USER ?? {
  AUTH_TYPE: env.ADMIN_USER_AUTH_TYPE || '',
  USERNAME: env.ADMIN_USER_USERNAME || '',
  PASSWORD: env.ADMIN_USER_PASSWORD || '',
};

const LDAP_CLUSTER_ADMIN_USER: UserAuthConfig = testConfig?.TEST_USER_5 ?? {
  AUTH_TYPE: env.TEST_USER_5_AUTH_TYPE || '',
  USERNAME: env.TEST_USER_5_USERNAME || '',
  PASSWORD: env.TEST_USER_5_PASSWORD || '',
};

const LDAP_ADMIN_USER: UserAuthConfig = testConfig?.TEST_USER ?? {
  AUTH_TYPE: env.TEST_USER_AUTH_TYPE || '',
  USERNAME: env.TEST_USER_USERNAME || '',
  PASSWORD: env.TEST_USER_PASSWORD || '',
};

const AWS_PIPELINES_BUCKET_1: AWSS3BucketDetails = {
  NAME: testConfig?.S3.BUCKET_1.NAME || env.AWS_PIPELINES_BUCKET_NAME || '',
  REGION: testConfig?.S3.BUCKET_1.REGION || env.AWS_PIPELINES_BUCKET_REGION || '',
  ENDPOINT: testConfig?.S3.BUCKET_1.ENDPOINT || env.AWS_PIPELINES_BUCKET_ENDPOINT || '',
};

const AWS_PIPELINES_BUCKET_2: AWSS3BucketDetails = {
  NAME: testConfig?.S3.BUCKET_2.NAME || env.AWS_PIPELINES_BUCKET_NAME || '',
  REGION: testConfig?.S3.BUCKET_2.REGION || env.AWS_PIPELINES_BUCKET_REGION || '',
  ENDPOINT: testConfig?.S3.BUCKET_2.ENDPOINT || env.AWS_PIPELINES_BUCKET_ENDPOINT || '',
};

const AWS_PIPELINES_BUCKET_3: AWSS3BucketDetails = {
  NAME: testConfig?.S3.BUCKET_3.NAME || env.AWS_PIPELINES_BUCKET_3_NAME || '',
  REGION: testConfig?.S3.BUCKET_3.REGION || env.AWS_PIPELINES_BUCKET_3_REGION || '',
  ENDPOINT: testConfig?.S3.BUCKET_3.ENDPOINT || env.AWS_PIPELINES_BUCKET_3_ENDPOINT || '',
};

const AWS_PIPELINES: AWSS3Buckets = {
  AWS_ACCESS_KEY_ID:
    testConfig?.S3.AWS_ACCESS_KEY_ID || env.AWS_PIPELINES_BUCKET_ACCESS_KEY_ID || '',
  AWS_SECRET_ACCESS_KEY:
    testConfig?.S3.AWS_SECRET_ACCESS_KEY || env.AWS_PIPELINES_BUCKET_SECRET_ACCESS_KEY || '',
  AWS_CA_BUNDLE: testConfig?.S3.AWS_CA_BUNDLE || env.AWS_PIPELINES_BUCKET_CA_BUNDLE || '',
  BUCKET_1: AWS_PIPELINES_BUCKET_1,
  BUCKET_2: AWS_PIPELINES_BUCKET_2,
  BUCKET_3: AWS_PIPELINES_BUCKET_3,
};

const AWS_CLI_IMAGE = testConfig?.AWS_CLI_IMAGE || env.AWS_CLI_IMAGE || '';

const APPLICATIONS_NAMESPACE = testConfig?.APPLICATIONS_NAMESPACE;
const PRODUCT_NAME = testConfig?.ODH_DASHBOARD_PROJECT_NAME;
const PIP_INDEX_URL = testConfig?.PIP_INDEX_URL;
const PIP_TRUSTED_HOST = testConfig?.PIP_TRUSTED_HOST;
const NGC_API_KEY = testConfig?.NGC_API_KEY;
const GEMINI_API_KEY = testConfig?.GEMINI_API_KEY;
const OCI_SECRET_VALUE = testConfig?.OCI_SECRET_VALUE;
const OCI_MODEL_URI = testConfig?.OCI_MODEL_URI;
const OCP_API_URL = testConfig?.OCP_API_URL;

// MaaS connection settings
const MAAS_URL = testConfig?.MAAS_URL;
const MAAS_EXTERNAL_PROVIDER_ENDPOINT =
  env.MAAS_EXTERNAL_PROVIDER_ENDPOINT ?? testConfig?.MAAS_EXTERNAL_PROVIDER_ENDPOINT;
const MAAS_EXTERNAL_PROVIDER_API_KEY =
  env.MAAS_EXTERNAL_PROVIDER_API_KEY ?? testConfig?.MAAS_EXTERNAL_PROVIDER_API_KEY;
const ENABLE_MAAS_PORTAL_ONLY_E2E = testConfig?.ENABLE_MAAS_PORTAL_ONLY_E2E;
const MAAS_OWNER_GROUPS = testConfig?.MAAS_OWNER_GROUPS;
const MAAS_API_KEY = testConfig?.MAAS_API_KEY;
const MAAS_GENERATION_MODEL_ID = testConfig?.MAAS_GENERATION_MODEL_ID;
const MAAS_EMBEDDING_MODEL_ID = testConfig?.MAAS_EMBEDDING_MODEL_ID;
const { SHARED_E2E_MODEL_FIXTURE, SHARED_E2E_MODEL } = testConfig ?? {};

// AutoRAG vector providers are intentionally read from test variables only. The E2E
// harness may create the dashboard connection Secret from these values, but it must
// never provision a Milvus or Neo4j service.
const AUTORAG_MILVUS_URI = testConfig?.AUTORAG_MILVUS_URI;
const AUTORAG_MILVUS_TOKEN = testConfig?.AUTORAG_MILVUS_TOKEN;
const AUTORAG_MILVUS_CA_CERT = testConfig?.AUTORAG_MILVUS_CA_CERT;
const AUTORAG_NEO4J_URI = testConfig?.AUTORAG_NEO4J_URI;
const AUTORAG_NEO4J_USERNAME = testConfig?.AUTORAG_NEO4J_USERNAME;
const AUTORAG_NEO4J_PASSWORD = testConfig?.AUTORAG_NEO4J_PASSWORD;
const AUTORAG_NEO4J_DATABASE = testConfig?.AUTORAG_NEO4J_DATABASE;
const AUTORAG_NEO4J_CA_CERT = testConfig?.AUTORAG_NEO4J_CA_CERT;

// Hugging Face API key for catalog source e2e tests
const HF_API_KEY = testConfig?.HF_API_KEY;

// BYOIDC cluster authentication settings
const CLUSTER_AUTH = testConfig?.CLUSTER_AUTH;
const ENABLE_MAAS_PORTAL_E2E = testConfig?.ENABLE_MAAS_PORTAL_E2E;

const { FILEMAPPING } = testConfig ?? {};

// spread the cypressEnv variables into the cypress config
export const cypressEnv = {
  LDAP_CONTRIBUTOR_USER,
  LDAP_CONTRIBUTOR_GROUP,
  HTPASSWD_CLUSTER_ADMIN_USER,
  LDAP_CLUSTER_ADMIN_USER,
  TEST_USER: LDAP_ADMIN_USER,
  ODH_DASHBOARD_CANONICAL_URL,
  AWS_PIPELINES,
  AWS_CLI_IMAGE,
  APPLICATIONS_NAMESPACE,
  PRODUCT_NAME,
  PIP_INDEX_URL,
  PIP_TRUSTED_HOST,
  NGC_API_KEY,
  GEMINI_API_KEY,
  OCI_SECRET_VALUE,
  OCI_MODEL_URI,
  OCP_API_URL,
  MAAS_URL,
  MAAS_EXTERNAL_PROVIDER_ENDPOINT,
  MAAS_EXTERNAL_PROVIDER_API_KEY,
  ENABLE_MAAS_PORTAL_ONLY_E2E,
  MAAS_OWNER_GROUPS,
  MAAS_API_KEY,
  HF_API_KEY,
  MAAS_GENERATION_MODEL_ID,
  MAAS_EMBEDDING_MODEL_ID,
  AUTORAG_MILVUS_URI,
  AUTORAG_MILVUS_TOKEN,
  AUTORAG_MILVUS_CA_CERT,
  AUTORAG_NEO4J_URI,
  AUTORAG_NEO4J_USERNAME,
  AUTORAG_NEO4J_PASSWORD,
  AUTORAG_NEO4J_DATABASE,
  AUTORAG_NEO4J_CA_CERT,
  SHARED_E2E_MODEL_FIXTURE,
  SHARED_E2E_MODEL,
  CLUSTER_AUTH,
  ENABLE_MAAS_PORTAL_E2E,
  FILEMAPPING,
};

// re-export the updated process env
export { env };
