/* eslint-disable camelcase */
import { aiAssetsPage } from '~/__tests__/cypress/cypress/pages/aiAssetsPage';
import { modelsTabPage } from '~/__tests__/cypress/cypress/pages/modelsTabPage';
import { setupModelsTabIntercepts } from '~/__tests__/cypress/cypress/support/helpers/modelsTab/modelsTabTestHelpers';
import { mockAAModel } from '~/__mocks__/genAiFixtures';

const TEST_NAMESPACE = 'test-namespace';

const AI_MODELS = [
  mockAAModel({
    model_name: 'Llama-3B-Internal',
    model_id: 'llama-3b-internal',
    display_name: 'Llama 3B Internal',
    description: 'Locally deployed Llama model',
    usecase: 'text-generation',
    status: 'Running',
    model_source_type: 'namespace',
    model_type: 'llm',
    endpoints: ['internal: http://llama-3b.test-namespace.svc.cluster.local:8080'],
  }),
  mockAAModel({
    model_name: 'GPT-4-External',
    model_id: 'gpt-4-external',
    display_name: 'GPT-4 External',
    description: 'External GPT-4 model',
    usecase: 'text-generation',
    status: 'Running',
    model_source_type: 'custom_endpoint',
    model_type: 'llm',
    endpoints: ['https://api.openai.com/v1/models/gpt-4'],
  }),
  mockAAModel({
    model_name: 'Embedding-Model',
    model_id: 'embedding-model',
    display_name: 'Embedding Model',
    description: 'Custom endpoint embedding model',
    usecase: 'embedding',
    status: 'Stop',
    model_source_type: 'custom_endpoint',
    model_type: 'embedding',
    endpoints: ['http://embedding.cluster.local:8080'],
  }),
];

const MAAS_MODELS = [
  mockAAModel({
    model_id: 'maas-llama-70b',
    model_name: 'Llama 70B MaaS',
    display_name: 'Llama 70B MaaS',
    description: 'Llama 70B via Models as a Service',
    usecase: 'text-generation',
    status: 'Running',
    endpoints: ['external:https://maas.example.com/v1/models/llama-70b'],
    model_type: 'llm',
    serving_runtime: 'MaaS',
    api_protocol: 'OpenAI',
    version: '',
    model_source_type: 'maas',
  }),
];

describe('AI Assets - Models Tab', () => {
  beforeEach(() => {
    setupModelsTabIntercepts({
      namespace: TEST_NAMESPACE,
      aiModels: AI_MODELS,
      maasModels: MAAS_MODELS,
    });

    aiAssetsPage.visit(TEST_NAMESPACE);
  });

  it(
    'should display the models table with correct columns and data',
    { tags: ['@GenAI', '@ModelsTab', '@AIAssets'] },
    () => {
      cy.step('Verify the models table is visible');
      modelsTabPage.findTable().should('be.visible');

      cy.step('Verify the table has 4 rows (3 AI + 1 MaaS)');
      modelsTabPage.findTableRows().should('have.length', 4);

      cy.step('Verify Internal model row');
      const internalRow = modelsTabPage.getRow('Llama 3B Internal');
      internalRow.findUseCaseCell().should('contain.text', 'text-generation');
      internalRow.findStatusCell().should('contain.text', 'Ready');
      internalRow.findEndpointCell().findByTestId('endpoint-view-button').should('exist');
      internalRow.findPlaygroundCell().findByTestId('try-playground-button').should('be.enabled');

      cy.step('Verify External model row');
      const externalRow = modelsTabPage.getRow('GPT-4 External');
      externalRow.findStatusCell().should('contain.text', 'Ready');
      externalRow.findEndpointCell().findByTestId('endpoint-view-button').should('exist');

      cy.step('Verify Embedding model row');
      const embeddingRow = modelsTabPage.getRow('Embedding Model');
      embeddingRow.findUseCaseCell().should('contain.text', 'embedding');
      embeddingRow.findStatusCell().should('contain.text', 'Inactive');

      cy.step('Verify MaaS model row');
      const maasRow = modelsTabPage.getRow('Llama 70B MaaS');
      maasRow.findUseCaseCell().should('contain.text', 'text-generation');
      maasRow.findStatusCell().should('contain.text', 'Ready');
      maasRow.findEndpointCell().findByTestId('endpoint-view-button').should('exist');
    },
  );
});

