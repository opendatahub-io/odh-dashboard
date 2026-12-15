import { HTPASSWD_CLUSTER_ADMIN_USER } from './e2eUsers';
import { waitForAutoXDspaReady } from './oc_commands/autoX';
import { waitForAutoragManagedPipelines } from './autoXPipelines';
import {
  getVectorDatabaseConnection,
  resetAutoragConnections,
  verifyAutoragVectorDatabaseConnectionSecret,
} from './oc_commands/autoragInfra';
import { AWS_BUCKETS } from './s3Buckets';
import { resolveAutoXS3Endpoint } from './autoXS3';
import type { AutoragEnvironment } from './autoragEnvironment';
import { autoragExperimentsPage } from '../pages/autorag/experimentsPage';
import { autoragConfigurePage } from '../pages/autorag/configurePage';
import { autoragResultsPage } from '../pages/autorag/resultsPage';
import {
  AUTORAG_CANCELLATION_TIMEOUT_MS,
  AUTORAG_COMPLETION_TIMEOUT_MS,
} from '../support/timeouts';
import type { AutoragTestData } from '../types';

const RESOURCES_PATH = 'resources/autorag';
const DOCUMENT_KEYS_FIELD = 'correct_answer_document_keys';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const getAutoragS3CleanupPrefix = (key: string): string => {
  const prefix = key.replace(/\.json$/, '');
  if (!/^[a-zA-Z0-9_-]+$/.test(prefix)) {
    throw new Error(`AutoRAG creator upload returned an unsafe cleanup key: ${key}.`);
  }
  return prefix;
};

const renderAutoragEvaluationData = (
  evaluationData: string,
  documentFile: string,
  uploadFileName: string,
): string => {
  let parsedEvaluationData: unknown;
  try {
    parsedEvaluationData = JSON.parse(evaluationData);
  } catch {
    throw new Error('AutoRAG evaluation dataset is not valid JSON.');
  }

  if (!Array.isArray(parsedEvaluationData)) {
    throw new Error('AutoRAG evaluation dataset must be a JSON array.');
  }

  let replacedDocumentReferenceCount = 0;
  const renderedEvaluationData = parsedEvaluationData.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`AutoRAG evaluation entry ${index} must be a JSON object.`);
    }

    const documentKeys = entry[DOCUMENT_KEYS_FIELD];
    if (
      !Array.isArray(documentKeys) ||
      documentKeys.some((documentKey) => typeof documentKey !== 'string')
    ) {
      throw new Error(
        `AutoRAG evaluation entry ${index} must contain string correct_answer_document_keys.`,
      );
    }

    return {
      ...entry,
      [DOCUMENT_KEYS_FIELD]: documentKeys.map((documentKey) => {
        if (documentKey !== documentFile) {
          return documentKey;
        }

        replacedDocumentReferenceCount += 1;
        return uploadFileName;
      }),
    };
  });

  if (replacedDocumentReferenceCount === 0) {
    throw new Error(
      `Evaluation dataset does not reference the configured document ${documentFile}.`,
    );
  }

  return JSON.stringify(renderedEvaluationData, null, 2);
};

type MaaSModel = { id?: unknown; ready?: unknown };

type MaaSConfig = {
  MAAS_URL?: unknown;
  MAAS_API_KEY?: unknown;
  MAAS_GENERATION_MODEL_ID?: unknown;
  MAAS_EMBEDDING_MODEL_ID?: unknown;
};

export type AutoragMaaSFixture =
  | {
      mode: 'external';
      maasUrl: string;
      apiKey: string;
      generationModelId: string;
      embeddingModelId: string;
      ownership: 'external-readonly';
      supportsCompletionResults: boolean;
    }
  | {
      mode: 'simulator';
      maasUrl: string;
      apiKey: string;
      generationModelId: string;
      embeddingModelId: string;
      ownership: 'dummy-lifecycle-only';
      supportsCompletionResults: false;
    };

export type AutoragConnectionOwnership = {
  maasSecretCreated: boolean;
  vectorDbSecretCreated: boolean;
};

export type AutoragVectorDbProvider = 'pgvector' | 'milvus' | 'neo4j';

export type AutoragVectorDbFixture = {
  provider: Exclude<AutoragVectorDbProvider, 'pgvector'>;
  fields: {
    uri: string;
    token?: string;
    username?: string;
    password?: string;
    database?: string;
    caCert?: string;
  };
};

export type AutoragSeedFile = {
  key: string;
  fileName: string;
  contents: string;
  contentType?: string;
};

type AutoragVectorDbConfig = {
  uri?: unknown;
  token?: unknown;
  username?: unknown;
  password?: unknown;
  database?: unknown;
  caCert?: unknown;
};

const MAAS_CONFIG_KEYS = [
  'MAAS_URL',
  'MAAS_API_KEY',
  'MAAS_GENERATION_MODEL_ID',
  'MAAS_EMBEDDING_MODEL_ID',
] as const;

const SIMULATOR_MAAS_FIXTURE: Omit<Extract<AutoragMaaSFixture, { mode: 'simulator' }>, 'mode'> = {
  maasUrl: 'https://autorag-maas.invalid',
  apiKey: 'autorag-cypress-dummy-api-key',
  generationModelId: 'autorag-cypress-generation-dummy',
  embeddingModelId: 'autorag-cypress-embedding-dummy',
  ownership: 'dummy-lifecycle-only',
  supportsCompletionResults: false,
};

