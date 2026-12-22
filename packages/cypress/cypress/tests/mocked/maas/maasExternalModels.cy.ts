import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { ProjectModel } from '@odh-dashboard/internal/api/models/index';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  addProviderReferenceWizard,
  createExternalModelPage,
  deleteExternalModelModal,
  editExternalModelPage,
  editProviderReferenceModal,
  externalModelProviderUrlModal,
  externalModelsPage,
  externalProvidersPage,
  pathModal,
  phaseModal,
  overviewTabPage,
} from '../../../pages/modelsAsAService';
import {
  mockExternalModel,
  mockExternalModels,
  mockExternalProvider,
  mockExternalProvidersForCreateFlow,
  mockMaasNamespaces,
  mockMaasSecrets,
  interceptMaasGovernanceData,
  mockSubscriptionFormData,
} from '../../../utils/maasUtils';

const TEST_PROJECT = 'test-project';

const setupCommonIntercepts = () => {
  asProductAdminUser();
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true }));
  cy.interceptOdh('GET /maas/api/v1/whoami', {
    data: { sub: 'test-user', isAdmin: false },
  });
  cy.interceptOdh('GET /maas/api/v1/is-maas-admin', { data: { allowed: false } });
  cy.interceptOdh('GET /maas/api/v1/user', {
    data: { userId: 'test-user', clusterAdmin: false },
  });
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([mockProjectK8sResource({ k8sName: TEST_PROJECT })]),
  );
  cy.interceptOdh('GET /maas/api/v1/namespaces', { data: mockMaasNamespaces([TEST_PROJECT]) });
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
        [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
      },
      conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
    }),
  );
};