describe('AI Assets - Models Tab (MaaS disabled)', () => {
  beforeEach(() => {
    setupModelsTabIntercepts({
      namespace: TEST_NAMESPACE,
      aiModels: AI_MODELS,
      maasModels: MAAS_MODELS,
    });
  });

  it(
    'should only show AI models when modelAsService flag is disabled',
    { tags: ['@GenAI', '@ModelsTab', '@AIAssets', '@FeatureFlag'] },
    () => {
      cy.step('Visit with modelAsService feature flag disabled');
      aiAssetsPage.visit(TEST_NAMESPACE, { modelAsService: 'false' });

      cy.step('Verify the table shows only AI models (no MaaS)');
      modelsTabPage.findTable().should('be.visible');
      modelsTabPage.findTableRows().should('have.length', 3);

      cy.step('Verify MaaS model is not present');
      modelsTabPage.findTable().should('not.contain.text', 'Llama 70B MaaS');

      cy.step('Verify AI models are still present');
      modelsTabPage.findTable().should('contain.text', 'Llama 3B Internal');
      modelsTabPage.findTable().should('contain.text', 'GPT-4 External');
      modelsTabPage.findTable().should('contain.text', 'Embedding Model');

      cy.step('Verify no warning alert is shown');
      modelsTabPage.findWarningAlert().should('not.exist');
    },
  );
});

describe('AI Assets - Models Tab (MaaS tenant)', () => {
  const TENANTS_PATH = '/maas/api/v1/tenants';

  beforeEach(() => {
    setupModelsTabIntercepts({
      namespace: TEST_NAMESPACE,
      aiModels: AI_MODELS,
      maasModels: MAAS_MODELS,
    });
  });

  it(
    'should request the models with the default tenant',
    { tags: ['@GenAI', '@ModelsTab', '@AIAssets'] },
    () => {
      cy.intercept('GET', TENANTS_PATH, {
        data: { tenants: [{ name: 'T1' }, { name: 'T2', default: true }] },
      });
      aiAssetsPage.visit(TEST_NAMESPACE);

      modelsTabPage.findTableRows().should('have.length', 4);
      cy.get('@aaModels.all').each((call) =>
        cy.wrap(call).its('request.headers').should('have.property', 'x-maas-tenant', 'T2'),
      );
    },
  );

  it(
    'should request the models without a tenant header when tenant discovery fails',
    { tags: ['@GenAI', '@ModelsTab', '@AIAssets'] },
    () => {
      cy.intercept('GET', TENANTS_PATH, { statusCode: 500, body: {} }).as('tenants');
      aiAssetsPage.visit(TEST_NAMESPACE);

      modelsTabPage.findTableRows().should('have.length', 4);
      cy.get('@tenants.all').should('not.be.empty');
      cy.get('@aaModels').its('request.headers').should('not.have.property', 'x-maas-tenant');
    },
  );

  it(
    'should not look up tenants when modelAsService flag is disabled',
    { tags: ['@GenAI', '@ModelsTab', '@AIAssets', '@FeatureFlag'] },
    () => {
      cy.intercept('GET', TENANTS_PATH, { data: { tenants: [{ name: 'T2' }] } }).as('tenants');
      aiAssetsPage.visit(TEST_NAMESPACE, { modelAsService: 'false' });

      modelsTabPage.findTableRows().should('have.length', 3);
      cy.get('@tenants.all').should('have.length', 0);
      cy.get('@aaModels').its('request.headers').should('not.have.property', 'x-maas-tenant');
    },
  );
});