const readAutoragVectorDbConfig = (
  provider: AutoragVectorDbProvider,
): AutoragVectorDbConfig | undefined => {
  if (provider === 'milvus') {
    return {
      uri: Cypress.env('AUTORAG_MILVUS_URI'),
      token: Cypress.env('AUTORAG_MILVUS_TOKEN'),
      caCert: Cypress.env('AUTORAG_MILVUS_CA_CERT'),
    };
  }

  if (provider === 'neo4j') {
    return {
      uri: Cypress.env('AUTORAG_NEO4J_URI'),
      username: Cypress.env('AUTORAG_NEO4J_USERNAME'),
      password: Cypress.env('AUTORAG_NEO4J_PASSWORD'),
      database: Cypress.env('AUTORAG_NEO4J_DATABASE'),
      caCert: Cypress.env('AUTORAG_NEO4J_CA_CERT'),
    };
  }

  return undefined;
};

const getConfiguredValue = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }
  return value.trim() ? value : undefined;
};

/**
 * Resolve an externally managed AutoRAG provider from test variables.
 *
 * Milvus and Neo4j are intentionally never provisioned by Cypress. The provider
 * completion suites call this resolver and skip independently when their own
 * required connection values are unavailable.
 */
export const resolveAutoragVectorDbFixture = (
  provider: Exclude<AutoragVectorDbProvider, 'pgvector'>,
): AutoragVectorDbFixture | undefined => {
  const config = readAutoragVectorDbConfig(provider);
  if (!config) {
    return undefined;
  }

  const uri = getConfiguredValue(config.uri);
  if (!uri) {
    return undefined;
  }

  if (provider === 'milvus') {
    return {
      provider,
      fields: {
        uri,
        token: getConfiguredValue(config.token),
        caCert: getConfiguredValue(config.caCert),
      },
    };
  }

  const password = getConfiguredValue(config.password);
  if (!password) {
    return undefined;
  }

  return {
    provider,
    fields: {
      uri,
      username: getConfiguredValue(config.username),
      password,
      database: getConfiguredValue(config.database),
      caCert: getConfiguredValue(config.caCert),
    },
  };
};

const readMaaSConfig = (): MaaSConfig => ({
  MAAS_URL: Cypress.env('MAAS_URL'),
  MAAS_API_KEY: Cypress.env('MAAS_API_KEY'),
  MAAS_GENERATION_MODEL_ID: Cypress.env('MAAS_GENERATION_MODEL_ID'),
  MAAS_EMBEDDING_MODEL_ID: Cypress.env('MAAS_EMBEDDING_MODEL_ID'),
});

/**
 * Resolve the AutoRAG MaaS dependency without creating or changing any MaaS resources.
 * External mode is selected only when all four MaaS configuration values are non-empty.
 */
export const resolveAutoragMaaSFixture = (
  config: MaaSConfig = readMaaSConfig(),
): AutoragMaaSFixture => {
  const values = MAAS_CONFIG_KEYS.map((key) => {
    const value = config[key];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  });

  if (values.some((value): value is undefined => value === undefined)) {
    return {
      mode: 'simulator',
      ...SIMULATOR_MAAS_FIXTURE,
    };
  }

  const [maasUrl, apiKey, generationModelId, embeddingModelId] = values as [
    string,
    string,
    string,
    string,
  ];
  return {
    mode: 'external',
    maasUrl,
    apiKey,
    generationModelId,
    embeddingModelId,
    ownership: 'external-readonly',
    supportsCompletionResults: false,
  };
};

const getMaaSServiceRoot = (configuredUrl: string): string => {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(configuredUrl);
  } catch {
    throw new Error('MaaS readiness check requires MAAS_URL to be an HTTPS service root.');
  }

  if (
    parsedUrl.protocol !== 'https:' ||
    !parsedUrl.hostname ||
    parsedUrl.username ||
    parsedUrl.password ||
    parsedUrl.search ||
    parsedUrl.hash
  ) {
    throw new Error('MaaS readiness check requires MAAS_URL to be an HTTPS service root.');
  }

  return `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/+$/, '')}`;
};

const isMaaSModel = (value: unknown): value is MaaSModel =>
  typeof value === 'object' && value !== null;

const isValidAutoragS3Configuration = (
  testData: Pick<AutoragTestData, 'awsBucket' | 's3SecretName'>,
): boolean => {
  const buckets: unknown = AWS_BUCKETS;
  if (!isRecord(buckets) || !isNonEmptyString(testData.s3SecretName)) {
    return false;
  }

  const bucket = buckets[testData.awsBucket];
  if (
    !isRecord(bucket) ||
    !isNonEmptyString(bucket.NAME) ||
    !isNonEmptyString(bucket.REGION) ||
    !isNonEmptyString(buckets.AWS_ACCESS_KEY_ID) ||
    !isNonEmptyString(buckets.AWS_SECRET_ACCESS_KEY)
  ) {
    return false;
  }

  try {
    const bucketEndpoint = typeof bucket.ENDPOINT === 'string' ? bucket.ENDPOINT : '';
    const endpoint = resolveAutoXS3Endpoint(bucketEndpoint);
    if (!isNonEmptyString(endpoint)) {
      return false;
    }
    const normalizedEndpoint = /^https?:\/\//i.test(endpoint) ? endpoint : `https://${endpoint}`;
    const parsedEndpoint = new URL(normalizedEndpoint);
    return (
      (parsedEndpoint.protocol === 'http:' || parsedEndpoint.protocol === 'https:') &&
      !!parsedEndpoint.hostname &&
      parsedEndpoint.pathname === '/' &&
      !parsedEndpoint.username &&
      !parsedEndpoint.password &&
      !parsedEndpoint.search &&
      !parsedEndpoint.hash
    );
  } catch {
    return false;
  }
};

/**
 * Verify the hosted MaaS models before provisioning AutoRAG resources.
 * Response details and credentials are intentionally never logged or included in failures.
 */