describe('External Models Page', () => {
  beforeEach(() => {
    setupCommonIntercepts();
  });

  it('should show the external models page', () => {
    cy.interceptOdh(
      'GET /maas/api/v1/externalmodel',
      { query: { namespace: TEST_PROJECT } },
      { data: [] },
    );
    externalModelsPage.visit();
    externalModelsPage.findExternalModelsTab().should('exist');
    externalModelsPage.findTabPageTitle().should('exist');
    externalModelsPage.findDescription().should('exist');
    externalModelsPage.findPage().should('exist');
    externalModelsPage.findProjectSelector().should('exist');
    externalModelsPage.findEmptyState().should('exist');
    externalModelsPage.findMaaSGovernanceLink().should('not.exist');
  });

  it('should link to MaaS Governance when the only external model is missing a MaaSModelRef', () => {
    const model = mockExternalModel({ maaSModelRef: undefined });
    cy.interceptOdh(
      'GET /maas/api/v1/externalmodel',
      { query: { namespace: TEST_PROJECT } },
      { data: [model] },
    );

    externalModelsPage.visit();
    externalModelsPage.findRows().should('have.length', 1);
    externalModelsPage.getRow('GPT-4o External').findPendingAccess().should('be.visible');
    externalModelsPage
      .findMaaSGovernanceLink()
      .should('be.visible')
      .and('have.attr', 'href', '/maas/maas-governance');
  });

  it('should not show the external models page when models as a service is disabled', () => {
    cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: false }));
    externalModelsPage.visit();
    externalModelsPage.findExternalModelsTab().should('not.exist');
    externalModelsPage.findPage().should('not.exist');
  });

  it('should not show the external models tab when MaaS is not ready in the DSC', () => {
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
          [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
        },
        conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'False', reason: 'NotReady' }],
      }),
    );
    externalModelsPage.visit();
    externalModelsPage.findExternalModelsTab().should('not.exist');
    externalModelsPage.findPage().should('not.exist');
  });

  it('should link to the external providers page', () => {
    cy.interceptOdh(
      'GET /maas/api/v1/externalmodel',
      { query: { namespace: TEST_PROJECT } },
      { data: [] },
    );
    cy.interceptOdh(
      'GET /maas/api/v1/externalprovider',
      { query: { namespace: TEST_PROJECT } },
      { data: [] },
    );
    externalModelsPage.visit();
    externalModelsPage.findExternalProvidersButton().click();
    externalProvidersPage.findPageTitle().should('exist');
  });

  describe('with external models', () => {
    beforeEach(() => {
      const models = mockExternalModels().map((model) =>
        model.name === 'gpt-4o-external'
          ? {
              ...model,
              maaSModelRef: {
                phase: 'Pending',
                governanceAttached: false,
                statusMessage: 'Awaiting governance pairing',
              },
            }
          : model,
      );
      cy.interceptOdh(
        'GET /maas/api/v1/externalmodel',
        { query: { namespace: TEST_PROJECT } },
        { data: models },
      );
      externalModelsPage.visit();
      externalModelsPage.findTable().should('exist');
    });

    it('should display table content with status popover and expanded provider details', () => {
      externalModelsPage.findRows().should('have.length', 4);
      const columnLabels = ['Model', 'Status', 'Provider references', 'User access'];
      externalModelsPage.findColumnHeaders().should(($headers) => {
        expect(Array.from($headers, (header) => header.textContent.trim())).to.deep.equal(
          columnLabels,
        );
      });

      const gptRow = externalModelsPage.getRow('GPT-4o External');
      gptRow.findLabeledCells().should(($cells) => {
        expect(Array.from($cells, (cell) => cell.getAttribute('data-label'))).to.deep.equal(
          columnLabels,
        );
      });
      gptRow.findKebabAfterUserAccess().should('exist');
      gptRow.findName().should('contain.text', 'GPT-4o External');
      gptRow
        .findDescription()
        .should('contain.text', 'External GPT-4o model routed through OpenAI provider.');
      gptRow.findProviderLabel('openai-prod').should('contain.text', 'OpenAI Production');
      gptRow.findPhaseLabel().should('contain.text', 'Ready');
      gptRow.findPendingAccess().should('exist');

      gptRow.findExpandButton().click();
      gptRow.findExpandedProviderName('openai-prod').should('contain.text', 'OpenAI Production');
      gptRow.findExpandedAuthMechanism('openai-prod').should('contain.text', 'API key');
      gptRow.findExpandedCredentialSecret('openai-prod').should('contain.text', 'openai-api-key');
      gptRow.findExpandedProviderStatus('openai-prod').should('contain.text', 'Ready');
      gptRow.findExpandedApiFormat('openai-prod').should('contain.text', 'openai-chat');
      gptRow.findExpandedTargetModel('openai-prod').should('contain.text', 'gpt-4o');
      gptRow
        .findExpandedWeight('openai-prod')
        .should('contain.text', '1')
        .and('contain.text', '(100%)');

      gptRow.findExpandedViewUrlButton('openai-prod').click();
      externalModelProviderUrlModal.findInputValue().should('have.value', 'api.openai.com');
      externalModelProviderUrlModal.findProviderRef().should('contain.text', 'OpenAI');
      externalModelProviderUrlModal.findTargetModelId().should('contain.text', 'gpt-4o');
      externalModelProviderUrlModal.findCloseButton().click();

      gptRow.findExpandedViewPathButton('openai-prod').click();
      pathModal.findInputValue().should('have.value', '/v1/chat/completions');
      pathModal.findSubContent().should('contain.text', 'OpenAI');
      pathModal.findCloseButton().click();

      const splitRow = externalModelsPage.getRow('Claude A/B Split');
      splitRow.findUserAccess().should('have.text', 'Subscribed Users (MaaS)');
      splitRow.findPendingAccess().should('not.exist');
      splitRow.findExpandButton().click();
      splitRow
        .findExpandedProviderName('anthropic-dev')
        .should('contain.text', 'Anthropic Development');
      splitRow
        .findExpandedWeight('anthropic-dev')
        .should('contain.text', '6')
        .and('contain.text', '(60%)');
      splitRow
        .findExpandedAuthMechanism('bedrock-us-east')
        .should('contain.text', 'Signature Version 4');
      splitRow
        .findExpandedCredentialSecret('bedrock-us-east')
        .should('contain.text', 'bedrock-credentials-us-east');
      splitRow
        .findExpandedWeight('bedrock-us-east')
        .should('contain.text', '4')
        .and('contain.text', '(40%)');

      splitRow.findExpandedViewUrlButton('bedrock-us-east').click();
      externalModelProviderUrlModal
        .findInputValue()
        .should('have.value', 'bedrock.us-east-1.amazonaws.com');
      externalModelProviderUrlModal.findProviderRef().should('contain.text', 'AWS Bedrock');
      externalModelProviderUrlModal
        .findTargetModelId()
        .should('contain.text', 'anthropic.claude-3-sonnet');
      externalModelProviderUrlModal.findCloseButton().click();

      splitRow.findExpandedViewPathButton('anthropic-dev').click();
      pathModal.findInputValue().should('have.value', '/v1/messages');
      pathModal.findSubContent().should('contain.text', 'Anthropic');
      pathModal.findCloseButton().click();

      const awaitingRow = externalModelsPage.getRow('Awaiting Pairing Model');
      awaitingRow.findPhaseLabel().should('contain.text', 'Pending');
      awaitingRow.findPhaseLabel().click();
      phaseModal.find().should('exist');
      phaseModal.findAlert().should('exist');
      phaseModal.findAlertBody().should('exist');
      phaseModal.findApiDetailsButton().should('exist').click();
      phaseModal.findAlertDetailsCodeBlock().should('exist');
      phaseModal.findCloseButton().click();
      phaseModal.shouldBeOpen(false);

      awaitingRow.findUserAccess().should('contain.text', 'Subscribed Users (MaaS)');
      awaitingRow.findUserAccess().findByTestId('edit-model-user-access').should('not.exist');
      awaitingRow.findPendingAccess().should('exist').click();
      awaitingRow
        .findPendingAccessPopover()
        .should('exist')
        .should('contain.text', 'MaaS Governance');
      awaitingRow.findPendingAccessPopover().findByRole('button', { name: /close/i }).click();

      const missingRefRow = externalModelsPage.getRow('Missing Ref Model');
      missingRefRow.findPhaseLabel().should('contain.text', 'Ready');
      missingRefRow.findPendingAccess().should('exist').click();
      missingRefRow
        .findPendingAccessPopover()
        .should('exist')
        .should('contain.text', 'A MaaSModelRef is required');
    });

    it('should show deleted provider indicators when a provider ref is missing', () => {
      const deletedProviderName = 'deleted-provider';
      const deletedProviderModel = mockExternalModel({
        name: 'deleted-provider-model',
        displayName: 'Deleted Provider Model',
        description: 'Model whose provider was deleted.',
        modelName: 'deleted-provider-model',
        providerRefs: [
          {
            providerName: deletedProviderName,
            weight: 1,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'gpt-4o',
          },
          {
            providerName: 'openai-prod',
            weight: 1,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'gpt-4o',
            provider: {
              displayName: 'OpenAI Production',
              endpointUrl: 'api.openai.com',
              authMechanism: 'apikey',
              credentialSecretRef: 'openai-api-key',
              provider: 'openai',
              phase: 'Ready',
              statusMessage: 'External provider is ready',
            },
          },
        ],
      });

      cy.interceptOdh(
        'GET /maas/api/v1/externalmodel',
        { query: { namespace: TEST_PROJECT } },
        { data: [deletedProviderModel] },
      );
      cy.interceptOdh(
        'GET /maas/api/v1/externalprovider',
        { query: { namespace: TEST_PROJECT } },
        { data: mockExternalProvidersForCreateFlow() },
      );

      externalModelsPage.visit();
      externalModelsPage.findTable().should('exist');
      externalModelsPage.findDeletedProviderRefsAlert().should('exist');

      const deletedProviderRow = externalModelsPage.getRow('Deleted Provider Model');
      deletedProviderRow.findDeletedProviderIcon().should('exist');
      deletedProviderRow
        .findProviderLabel(deletedProviderName)
        .should('contain.text', deletedProviderName);

      deletedProviderRow.findExpandButton().click();
      deletedProviderRow
        .findExpandedProviderName(deletedProviderName)
        .should('contain.text', deletedProviderName);
      deletedProviderRow
        .findExpandedProviderStatus(deletedProviderName)
        .should('contain.text', 'No provider resource');
      deletedProviderRow.findExpandedAuthMechanism(deletedProviderName).should('contain.text', '-');
      deletedProviderRow
        .findExpandedCredentialSecret(deletedProviderName)
        .should('contain.text', '-');
      deletedProviderRow.findExpandedProviderStatus('openai-prod').should('contain.text', 'Ready');

      deletedProviderRow.findEditButton().click();
      editExternalModelPage.findProviderReferencesTable().should('exist');
      editExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', deletedProviderName);
      editExternalModelPage.findProviderRefRow(0).findMissingProviderIcon().should('exist').click();
      editExternalModelPage
        .findProviderRefRow(0)
        .findMissingProviderPopover()
        .should('exist')
        .should('contain.text', 'Remove this reference because the provider has been deleted');
      editExternalModelPage.findProviderRefRow(1).findMissingProviderIcon().should('not.exist');
    });

    it('should filter external models by keyword across name, display name, and description', () => {
      externalModelsPage.findRows().should('have.length', 4);

      externalModelsPage.findFilterInput().type('gpt-4o-external');
      externalModelsPage.findRows().should('have.length', 1);
      externalModelsPage.getRow('GPT-4o External').findName().should('exist');
      externalModelsPage.findFilterResetButton().click();
      externalModelsPage.findRows().should('have.length', 4);

      externalModelsPage.findFilterInput().type('Claude A/B');
      externalModelsPage.findRows().should('have.length', 1);
      externalModelsPage.getRow('Claude A/B Split').findName().should('exist');
      externalModelsPage.findFilterResetButton().click();
      externalModelsPage.findRows().should('have.length', 4);

      externalModelsPage.findFilterInput().type('subscription and auth pairing');
      externalModelsPage.findRows().should('have.length', 1);
      externalModelsPage.getRow('Awaiting Pairing Model').findName().should('exist');
      externalModelsPage.findFilterResetButton().click();
      externalModelsPage.findRows().should('have.length', 4);
    });

    it('should link between deployments and MaaS Governance with an active model filter', () => {
      interceptMaasGovernanceData(
        mockSubscriptionFormData({ modelRefs: [], subscriptions: [], policies: [] }),
      );
      externalModelsPage.findFilterInput().type('no matching models');
      externalModelsPage.findRows().should('not.exist');
      externalModelsPage.findMaaSGovernanceLink().click();
      cy.location('pathname').should('eq', '/maas/maas-governance');
      overviewTabPage.findModelDeploymentsLink().click();
      cy.location('pathname').should('match', /^\/ai-hub\/models\/deployments\/internal(?:\/|$)/);
    });

    it('should delete an external model', () => {
      cy.interceptOdh(
        'DELETE /maas/api/v1/externalmodel/:namespace/:name',
        { path: { namespace: TEST_PROJECT, name: 'gpt-4o-external' } },
        { data: null },
      ).as('deleteExternalModel');

      externalModelsPage.getRow('GPT-4o External').findKebabAction('Delete').click();
      deleteExternalModelModal.shouldShowResourceName('GPT-4o External');
      deleteExternalModelModal.findInput().type('GPT-4o External');
      deleteExternalModelModal.findSubmitButton().should('be.enabled');

      cy.interceptOdh(
        'GET /maas/api/v1/externalmodel',
        { query: { namespace: TEST_PROJECT } },
        {
          data: mockExternalModels().filter((model) => model.name !== 'gpt-4o-external'),
        },
      ).as('listExternalModels');

      deleteExternalModelModal.findSubmitButton().click();
      cy.wait('@deleteExternalModel');
      cy.wait('@listExternalModels');
      externalModelsPage.findRows().should('have.length', 3);
      externalModelsPage.findTable().should('not.contain', 'GPT-4o External');
    });
  });

  describe('create external models', () => {
    beforeEach(() => {
      cy.interceptOdh(
        'GET /maas/api/v1/externalmodel',
        { query: { namespace: TEST_PROJECT } },
        { data: [] },
      );
      cy.interceptOdh(
        'GET /maas/api/v1/externalprovider',
        { query: { namespace: TEST_PROJECT } },
        { data: mockExternalProvidersForCreateFlow() },
      );
    });

    it('should navigate to the create page from the external models list', () => {
      externalModelsPage.visit();
      externalModelsPage.findAddExternalModelButton().click();

      createExternalModelPage.findTitle().should('contain.text', 'Add external model');
      createExternalModelPage.findProjectInput().should('have.value', TEST_PROJECT);
      createExternalModelPage.findAdditionalConfigurationRequiredAlert().should('exist');
      createExternalModelPage.findCreateButton().should('be.disabled');
    });

    it('should disable select existing provider when no providers exist', () => {
      cy.interceptOdh(
        'GET /maas/api/v1/externalprovider',
        { query: { namespace: TEST_PROJECT } },
        { data: [] },
      );

      createExternalModelPage.visit();
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.shouldBeOpen();

      addProviderReferenceWizard.findSelectExistingProviderRadio().should('be.disabled');
      addProviderReferenceWizard.findCreateNewProviderRadio().should('be.checked');
      addProviderReferenceWizard.findNoExternalProvidersHelper().should('be.visible');
      addProviderReferenceWizard.findProviderSelect().should('not.exist');
    });

    it('should add a provider reference through the wizard', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.shouldBeOpen();
      addProviderReferenceWizard.findNextButton().should('be.disabled');

      addProviderReferenceWizard.selectProvider('Anthropic Provider');
      addProviderReferenceWizard.findNextButton().should('not.be.disabled').click();

      addProviderReferenceWizard.fillTargetModel('claude-sonnet-4-5-20241022');
      addProviderReferenceWizard.selectApiFormat('openai-chat');
      addProviderReferenceWizard.expandAdvancedSettings();
      addProviderReferenceWizard.findInheritedProviderConfig().should('be.visible');
      addProviderReferenceWizard.findInheritedConfigKey('project').should('have.value', 'project');
      addProviderReferenceWizard
        .findInheritedConfigValue('project')
        .should('have.value', 'my-project');

      addProviderReferenceWizard.findAddButton().click();
      addProviderReferenceWizard.shouldBeOpen(false);

      createExternalModelPage.findProviderReferencesTable().should('exist');
      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', 'Anthropic Provider');
      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', 'claude-sonnet-4-5-20241022');
      createExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'OpenAI Chat');
      createExternalModelPage
        .findProviderRefRow(0)
        .findWeightPercent()
        .should('contain.text', '100%');
    });

    it('should create a new provider with a new secret when completing wizard step 2', () => {
      const createdProvider = mockExternalProvider({
        name: 'openai-production',
        displayName: 'OpenAI Production',
        endpointUrl: 'api.openai.com',
        provider: 'openai',
        credentialSecretRef: 'openai-prod-key',
      });

      cy.interceptOdh(
        'GET /maas/api/v1/secrets',
        { query: { namespace: TEST_PROJECT } },
        { data: mockMaasSecrets() },
      );
      cy.interceptOdh('POST /maas/api/v1/secrets', {
        data: { name: 'openai-prod-key' },
      }).as('createSecret');
      cy.interceptOdh('POST /maas/api/v1/externalprovider', { data: createdProvider }).as(
        'createExternalProvider',
      );
      cy.interceptOdh(
        'GET /maas/api/v1/secrets',
        { query: { namespace: TEST_PROJECT } },
        { data: [...mockMaasSecrets(), { name: 'openai-prod-key' }] },
      );
      cy.interceptOdh(
        'GET /maas/api/v1/externalprovider',
        { query: { namespace: TEST_PROJECT } },
        { data: [...mockExternalProvidersForCreateFlow(), createdProvider] },
      );

      createExternalModelPage.visit();
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.shouldBeOpen();
      addProviderReferenceWizard.findNextButton().should('be.disabled');

      addProviderReferenceWizard.fillNewProviderFields({
        displayName: 'OpenAI Production',
        providerType: 'openai',
        endpoint: 'api.openai.com',
        newSecret: { name: 'openai-prod-key', apiKey: 'sk-test-key' },
      });
      addProviderReferenceWizard.findNextButton().should('not.be.disabled').click();

      addProviderReferenceWizard.selectApiFormat('openai-chat');
      addProviderReferenceWizard.fillTargetModel('gpt-4o');
      addProviderReferenceWizard.findAddButton().click();

      cy.wait('@createSecret').then((interception) => {
        expect(interception.request.body?.data).to.deep.equal({
          namespace: TEST_PROJECT,
          name: 'openai-prod-key',
          value: 'sk-test-key',
        });
      });
      cy.wait('@createExternalProvider').then((interception) => {
        expect(interception.request.body?.data).to.include({
          name: 'openai-production',
          namespace: TEST_PROJECT,
          displayName: 'OpenAI Production',
          endpointUrl: 'api.openai.com',
          provider: 'openai',
          authMechanism: 'apikey',
          credentialSecretRef: 'openai-prod-key',
        });
      });
      addProviderReferenceWizard.shouldBeOpen(false);

      createExternalModelPage.findProviderReferencesTable().should('exist');
      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', 'OpenAI Production');
      createExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'gpt-4o');
    });

    it('should show a field error for an invalid provider reference path', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.shouldBeOpen();
      addProviderReferenceWizard.selectProvider('Anthropic Provider');
      addProviderReferenceWizard.findNextButton().click();

      addProviderReferenceWizard.fillTargetModel('claude-sonnet-4');
      addProviderReferenceWizard.fillPath('v1/chat/completions');

      addProviderReferenceWizard.findAddButton().should('be.disabled');
      addProviderReferenceWizard.findPathError().should('contain.text', 'Path must start with /');
      createExternalModelPage.findProviderReferencesTable().should('not.exist');
    });

    it('should show a field error for unresolved path placeholders and clear it after adding config', () => {
      const missingPlaceholderError =
        'Missing values for: {key}. Set them in Advanced settings under Model configuration, or on the provider.';

      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.shouldBeOpen();
      addProviderReferenceWizard.selectProvider('Anthropic Provider');
      addProviderReferenceWizard.findNextButton().click();

      addProviderReferenceWizard.selectApiFormat('openai-chat');

      addProviderReferenceWizard.fillTargetModel('claude-sonnet-4');
      addProviderReferenceWizard.fillPath('/{key}/v1/chat/completions');

      addProviderReferenceWizard.findAddButton().should('be.disabled');
      addProviderReferenceWizard.findPathError().should('contain.text', missingPlaceholderError);
      createExternalModelPage.findProviderReferencesTable().should('not.exist');

      addProviderReferenceWizard.expandAdvancedSettings();
      addProviderReferenceWizard.addModelConfigPair(0, 'key', 'my-key');
      addProviderReferenceWizard.findPathError().should('not.exist');

      addProviderReferenceWizard.findAddButton().click();
      addProviderReferenceWizard.shouldBeOpen(false);

      createExternalModelPage.findProviderReferencesTable().should('exist');
      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', 'claude-sonnet-4');

      createExternalModelPage.findProviderRefRow(0).findEditButton().click();
      editProviderReferenceModal.shouldBeOpen();
      editProviderReferenceModal.findPathInput().should('have.value', '/{key}/v1/chat/completions');
      editProviderReferenceModal.findCancelButton().click();
      editProviderReferenceModal.shouldBeOpen(false);
    });

    it('should edit a provider reference', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );

      createExternalModelPage.findProviderRefRow(0).findEditButton().click();
      editProviderReferenceModal.findExternalProviderSection().should('exist');
      editProviderReferenceModal
        .findExternalProviderInput()
        .should('have.value', 'Anthropic Provider');
      editProviderReferenceModal.findConfigurationSection().should('exist');
      editProviderReferenceModal.findApiFormatSelect().should('contain.text', 'OpenAI Chat');
      editProviderReferenceModal.findTargetModelInput().should('have.value', 'claude-sonnet-4');
      editProviderReferenceModal.findPathInput().should('have.value', '/v1/chat/completions');
      editProviderReferenceModal.shouldBeOpen();
      editProviderReferenceModal.expandAdvancedSettings();
      editProviderReferenceModal
        .findInheritedConfigValue('project')
        .should('be.visible')
        .should('have.value', 'my-project');

      editProviderReferenceModal.selectApiFormat('openai-chat');
      editProviderReferenceModal.findTargetModelInput().clear();
      editProviderReferenceModal.findTargetModelInput().type('claude-opus-4-20250514');
      editProviderReferenceModal.findSaveButton().click();
      editProviderReferenceModal.shouldBeOpen(false);

      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('contain.text', 'claude-opus-4-20250514');
      createExternalModelPage
        .findProviderRefRow(0)
        .find()
        .should('not.contain.text', 'claude-sonnet-4');
    });

    it('should show zero total weight warning when all weights are 0 but still allow submit', () => {
      const createdModel = mockExternalModel({
        name: 'disabled-provider-model',
        displayName: 'Disabled Provider Model',
        modelName: 'disabled-provider-model',
        providerRefs: [
          {
            providerName: 'anthropic-dev',
            weight: 0,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'claude-sonnet-4',
          },
        ],
      });

      cy.interceptOdh('POST /maas/api/v1/externalmodel', { data: createdModel }).as(
        'createExternalModel',
      );

      createExternalModelPage.visit();
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );

      createExternalModelPage.findProviderRefRow(0).setWeight(0);
      createExternalModelPage
        .findProviderRefRow(0)
        .findWeightPercent()
        .should('contain.text', 'Excluded from routing');
      createExternalModelPage
        .findZeroTotalWeightWarning()
        .should(
          'contain.text',
          'Total weight is 0. At least one provider reference must have a weight greater than 0.',
        );

      createExternalModelPage.findDisplayNameInput().type('Disabled Provider Model');
      createExternalModelPage.findCreateButton().should('not.be.disabled').click();

      cy.wait('@createExternalModel').then((interception) => {
        expect(interception.request.body.data.providerRefs[0].weight).to.equal(0);
      });
    });

    it('should show distribute equally only for multiple provider references', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findDistributeEquallyButton().should('not.exist');

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findDistributeEquallyButton().should('not.exist');

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference('OpenAI Production', 'gpt-4o', 'openai-chat');
      createExternalModelPage.findDistributeEquallyButton().should('be.visible');
      createExternalModelPage.findDistributeEquallyHelp().should('exist');
    });

    it('should reset all provider reference weights to 1 when distribute equally is clicked', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference('OpenAI Production', 'gpt-4o', 'openai-chat');

      createExternalModelPage.findProviderRefRow(0).setWeight(2);
      createExternalModelPage.findProviderRefRow(1).setWeight(4);
      createExternalModelPage.findProviderRefRow(0).find().should('contain.text', '33%');
      createExternalModelPage.findProviderRefRow(1).find().should('contain.text', '67%');

      createExternalModelPage.findDistributeEquallyButton().click();

      createExternalModelPage.findProviderRefRow(0).findWeightInput().should('have.value', '1');
      createExternalModelPage.findProviderRefRow(1).findWeightInput().should('have.value', '1');
      createExternalModelPage.findProviderRefRow(0).find().should('contain.text', '50%');
      createExternalModelPage.findProviderRefRow(1).find().should('contain.text', '50%');
      createExternalModelPage.findZeroTotalWeightWarning().should('not.exist');
    });

    it('should keep the provider refs required info visible when all refs are removed', () => {
      createExternalModelPage.visit();

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findProviderRefsRequiredInfo().should('not.exist');

      createExternalModelPage.findProviderRefRow(0).findRemoveButton().click();
      createExternalModelPage.findProviderRefsRequiredInfo().should('exist');
      createExternalModelPage.findCreateButton().should('be.disabled');
    });

    it('should create an external model with a provider reference', () => {
      const createdModel = mockExternalModel({
        name: 'gpt-4-turbo',
        displayName: 'GPT-4 Turbo',
        modelName: 'gpt-4-turbo',
        description: 'External GPT-4 Turbo model',
        providerRefs: [
          {
            providerName: 'anthropic-dev',
            weight: 1,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'claude-sonnet-4',
          },
        ],
      });

      cy.interceptOdh('POST /maas/api/v1/externalmodel', { data: createdModel }).as(
        'createExternalModel',
      );

      createExternalModelPage.visit();
      createExternalModelPage.findDisplayNameInput().type('GPT-4 Turbo');
      createExternalModelPage.findDescriptionInput().type('External GPT-4 Turbo model');

      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );

      createExternalModelPage.findCreateButton().should('not.be.disabled').click();

      cy.wait('@createExternalModel').then((interception) => {
        expect(interception.request.body.data).to.deep.include({
          name: 'gpt-4-turbo',
          namespace: TEST_PROJECT,
          displayName: 'GPT-4 Turbo',
          modelName: 'gpt-4-turbo',
          description: 'External GPT-4 Turbo model',
        });
        expect(interception.request.body.data.providerRefs).to.have.length(1);
        expect(interception.request.body.data.providerRefs[0]).to.deep.include({
          providerName: 'anthropic-dev',
          targetModel: 'claude-sonnet-4',
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          weight: 1,
        });
      });

      cy.url().should('include', `/ai-hub/models/deployments/external/${TEST_PROJECT}`);
      cy.url().should('not.include', '/register');
    });

    it('should show an alert after creating an external model, link to the MaaS Governance page, and clear the alert after navigating to another page', () => {
      const createdModel = mockExternalModel({
        name: 'gpt-4-turbo',
        displayName: 'GPT-4 Turbo',
        modelName: 'gpt-4-turbo',
        description: 'External GPT-4 Turbo model',
        providerRefs: [
          {
            providerName: 'anthropic-dev',
            weight: 1,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'claude-sonnet-4',
          },
        ],
      });
      cy.interceptOdh('GET /maas/api/v1/whoami', { data: { sub: 'test-user', isAdmin: true } });
      cy.interceptOdh('GET /maas/api/v1/is-maas-admin', { data: { allowed: true } });
      cy.interceptOdh('POST /maas/api/v1/externalmodel', { data: createdModel }).as(
        'createExternalModel',
      );
      createExternalModelPage.visit();
      createExternalModelPage.findDisplayNameInput().type('GPT-4 Turbo');
      createExternalModelPage.findDescriptionInput().type('External GPT-4 Turbo model');
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findCreateButton().click();

      cy.wait('@createExternalModel').then((interception) => {
        expect(interception.request.body.data).to.deep.include({
          name: 'gpt-4-turbo',
          namespace: TEST_PROJECT,
          displayName: 'GPT-4 Turbo',
          modelName: 'gpt-4-turbo',
          description: 'External GPT-4 Turbo model',
        });
        expect(interception.request.body.data.providerRefs).to.have.length(1);
        expect(interception.request.body.data.providerRefs[0]).to.deep.include({
          providerName: 'anthropic-dev',
          targetModel: 'claude-sonnet-4',
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          weight: 1,
        });
      });
      externalModelsPage.findMaaSPublishedPostDeployAlert().should('be.visible');
      externalModelsPage.findMaaSPublishedPostDeployAlert().should('contain.text', 'GPT-4 Turbo');

      interceptMaasGovernanceData(
        mockSubscriptionFormData({
          modelRefs: [
            {
              name: 'gpt-4-turbo',
              namespace: TEST_PROJECT,
              displayName: 'GPT-4 Turbo',
              description: 'External GPT-4 Turbo model',
              modelRef: { kind: 'ExternalModel', name: 'gpt-4-turbo' },
              phase: 'Ready',
            },
          ],
          // optional: empty subs/policies so filtered length stays 1
          subscriptions: [],
          policies: [],
        }),
      );
      externalModelsPage.findMaaSPublishedPostDeployAlertLink().click();
      cy.url().should('include', '/maas/maas-governance/overview');
      overviewTabPage.findModelRows().should('have.length', 1);
      const modelRow = overviewTabPage.getRow('gpt-4-turbo', TEST_PROJECT);
      modelRow.findModelName().should('contain.text', 'GPT-4 Turbo');

      cy.interceptOdh(
        'GET /maas/api/v1/externalmodel',
        { query: { namespace: TEST_PROJECT } },
        { data: [createdModel] },
      );
      externalModelsPage.visit();
      externalModelsPage.findMaaSPublishedPostDeployAlert().should('not.exist');
    });

    it('should not include the alert link for non-admins', () => {
      cy.interceptOdh('GET /maas/api/v1/whoami', { data: { sub: 'test-user', isAdmin: false } });
      cy.interceptOdh('GET /maas/api/v1/is-maas-admin', { data: { allowed: false } });
      const createdModel = mockExternalModel({
        name: 'gpt-4-turbo',
        displayName: 'GPT-4 Turbo',
        modelName: 'gpt-4-turbo',
        description: 'External GPT-4 Turbo model',
        providerRefs: [
          {
            providerName: 'anthropic-dev',
            weight: 1,
            apiFormat: 'openai-chat',
            path: '/v1/chat/completions',
            targetModel: 'claude-sonnet-4',
          },
        ],
      });
      cy.interceptOdh('POST /maas/api/v1/externalmodel', { data: createdModel }).as(
        'createExternalModel',
      );
      createExternalModelPage.visit();
      createExternalModelPage.findDisplayNameInput().type('GPT-4 Turbo');
      createExternalModelPage.findDescriptionInput().type('External GPT-4 Turbo model');
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findCreateButton().click();

      cy.wait('@createExternalModel').then((interception) => {
        expect(interception.request.body.data).to.deep.include({
          name: 'gpt-4-turbo',
          namespace: TEST_PROJECT,
          displayName: 'GPT-4 Turbo',
          modelName: 'gpt-4-turbo',
          description: 'External GPT-4 Turbo model',
        });
        expect(interception.request.body.data.providerRefs).to.have.length(1);
        expect(interception.request.body.data.providerRefs[0]).to.deep.include({
          providerName: 'anthropic-dev',
          targetModel: 'claude-sonnet-4',
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          weight: 1,
        });
      });
      externalModelsPage.findMaaSPublishedPostDeployAlert().should('be.visible');
      externalModelsPage.findMaaSPublishedPostDeployAlert().should('contain.text', 'GPT-4 Turbo');
      externalModelsPage.findMaaSPublishedPostDeployAlertLink().should('not.exist');
    });
    it('should disable the create button if the resource name is invalid', () => {
      createExternalModelPage.visit();
      createExternalModelPage.findDisplayNameInput().type('GPT-4 Turbo');
      createExternalModelPage.findDescriptionInput().type('External GPT-4 Turbo model');
      createExternalModelPage.findAddProviderReferenceButton().click();
      addProviderReferenceWizard.addProviderReference(
        'Anthropic Provider',
        'claude-sonnet-4',
        'openai-chat',
      );
      createExternalModelPage.findCreateButton().should('be.enabled');
      createExternalModelPage.findEditResourceNameButton().click();
      createExternalModelPage.findResourceNameInput().should('exist');
      createExternalModelPage.findResourceNameInput().should('have.value', 'gpt-4-turbo');
      createExternalModelPage.findResourceNameInput().type('gpt-4-turbo-invalid-');
      createExternalModelPage.findCreateButton().should('be.disabled');
    });
  });
});