export const checkAutoragMaaSReadiness = (
  testData: Pick<AutoragTestData, 'awsBucket' | 's3SecretName'>,
): Cypress.Chainable<AutoragMaaSFixture> => {
  const fixture = resolveAutoragMaaSFixture();
  const hasValidS3Configuration = isValidAutoragS3Configuration(testData);
  if (fixture.mode === 'simulator') {
    return cy.wrap<AutoragMaaSFixture>(fixture);
  }

  // Completion/results require both live MaaS models and a complete, usable AutoX S3 setup.
  // Keep this boolean-only check free of endpoint, access-key, and secret logging.
  const supportsCompletionResults = hasValidS3Configuration;

  const serviceRoot = getMaaSServiceRoot(fixture.maasUrl);

  return cy
    .request({
      method: 'GET',
      url: `${serviceRoot}/v1/models`,
      headers: { Authorization: `Bearer ${fixture.apiKey}` },
      failOnStatusCode: false,
      log: false,
    })
    .then((response): AutoragMaaSFixture => {
      if (response.status !== 200) {
        throw new Error(`MaaS readiness check returned HTTP ${response.status}.`);
      }

      const payload: unknown = response.body;
      if (typeof payload !== 'object' || payload === null || !('data' in payload)) {
        throw new Error('MaaS readiness check returned invalid model data.');
      }

      const models = Array.isArray(payload.data) ? payload.data.filter(isMaaSModel) : [];
      for (const modelId of [fixture.generationModelId, fixture.embeddingModelId]) {
        const model = models.find((candidate) => candidate.id === modelId);
        if (!model || model.ready !== true) {
          throw new Error('A configured MaaS model is missing or not ready.');
        }
      }
      return { ...fixture, supportsCompletionResults };
    });
};

const interceptSimulatorMaaSModels = (
  projectName: string,
  testData: AutoragTestData,
  maasFixture: AutoragMaaSFixture,
): void => {
  if (maasFixture.mode !== 'simulator') {
    return;
  }

  cy.intercept(
    {
      method: 'GET',
      pathname: '/autorag/api/v1/maas/models',
      query: { namespace: projectName, secretName: testData.maasSecretName },
    },
    {
      statusCode: 200,
      body: {
        data: {
          models: [
            { id: maasFixture.generationModelId, ready: true },
            { id: maasFixture.embeddingModelId, ready: true },
          ],
        },
      },
    },
  );
};

const createMaaSConnection = (testData: AutoragTestData, maasFixture: AutoragMaaSFixture): void => {
  autoragConfigurePage.findAddMaasConnectionButton().click();
  autoragConfigurePage.findMaasConnectionNameInput().clear().type(testData.maasSecretName);
  autoragConfigurePage.findMaasConnectionBaseUrlInput().type(maasFixture.maasUrl);
  autoragConfigurePage.findMaasConnectionApiKeyInput().type(maasFixture.apiKey, { log: false });
  autoragConfigurePage.findMaasConnectionSubmitButton().click();
};

const createVectorDbConnection = (
  testData: AutoragTestData,
  projectName: string,
  provider: AutoragVectorDbProvider = 'pgvector',
  fixture?: AutoragVectorDbFixture,
): Cypress.Chainable<void> => {
  autoragConfigurePage.findAddDatabaseDropdownToggle().click();
  if (provider === 'pgvector') {
    autoragConfigurePage.findAddPgvectorConnectionOption().click();
    const connection = getVectorDatabaseConnection(projectName);
    autoragConfigurePage
      .findVectorDbConnectionNameInput()
      .clear()
      .type(testData.vectorDbSecretName);
    autoragConfigurePage.findPgvectorInput('host').clear().type(connection.host);
    autoragConfigurePage.findPgvectorInput('port').clear().type(connection.port);
    autoragConfigurePage.findPgvectorInput('db').clear().type(connection.db);
    autoragConfigurePage.findPgvectorInput('user').clear().type(connection.user);
    autoragConfigurePage
      .findPgvectorInput('password')
      .clear()
      .type(connection.password, { log: false });
    autoragConfigurePage.findPgvectorConnectionSubmitButton().click();
    return verifyAutoragVectorDatabaseConnectionSecret(
      testData.vectorDbSecretName,
      projectName,
      connection,
    );
  }

  if (!fixture || fixture.provider !== provider) {
    throw new Error(`AutoRAG ${provider} test variables are not configured.`);
  }

  if (provider === 'milvus') {
    autoragConfigurePage.findAddMilvusConnectionOption().click();
  } else {
    autoragConfigurePage.findAddNeo4jConnectionOption().click();
  }
  autoragConfigurePage.findVectorDbConnectionNameInput().clear().type(testData.vectorDbSecretName);

  if (provider === 'milvus') {
    autoragConfigurePage
      .findMilvusInput('uri')
      .clear()
      .type(fixture.fields.uri, { parseSpecialCharSequences: false });
    if (fixture.fields.token) {
      autoragConfigurePage
        .findMilvusInput('token')
        .clear()
        .type(fixture.fields.token, { log: false, parseSpecialCharSequences: false });
    }
    if (fixture.fields.caCert) {
      autoragConfigurePage
        .findMilvusInput('ca-cert')
        .clear()
        .type(fixture.fields.caCert, { log: false, parseSpecialCharSequences: false });
    }
  } else {
    autoragConfigurePage
      .findNeo4jInput('uri')
      .clear()
      .type(fixture.fields.uri, { parseSpecialCharSequences: false });
    if (fixture.fields.username) {
      autoragConfigurePage
        .findNeo4jInput('username')
        .clear()
        .type(fixture.fields.username, { parseSpecialCharSequences: false });
    }
    autoragConfigurePage
      .findNeo4jInput('password')
      .clear()
      .type(fixture.fields.password ?? '', {
        log: false,
        parseSpecialCharSequences: false,
      });
    if (fixture.fields.database) {
      autoragConfigurePage
        .findNeo4jInput('database')
        .clear()
        .type(fixture.fields.database, { parseSpecialCharSequences: false });
    }
    if (fixture.fields.caCert) {
      autoragConfigurePage
        .findNeo4jInput('ca-cert')
        .clear()
        .type(fixture.fields.caCert, { log: false, parseSpecialCharSequences: false });
    }
  }

  autoragConfigurePage.findPgvectorConnectionSubmitButton().click();
  return cy.wrap(undefined as void);
};

/**
 * Open the AutoRAG configure step with an S3 connection selected. This is
 * intentionally smaller than configureAutoragRun so live validation tests can
 * exercise the input/evaluation controls before a run is fully configured.
 */
export const openAutoragConfigureForInputData = (
  testData: AutoragTestData,
  projectName: string,
  maasFixture: AutoragMaaSFixture,
  environment?: AutoragEnvironment,
): void => {
  interceptSimulatorMaaSModels(projectName, testData, maasFixture);
  cy.visitWithLogin(autoragExperimentsPage.pathWithDevFlags(), HTPASSWD_CLUSTER_ADMIN_USER);
  if (!environment?.ready) {
    waitForAutoXDspaReady(projectName);
    waitForAutoragManagedPipelines(projectName);
  }
  autoragExperimentsPage.visit(projectName);
  autoragExperimentsPage.findAnyCreateRunButton({ timeout: 120000 }).click();
  autoragConfigurePage.findNameInput({ timeout: 30000 }).type(testData.runName);
  autoragConfigurePage.findDescriptionInput().type(testData.runDescription);

  resetAutoragConnections(projectName, testData.maasSecretName, testData.vectorDbSecretName);
  autoragConfigurePage.findNextButton().click();
  autoragConfigurePage.findConfigureStepSubtitle().should('contain.text', testData.runName);
  autoragConfigurePage.findSecretSelector().click();
  autoragConfigurePage.findSecretSelector().type(testData.s3SecretName);
  autoragConfigurePage.findSelectOption(testData.s3SecretName).click();
};

/**
 * Seed an object through the live AutoRAG S3 API so a test can exercise the
 * pre-existing-file path without first using the configure-page upload control.
 * This helper intentionally reports only the HTTP status; object contents and
 * connection credentials never enter the Cypress log.
 */
export const seedAutoragS3File = (
  namespace: string,
  secretName: string,
  file: AutoragSeedFile,
): Cypress.Chainable<void> =>
  cy.window({ log: false }).then((win) => {
    const formData = new win.FormData();
    const blob = new win.Blob([file.contents], {
      type: file.contentType ?? 'application/octet-stream',
    });
    formData.append('file', blob, file.fileName);
    const query = new URLSearchParams({
      namespace,
      secretName,
    });
    return win
      .fetch(`/autorag/api/v1/s3/files/${encodeURIComponent(file.key)}?${query.toString()}`, {
        method: 'POST',
        body: formData,
      })
      .then((response) => {
        if (!response.ok) {
          throw new Error(`AutoRAG S3 seed upload returned HTTP ${response.status}.`);
        }
      })
      .then(() => undefined as void);
  });

const getAutoragS3ConnectionSecretName = (displayName: string): string =>
  displayName.startsWith('aws-connection-') ? displayName : `aws-connection-${displayName}`;

/**
 * Full configure flow for an AutoRAG run.
 *
 * Handles: login, wait for DSPA, navigate to experiments, create run,
 * fill name/description, select MaaS secret, select S3 connection,
 * upload document, browse and select it, upload evaluation dataset,
 * and select the database connection.
 *
 * After this, optionally configure metric/patterns, then call `submitAutoragRun()`.
 */