describe('Edit External Model Page', () => {
  const modelName = 'gpt-4o-external';

  beforeEach(() => {
    setupCommonIntercepts();
    cy.interceptOdh(
      'GET /maas/api/v1/externalmodel',
      { query: { namespace: TEST_PROJECT } },
      { data: mockExternalModels() },
    );
    cy.interceptOdh(
      'GET /maas/api/v1/externalprovider',
      { query: { namespace: TEST_PROJECT } },
      { data: mockExternalProvidersForCreateFlow() },
    );
  });

  it('should prefill the form with existing external model data', () => {
    editExternalModelPage.visit(modelName);
    editExternalModelPage.findTitle().should('contain.text', 'Edit external model');
    editExternalModelPage.findDisplayNameInput().should('have.value', 'GPT-4o External');
    editExternalModelPage
      .findDescriptionInput()
      .should('have.value', 'External GPT-4o model routed through OpenAI provider.');
    editExternalModelPage.findProjectInput().should('have.value', TEST_PROJECT);
    editExternalModelPage.findProviderReferencesTable().should('exist');
    editExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'gpt-4o');
    editExternalModelPage.findUpdateButton().should('not.be.disabled');
  });

  it('should navigate to the edit page from the external models list', () => {
    externalModelsPage.visit();
    externalModelsPage.getRow('GPT-4o External').findEditButton().click();

    editExternalModelPage.findTitle().should('contain.text', 'Edit external model');
    editExternalModelPage.findBreadcrumbExternalModelsLink().should('exist');
    editExternalModelPage.findDisplayNameInput().should('have.value', 'GPT-4o External');
  });

  it('should add a provider reference through the wizard on the edit page', () => {
    const updatedModel = mockExternalModel({
      providerRefs: [
        {
          providerName: 'openai-prod',
          weight: 100,
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          targetModel: 'gpt-4o',
        },
        {
          providerName: 'anthropic-dev',
          weight: 1,
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          targetModel: 'claude-sonnet-4-5-20241022',
        },
      ],
    });

    cy.interceptOdh(
      'PUT /maas/api/v1/externalmodel/:namespace/:name',
      { path: { namespace: TEST_PROJECT, name: modelName } },
      { data: updatedModel },
    ).as('updateExternalModel');

    editExternalModelPage.visit(modelName);

    editExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'gpt-4o');
    editExternalModelPage.findAddProviderReferenceButton().click();
    addProviderReferenceWizard.shouldBeOpen();
    addProviderReferenceWizard.addProviderReference(
      'Anthropic Provider',
      'claude-sonnet-4-5-20241022',
      'openai-chat',
    );
    addProviderReferenceWizard.shouldBeOpen(false);

    editExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'gpt-4o');
    editExternalModelPage
      .findProviderRefRow(1)
      .find()
      .should('contain.text', 'Anthropic Provider')
      .and('contain.text', 'claude-sonnet-4-5-20241022');
    editExternalModelPage.findDistributeEquallyButton().should('be.visible');

    editExternalModelPage.findUpdateButton().click();

    cy.wait('@updateExternalModel').then((interception) => {
      expect(interception.request.body.data.providerRefs).to.have.length(2);
      expect(interception.request.body.data.providerRefs[1]).to.deep.include({
        providerName: 'anthropic-dev',
        targetModel: 'claude-sonnet-4-5-20241022',
        apiFormat: 'openai-chat',
        path: '/v1/chat/completions',
      });
    });
  });

  it('should edit a provider reference through the edit modal', () => {
    editExternalModelPage.visit(modelName);

    editExternalModelPage.findProviderRefRow(0).findEditButton().click();
    editProviderReferenceModal.shouldBeOpen();
    editProviderReferenceModal.findExternalProviderSection().should('exist');
    editProviderReferenceModal
      .findExternalProviderInput()
      .should('have.value', 'OpenAI Production');
    editProviderReferenceModal.findConfigurationSection().should('exist');
    editProviderReferenceModal.findApiFormatSelect().should('contain.text', 'OpenAI Chat');
    editProviderReferenceModal.findTargetModelInput().should('have.value', 'gpt-4o');
    editProviderReferenceModal.findPathInput().should('have.value', '/v1/chat/completions');

    editProviderReferenceModal.expandAdvancedSettings();
    editProviderReferenceModal
      .findInheritedConfigValue('project')
      .should('be.visible')
      .should('have.value', 'my-project');

    editProviderReferenceModal.findTargetModelInput().clear();
    editProviderReferenceModal.findTargetModelInput().type('gpt-4o-mini');
    editProviderReferenceModal.findSaveButton().click();
    editProviderReferenceModal.shouldBeOpen(false);

    editExternalModelPage.findProviderRefRow(0).find().should('contain.text', 'gpt-4o-mini');
  });

  it('should save an updated external model', () => {
    const updatedModel = mockExternalModel({
      displayName: 'GPT-4o Updated',
      description: 'Updated external model description',
      providerRefs: [
        {
          providerName: 'openai-prod',
          weight: 100,
          apiFormat: 'openai-chat',
          path: '/v1/chat/completions',
          targetModel: 'gpt-4o-mini',
        },
      ],
    });

    cy.interceptOdh(
      'PUT /maas/api/v1/externalmodel/:namespace/:name',
      { path: { namespace: TEST_PROJECT, name: modelName } },
      { data: updatedModel },
    ).as('updateExternalModel');

    editExternalModelPage.visit(modelName);
    editExternalModelPage.findDisplayNameInput().clear().type('GPT-4o Updated');
    editExternalModelPage.findDescriptionInput().clear().type('Updated external model description');

    editExternalModelPage.findProviderRefRow(0).findEditButton().click();
    editProviderReferenceModal.findTargetModelInput().clear().type('gpt-4o-mini');
    editProviderReferenceModal.findSaveButton().click();

    editExternalModelPage.findUpdateButton().click();

    cy.wait('@updateExternalModel').then((interception) => {
      expect(interception.request.body.data).to.deep.include({
        displayName: 'GPT-4o Updated',
        description: 'Updated external model description',
      });
      expect(interception.request.body.data).to.not.have.property('modelName');
      expect(interception.request.body.data.providerRefs[0].targetModel).to.equal('gpt-4o-mini');
    });

    cy.url().should('include', `/ai-hub/models/deployments/external/${TEST_PROJECT}`);
    cy.url().should('not.include', '/edit');

    // don't show the alert again on edit since external models are always MaaS
    externalModelsPage.findMaaSPublishedPostDeployAlert().should('not.exist');
  });
});