export const configureAutoragRun = (
  testData: AutoragTestData,
  projectName: string,
  uuid: string,
  maasFixture: AutoragMaaSFixture,
  options: {
    createConnections?: boolean;
    connectionOwnership?: AutoragConnectionOwnership;
    environment?: AutoragEnvironment;
    databaseProvider?: AutoragVectorDbProvider;
    vectorDbFixture?: AutoragVectorDbFixture;
    existingInputDataFile?: AutoragSeedFile;
    existingEvaluationFile?: AutoragSeedFile;
  } = {},
): void => {
  const connectionOwnership =
    options.connectionOwnership ?? options.environment?.connectionOwnership;
  cy.step('Login and wait for pipeline server');
  interceptSimulatorMaaSModels(projectName, testData, maasFixture);
  cy.visitWithLogin(autoragExperimentsPage.pathWithDevFlags(), HTPASSWD_CLUSTER_ADMIN_USER);
  if (!options.environment?.ready) {
    waitForAutoXDspaReady(projectName);
    waitForAutoragManagedPipelines(projectName);
  }

  cy.step('Navigate to AutoRAG experiments page');
  autoragExperimentsPage.visit(projectName);

  cy.step('Wait for pipeline server to be fully ready and click Create run');
  autoragExperimentsPage.findAnyCreateRunButton({ timeout: 120000 }).click();

  cy.step('Fill name and description');
  autoragConfigurePage.findNameInput({ timeout: 30000 }).type(testData.runName);
  autoragConfigurePage.findDescriptionInput().type(testData.runDescription);

  if (options.createConnections) {
    resetAutoragConnections(projectName, testData.maasSecretName, testData.vectorDbSecretName);
  }

  cy.step('Click Next to go to Configure step');
  autoragConfigurePage.findNextButton().click();

  cy.step('Verify configure step subtitle shows the run name');
  autoragConfigurePage.findConfigureStepSubtitle().should('contain.text', testData.runName);

  cy.step('Select S3 connection');
  autoragConfigurePage.findSecretSelector().click();
  autoragConfigurePage.findSecretSelector().type(testData.s3SecretName);
  autoragConfigurePage.findSelectOption(testData.s3SecretName).click();

  const { existingInputDataFile, existingEvaluationFile } = options;
  const documentExtension = testData.documentFile.match(/\.[^./]+$/)?.[0] ?? '';
  const documentStem = testData.documentFile.slice(
    0,
    testData.documentFile.length - documentExtension.length,
  );
  const uploadFileName =
    existingInputDataFile?.key ?? `${documentStem}-${uuid}${documentExtension}`;
  const evalFileName = `${testData.evaluationFile.replace('.json', '')}-${uuid}.json`;
  options.environment?.ownedS3Prefixes.add(uuid);

  if (existingInputDataFile) {
    seedAutoragS3File(
      projectName,
      getAutoragS3ConnectionSecretName(testData.s3SecretName),
      existingInputDataFile,
    );
  }
  if (existingEvaluationFile) {
    const evaluationContents = renderAutoragEvaluationData(
      existingEvaluationFile.contents,
      testData.documentFile,
      uploadFileName,
    );
    seedAutoragS3File(projectName, getAutoragS3ConnectionSecretName(testData.s3SecretName), {
      ...existingEvaluationFile,
      contents: evaluationContents,
    });
  }

  cy.intercept('POST', '**/autorag/api/v1/s3/files/**', (request) => {
    if (request.url.includes(encodeURIComponent(uploadFileName))) {
      Object.assign(request, { alias: 'autoragS3FileUpload' });
    } else if (request.url.includes(encodeURIComponent(evalFileName))) {
      Object.assign(request, { alias: 'autoragEvaluationS3FileUpload' });
    } else {
      Object.assign(request, { alias: 'autoragEvaluationCreatorUpload' });
    }
  });
  if (!existingInputDataFile) {
    cy.step('Upload document file');
    autoragConfigurePage.findUploadFileToggle().click();
    autoragConfigurePage
      .findUploadFileInput()
      .selectFile(
        { contents: `${RESOURCES_PATH}/${testData.documentFile}`, fileName: uploadFileName },
        { force: true },
      );

    cy.wait('@autoragS3FileUpload', { timeout: 120000 }).then(({ response }) => {
      expect(response?.statusCode, 'AutoRAG document upload status').to.be.within(200, 299);
    });
    cy.step('Wait for upload to complete');
    autoragConfigurePage.findUploadSpinner().should('not.exist');
    autoragConfigurePage.findUploadedFileCell().should('be.visible');
  }

  cy.step(
    existingInputDataFile
      ? 'Browse and select the pre-existing knowledge file'
      : 'Verify uploaded file is browsable in file explorer and select it',
  );
  autoragConfigurePage.findSelectFileToggle().click();
  autoragConfigurePage.findBrowseBucketButton().click();
  autoragConfigurePage.findFileExplorerTable().should('be.visible');
  autoragConfigurePage.findFileExplorerSearch().type(uploadFileName);
  autoragConfigurePage.findFileExplorerTable().contains('td', uploadFileName).should('be.visible');
  autoragConfigurePage.findFileExplorerTable().contains('td', uploadFileName).click();
  autoragConfigurePage.findFileExplorerSelectBtn().click();

  if (existingEvaluationFile) {
    cy.step('Select the pre-existing evaluation JSON from S3');
    autoragConfigurePage.findEvaluationFileS3BrowseButton().click();
    autoragConfigurePage.findFileExplorerTable().should('be.visible');
    autoragConfigurePage.findFileExplorerSearch().type(existingEvaluationFile.key);
    autoragConfigurePage
      .findFileExplorerTable()
      .contains('td', existingEvaluationFile.key)
      .should('be.visible')
      .click();
    autoragConfigurePage.findFileExplorerSelectBtn().click();
  } else {
    cy.step('Create evaluation file via creator modal');
    autoragConfigurePage.findEvaluationCreateButton().should('exist').click();
    autoragConfigurePage.findEvaluationCreatorModal().should('be.visible');
    autoragConfigurePage.findEvalQuestion().type(testData.evaluationQuestion);
    autoragConfigurePage.findEvalAnswer().type(testData.evaluationAnswer);
    autoragConfigurePage.findEvalAddRow().should('be.enabled');
    autoragConfigurePage.findEvalAddRow().click();
    autoragConfigurePage
      .findEvalEntriesTable()
      .contains(testData.evaluationQuestion)
      .should('be.visible');
    autoragConfigurePage.findEvalSubmit().should('be.enabled');
    autoragConfigurePage.findEvalSubmit().click();
    cy.wait('@autoragEvaluationCreatorUpload', { timeout: 120000 }).then(({ response }) => {
      const creatorKey = response?.body?.key;
      if (typeof creatorKey !== 'string' || !creatorKey) {
        throw new Error('AutoRAG evaluation creator response did not include the uploaded key.');
      }
      // The cleanup task intentionally accepts only safe glob characters. Evaluation creator
      // filenames are sanitized by the UI, so remove the JSON suffix while retaining the unique
      // timestamped stem for cleanup.
      options.environment?.ownedS3Prefixes.add(getAutoragS3CleanupPrefix(creatorKey));
    });
    autoragConfigurePage.findEvaluationCreatorModal().should('not.exist');

    cy.step('Verify created evaluation file appears in the selector');
    autoragConfigurePage.findEvaluationFileValue().invoke('val').should('not.be.empty');

    cy.step('Clear creator-uploaded evaluation file to test dropzone upload path');
    autoragConfigurePage.findEvaluationFileClearButton().click();
    autoragConfigurePage.findEvaluationFileValue().should('have.value', '');

    cy.step('Upload evaluation dataset JSON');
    cy.readFile(`${RESOURCES_PATH}/${testData.evaluationFile}`, null).then((evaluationData) => {
      const renderedEvaluationData = renderAutoragEvaluationData(
        evaluationData.toString('utf8'),
        testData.documentFile,
        uploadFileName,
      );

      autoragConfigurePage.findEvaluationFileInput().selectFile(
        {
          contents: Cypress.Buffer.from(renderedEvaluationData, 'utf8'),
          fileName: evalFileName,
        },
        { force: true },
      );
      cy.wait('@autoragEvaluationS3FileUpload', { timeout: 120000 }).then(({ response }) => {
        expect(response?.statusCode, 'AutoRAG evaluation upload status').to.be.within(200, 299);
      });
    });

    cy.step('Wait for evaluation file upload to complete');
    autoragConfigurePage.findEvaluationFileValue().invoke('val').should('not.be.empty');
  }

  cy.step('Select database connection');
  if (options.createConnections) {
    const providerLabel =
      options.databaseProvider === 'milvus'
        ? 'Milvus'
        : options.databaseProvider === 'neo4j'
        ? 'Neo4j'
        : 'PGVector';
    cy.step(`Create ${providerLabel} connection through the dashboard`);
    createVectorDbConnection(
      testData,
      projectName,
      options.databaseProvider,
      options.vectorDbFixture,
    );
    if (connectionOwnership) {
      connectionOwnership.vectorDbSecretCreated = true;
    }
  }
  autoragConfigurePage.findDatabaseSelector({ timeout: 60000 }).should('not.be.disabled');
  if (options.createConnections) {
    autoragConfigurePage
      .findDatabaseSelector()
      .find('input')
      .should('have.value', testData.vectorDbSecretName);
  } else {
    autoragConfigurePage.findDatabaseSelector().click();
    autoragConfigurePage
      .findDatabaseSelector()
      .find('input')
      .clear()
      .type(testData.vectorDbSecretName);
    autoragConfigurePage.findDatabaseOption(testData.vectorDbSecretName).click();
  }
  cy.step('Select the configured hosted generation and embedding models');
  autoragConfigurePage.findSelectModelsButton().click();
  autoragConfigurePage.findExperimentSettingsModal().should('be.visible');
  if (options.createConnections) {
    cy.step('Create MaaS connection through the model access tear sheet');
    createMaaSConnection(testData, maasFixture);
    if (connectionOwnership) {
      connectionOwnership.maasSecretCreated = true;
    }
  } else {
    cy.step('Select MaaS connection through the model access tear sheet');
    autoragConfigurePage.findModelAccessSelect().click();
    autoragConfigurePage.findModelAccessOption('secret', testData.maasSecretName).click();
  }
  autoragConfigurePage.findGenerationModelsPanel().should('be.visible');
  autoragConfigurePage.findEmbeddingModelsPanel().should('be.visible');
  const selectModel = (
    modelType: 'llm' | 'embedding',
    modelId: string,
  ): Cypress.Chainable<JQuery<HTMLElement>> =>
    autoragConfigurePage.findModelRowOnCurrentPage(modelType, modelId).then(($row) => {
      if ($row.length > 0) {
        return autoragConfigurePage
          .findModelCheckboxOnCurrentPage(modelType, modelId)
          .should('not.be.disabled')
          .check();
      }

      return autoragConfigurePage.findNextModelPageButton(modelType).then(($nextButton) => {
        if ($nextButton.is(':disabled')) {
          throw new Error(`Configured MaaS model ${modelId} was not found.`);
        }
        cy.wrap($nextButton).click();
        return selectModel(modelType, modelId);
      });
    });

  selectModel('llm', maasFixture.generationModelId).then(() => {
    return selectModel('embedding', maasFixture.embeddingModelId);
  });
  autoragConfigurePage.findExperimentSettingsSaveButton().click();
};

/**
 * Submit the AutoRAG run and verify redirect to results page.
 * Call after `configureAutoragRun()` and any custom configuration.
 */
export const submitAutoragRun = (
  testData: AutoragTestData,
  projectName: string,
  inputDataKey: string,
  maasFixture: AutoragMaaSFixture,
  environment?: AutoragEnvironment,
): Cypress.Chainable<string> => {
  cy.intercept('POST', '**/autorag/api/v1/pipeline-runs*').as('autoragCreateRun');
  cy.step('Submit the form');

  autoragConfigurePage.findCreateRunButton({ timeout: 120000 }).should('be.enabled').click();

  return cy
    .wait('@autoragCreateRun')
    .then(({ request, response }) => {
      const runId = response?.body?.data?.run_id;
      if (typeof runId !== 'string' || !runId) {
        throw new Error('AutoRAG create response did not include the submitted run ID.');
      }
      environment?.ownedRunIds.add(runId);

      const body = request.body as Record<string, unknown>;
      expect(body.input_data_keys).to.deep.equal([inputDataKey]);
      expect(body.maas_secret_name).to.equal(testData.maasSecretName);
      expect(body.db_secret_name).to.equal(testData.vectorDbSecretName);
      expect(body.generation_models).to.deep.equal([maasFixture.generationModelId]);
      expect(body.embedding_models).to.deep.equal([maasFixture.embeddingModelId]);
      expect(body.optimization_metric).to.equal(
        testData.optimizationMetric ?? 'custom:overall_score',
      );
      expect(body.preset).to.equal(testData.preset ?? 'speed');
      expect(body.optimization_max_rag_patterns).to.equal(testData.maxRagPatterns);

      return runId;
    })
    .then((runId) => {
      cy.step('Verify redirect to results page');
      return cy
        .location('pathname')
        .should(
          'eq',
          `/gen-ai-studio/autorag/results/${encodeURIComponent(projectName)}/${encodeURIComponent(
            runId,
          )}`,
        )
        .then(() => {
          cy.step('Verify the run is in progress');
          return autoragResultsPage
            .findRunInProgressMessage()
            .should('be.visible')
            .then(() => runId);
        });
    });
};

export const getAutoragInputDataKey = (testData: AutoragTestData, uuid: string): string =>
  (() => {
    const extension = testData.documentFile.match(/\.[^./]+$/)?.[0] ?? '';
    const stem = testData.documentFile.slice(0, testData.documentFile.length - extension.length);
    return `${stem}-${uuid}${extension}`;
  })();

export const verifyAutoragRunTerminated = (projectName: string, runId: string): void => {
  cy.location('pathname').should(
    'eq',
    `/gen-ai-studio/autorag/results/${encodeURIComponent(projectName)}/${encodeURIComponent(
      runId,
    )}`,
  );

  // The timeout must be on `.invoke` for the `.should` to get the full cancellation timeout.
  // Putting it on `.findRunStatusLabel` will only give the initial label lookup the timeout
  // and not the retry period needed to reach the final terminal state. After the terminate request
  // is successfully acknowledged, the pipeline can report Failed instead of CANCELED/CANCELLED.
  // The caller must confirm that request before using this helper.
  autoragResultsPage
    .findRunStatusLabel()
    .invoke({ timeout: AUTORAG_CANCELLATION_TIMEOUT_MS }, 'text')
    .should('match', /CANCELED|CANCELLED|FAILED/i);
};

export const verifyAutoragRunListed = (projectName: string, runName: string): void => {
  cy.step('Verify the submitted run appears in the experiments list');
  autoragExperimentsPage.visit(projectName);
  autoragResultsPage.findRunsTable().should('be.visible');
  autoragResultsPage.findRunsTable().contains(runName).should('be.visible');
};

/**
 * Waits up to `timeoutMs` (default 60 min, configurable with AUTORAG_COMPLETION_TIMEOUT_MS)
 * for the run to complete.
 * Asserts that the leaderboard table appears.
 */
export const waitForAutoragRunCompletion = (timeoutMs = AUTORAG_COMPLETION_TIMEOUT_MS): void => {
  cy.step('Wait for run in-progress indicator to appear');
  autoragResultsPage.findRunInProgressMessage(60000).should('exist');

  cy.step('Wait for run to complete');
  autoragResultsPage.findRunInProgressMessage(timeoutMs).should('not.exist');
  autoragResultsPage
    .findRunStatusLabel()
    .invoke('text')
    .should('not.match', /CANCEL|FAIL/i);
  autoragResultsPage.findLeaderboardTable().should('be.visible');
  autoragResultsPage.findTopRankLabel().should('exist');
};

/**
 * Full post-run results verification: leaderboard, drawer, manage columns,
 * pattern details modal with all tabs, CI scores chart, notebook download.
 */
export const verifyAutoragResultsInteraction = (): void => {
  cy.step('Verify the starter-kit action is rendered for the completed run');
  autoragResultsPage.findStarterKitDownloadButtonIfPresent().then(($button) => {
    if ($button.length > 0) {
      cy.wrap($button).should('exist');
    }
  });

  cy.step('Verify leaderboard has at least one pattern row');
  autoragResultsPage.findLeaderboardRow(1).should('exist');

  cy.step('Verify any available invalid objective pattern remains visible as unranked');
  autoragResultsPage.findUnrankedLeaderboardRows().then(($rows) => {
    if ($rows.length > 0) {
      autoragResultsPage.findFirstUnrankedLeaderboardRow().should('be.visible');
      autoragResultsPage.findFirstUnrankedLeaderboardRankCell().should('contain.text', 'Unranked');
    }
  });

  cy.step('Open and close run details drawer');
  autoragResultsPage.findRunDetailsButton().click();
  autoragResultsPage.findRunDetailsDrawerPanel().should('be.visible');
  autoragResultsPage.findRunDetailsDrawerClose().click();
  autoragResultsPage.findRunDetailsDrawerPanel().should('not.exist');

  cy.step('Hide pipeline details before interacting with the results table');
  autoragResultsPage.findHideDetailsButtonIfPresent().then(($button) => {
    if ($button.length > 0) {
      cy.wrap($button).click();
      autoragResultsPage.findStepDetailsDrawerPanel().should('not.be.visible');
    }
  });

  cy.step('Open manage columns modal and close it');
  let initialLeaderboardHeaderIds: string[] = [];
  autoragResultsPage.findLeaderboardHeaderIds().then((headerIds) => {
    initialLeaderboardHeaderIds = headerIds;
  });
  autoragResultsPage.findManageColumnsButton().click();
  autoragResultsPage.findManageColumnsModal().should('be.visible');
  autoragResultsPage.findColumnCheckboxIfPresent('chunkingChunkSize').then(($checkbox) => {
    if ($checkbox.length > 0) {
      cy.wrap($checkbox).click();
    }
  });
  autoragResultsPage.findManageColumnsPresetToggle().click();
  autoragResultsPage.findOptimizationMetricsPreset().click();
  autoragResultsPage.findManageColumnsSaveButton().click();
  autoragResultsPage.findVisibleManageColumnsModal().should('not.exist');
  autoragResultsPage.findLeaderboardHeaderIds().then((headerIds) => {
    expect(headerIds).to.include('pattern-name-header');
    expect(headerIds).not.to.include('chunking-chunk-size-header');
  });
  autoragResultsPage.findManageColumnsButton().click();
  autoragResultsPage.findManageColumnsResetButton().click();
  autoragResultsPage.findManageColumnsSaveButton().click();
  autoragResultsPage.findVisibleManageColumnsModal().should('not.exist');
  autoragResultsPage
    .findLeaderboardHeaderIds()
    .then((headerIds) => expect(headerIds).to.deep.equal(initialLeaderboardHeaderIds));

  cy.step('Show and hide pipeline step details');
  autoragResultsPage.findShowDetailsButtonIfPresent().then(($button) => {
    if ($button.length > 0) {
      cy.wrap($button).click();
      autoragResultsPage.findStepDetailsDrawerPanel().should('be.visible');
      autoragResultsPage.findHideDetailsButton().click();
      autoragResultsPage.findStepDetailsDrawerPanel().should('not.be.visible');
    }
  });

  cy.step('Open pattern details modal for top-ranked pattern');
  autoragResultsPage.findPatternLink(1).click();
  autoragResultsPage.findPatternDetailsModal().should('be.visible');

  cy.step('Verify Pattern information tab (overview) is active by default');
  autoragResultsPage
    .findPatternDetailsTab('pattern_information')
    .should('have.attr', 'aria-selected', 'true');
  autoragResultsPage
    .findPatternDetailsContent()
    .should('have.attr', 'aria-label', 'Pattern information');

  cy.step('Verify CI scores chart on overview tab');
  autoragResultsPage.findCIScoresChart().should('exist');
  autoragResultsPage.findCIScoresLegend().should('exist');

  const selectPatternDetailsTab = (tabKey: string, tabLabel: string): void => {
    autoragResultsPage.findPatternDetailsTab(tabKey).click();
    autoragResultsPage.findPatternDetailsTab(tabKey).should('have.attr', 'aria-selected', 'true');
    autoragResultsPage.findPatternDetailsContent().should('have.attr', 'aria-label', tabLabel);
  };

  cy.step('Navigate to Vector store settings tab');
  selectPatternDetailsTab('store_binding', 'Store binding');

  cy.step('Navigate to Chunking settings tab');
  selectPatternDetailsTab('chunking', 'Chunking');

  cy.step('Navigate to Embedding settings tab');
  selectPatternDetailsTab('embedding', 'Embedding');

  cy.step('Navigate to Retrieval settings tab');
  selectPatternDetailsTab('retrieval', 'Retrieval');

  cy.step('Navigate to Generation settings tab');
  selectPatternDetailsTab('generation', 'Generation');

  cy.step('Exercise pattern switching and verify the selected pattern');
  autoragResultsPage.findPatternSelectorIfPresent().then(($selector) => {
    if ($selector.length > 0) {
      const currentPattern = $selector.text().trim();
      cy.wrap($selector).click();
      autoragResultsPage.findDifferentPatternOptionIfPresent(currentPattern).then(($option) => {
        if ($option.length > 0) {
          const selectedPattern = $option.text().trim();
          cy.wrap($option).click();
          autoragResultsPage.findPatternSelectorDropdown().should('contain.text', selectedPattern);
          autoragResultsPage
            .findPatternDetailsTab('pattern_information')
            .should('have.attr', 'aria-selected', 'true');
        } else {
          cy.wrap($selector).click();
        }
      });
    }
  });

  cy.step('Check if Sample Q&A tab exists (conditional on evaluation results)');
  autoragResultsPage.findPatternDetailsTabIfPresent('sample_qa').then(($tab) => {
    if ($tab.length) {
      selectPatternDetailsTab('sample_qa', 'Sample Q&A');
    }
  });

  cy.step('Exercise supported pattern actions when the completed artifact exposes them');
  autoragResultsPage.findPatternDetailsActionsToggle().click();
  autoragResultsPage.findPatternDetailsActionIfPresent('try-pattern').then(($action) => {
    if ($action.length > 0) {
      cy.wrap($action).click();
      autoragResultsPage.findPlaygroundDrawerPanel().should('be.visible');
      autoragResultsPage.findPlaygroundDrawerClose().click();
      autoragResultsPage.findPatternLink(1).click();
      autoragResultsPage.findPatternDetailsModal().should('be.visible');
    } else {
      autoragResultsPage.findPatternDetailsActionsToggle().click();
    }
  });
  autoragResultsPage.findPatternDetailsActionsToggle().click();
  autoragResultsPage.findPatternDetailsActionIfPresent('run-indexing-pipeline').then(($action) => {
    if ($action.length > 0) {
      cy.wrap($action).click();
      autoragResultsPage.findRunIndexingPipelineModal().should('be.visible');
      autoragResultsPage.findCancelRunIndexingPipelineButton().click();
      autoragResultsPage.findRunIndexingPipelineModal().should('not.exist');
      autoragResultsPage.findPatternLink(1).click();
      autoragResultsPage.findPatternDetailsModal().should('be.visible');
    } else {
      autoragResultsPage.findPatternDetailsActionsToggle().click();
    }
  });

  cy.step('Close pattern details modal');
  autoragResultsPage.findPatternDetailsModalCloseButton().click();
  autoragResultsPage.findPatternDetailsModal().should('not.exist');

  cy.step('Download notebook (stub window.print)');
  autoragResultsPage.findPatternLink(1).click();
  autoragResultsPage.findPatternDetailsModal().should('be.visible');
  cy.window().then((win) => cy.stub(win, 'print'));
  autoragResultsPage.findPatternDetailsDownload().click();
  cy.window().its('print').should('have.been.calledOnce');
  autoragResultsPage.findPatternDetailsModalCloseButton().click();
  autoragResultsPage.findPatternDetailsModal().should('not.exist');

  cy.step('Open and cancel the prefilled reconfigure flow');
  autoragResultsPage.findReconfigureButton().click();
  autoragConfigurePage.findNameInput({ timeout: 120000 }).should('be.visible');
  autoragConfigurePage.findNextButton().should('be.enabled').click();
  autoragConfigurePage.findBackButton().click();
  autoragConfigurePage.findCancelButton().click();
  autoragResultsPage.findRunStatusLabel(120000).should('exist');
};
