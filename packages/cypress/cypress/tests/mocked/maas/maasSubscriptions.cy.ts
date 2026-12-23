import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  createSubscriptionPage,
  addModelsToSubscriptionModal,
  deleteSubscriptionModal,
  editRateLimitsModal,
  editSubscriptionPage,
  subscriptionsPage,
  viewSubscriptionPage,
  authPoliciesPage,
  policyPage,
  viewAuthPolicyPage,
  maasGovernancePage,
  phaseModal,
  inferencePriorityStatusModal,
} from '../../../pages/modelsAsAService';
import {
  mockSubscriptions,
  mockSubscriptionInfo,
  mockSubscriptionInfoMissingModelSummaries,
  interceptMaasGovernanceData,
  mockCreateSubscriptionResponse,
  mockModelRefSummaries,
  mockSubscriptionFormData,
  mockAuthPolicies,
  mockPolicyInfo,
  recordMaasRequests,
} from '../../../utils/maasUtils';
import type { CapturedDownload } from '../../../utils/downloadUtils';
import { getDownloadedContent, stubDownload } from '../../../utils/downloadUtils';
import { getClipboardContent, stubClipboard } from '../../../utils/clipboardUtils';
import { shouldUseBundledMonaco } from '../../../utils/monacoUtils';
import { ProjectModel } from '../../../utils/models';
import { projectListPage } from '../../../pages/projects';

const setupCommonIntercepts = () => {
  asProductAdminUser();
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({ modelAsService: true, inferencePriorityField: true }),
  );
  cy.interceptOdh('GET /maas/api/v1/whoami', { data: { sub: 'test-user', isAdmin: false } });
  cy.interceptOdh('GET /maas/api/v1/user', {
    data: { userId: 'test-user', clusterAdmin: false },
  });
  cy.interceptOdh('GET /maas/api/v1/namespaces', { data: [] });
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
      },
      conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
    }),
  );
  interceptMaasGovernanceData();
};

describe('Subscriptions Page', () => {
  beforeEach(() => {
    setupCommonIntercepts();
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    subscriptionsPage.visit();
  });

  it('should show the empty state when there are no subscriptions', () => {
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: [],
    });
    subscriptionsPage.visit();
    subscriptionsPage.findEmptyState().should('exist');
    subscriptionsPage.findCreateSubscriptionButton().should('exist');
  });

  it('should display a useful error state when the subscriptions search fails', () => {
    cy.intercept('GET', '/maas/api/v1/all-subscriptions', {
      statusCode: 500,
      body: {
        error: {
          code: '500',
          message:
            'Internal Server Error - here is a bunch of info to help you debug it: /maas/api/v1/all-subscriptions',
        },
      },
    }).as('searchError');
    subscriptionsPage.visit();
    cy.wait('@searchError');
    subscriptionsPage.findErrorState().should('exist');
    subscriptionsPage
      .findErrorState()
      .should(
        'contain.text',
        'Internal Server Error - here is a bunch of info to help you debug it: /maas/api/v1/all-subscriptions',
      );
  });

  it('should display the subscriptions table with correct page content', () => {
    subscriptionsPage.findTitle().should('contain.text', 'MaaS governance');
    subscriptionsPage
      .findDescription()
      .should(
        'contain.text',
        'Manage subscriptions and authorization policies that control access to models through the Models-as-a-Service (MaaS) gateway.',
      );

    subscriptionsPage.findTable().should('exist');
    subscriptionsPage.findRows().should('have.length', 8);
    subscriptionsPage.findCreateSubscriptionButton().should('exist');

    const premiumRow = subscriptionsPage.getRow('Premium Team Subscription');
    premiumRow.findPhase().should('contain.text', 'Ready');
    premiumRow.findName().should('contain.text', 'Premium Team Subscription');
    premiumRow.findGroups().should('contain.text', '1');
    premiumRow.findModels().should('contain.text', '2');

    const basicRow = subscriptionsPage.getRow('Basic Team Subscription');
    basicRow.findName().should('contain.text', 'Basic Team Subscription');
    basicRow.findPhase().should('contain.text', 'Ready');
    basicRow.findGroups().should('contain.text', '1');
    basicRow.findModels().should('contain.text', '1');

    const negativePriorityRow = subscriptionsPage.getRow('negative-priority-sub');
    negativePriorityRow.findName().should('contain.text', 'negative-priority-sub');
    negativePriorityRow.findPhase().should('contain.text', 'Ready');
    negativePriorityRow.findGroups().should('contain.text', '1');
    negativePriorityRow.findModels().should('contain.text', '1');

    const failedRow = subscriptionsPage.getRow('failed-sub');
    failedRow.findPhase().should('contain.text', 'Failed');
    failedRow.findPhaseLabelSubtext().should('exist');
    failedRow.findPhaseLabel().click();
    phaseModal.find().should('exist');
    phaseModal.findAlert().should('exist');
    phaseModal.findAlertBody().should('exist');
    phaseModal.findApiDetailsButton().should('exist').click();
    phaseModal.findAlertDetailsCodeBlock().should('exist');
    phaseModal.findViewDetailsLink().should('exist');
    phaseModal.findCloseButton().click();
    phaseModal.shouldBeOpen(false);

    const degradedRow = subscriptionsPage.getRow('degraded-sub');
    degradedRow.findPhase().should('contain.text', 'Degraded');
    degradedRow.findPhaseLabel().click();
    phaseModal.find().should('exist');
    phaseModal.findAlert().should('exist');
    phaseModal.findAlertBody().should('exist');
    phaseModal.findApiDetailsButton().should('exist').click();
    phaseModal.findAlertDetailsCodeBlock().should('exist');
    phaseModal.findViewDetailsLink().should('exist');
    phaseModal.findAffectedModelsTable().should('exist');
    phaseModal.findAffectedModelName('granite-3-8b-instruct').should('exist');
    phaseModal.findAffectedModelNamespace('granite-3-8b-instruct').should('exist');
    phaseModal.findAffectedModelStatus('granite-3-8b-instruct').should('exist');
    phaseModal.findAffectedModelStatusMessage('granite-3-8b-instruct').should('exist');
    phaseModal.findCloseButton().click();
    phaseModal.shouldBeOpen(false);

    const pendingRow = subscriptionsPage.getRow('pending-sub');
    pendingRow.findPhase().should('contain.text', 'Pending');

    // A subscription fragment matches only subscription fields; both the
    // Premium subscription's display name and description contain "premium"
    subscriptionsPage.filterByTypeahead('subscription', 'premium');
    subscriptionsPage.findRows().should('have.length', 1);
    subscriptionsPage.getRow('Premium Team Subscription').findName().should('exist');
    subscriptionsPage.findFilterResetButton().should('exist').click();
    subscriptionsPage.findRows().should('have.length', 8);

    // The premium-users group matches through the separate group category
    subscriptionsPage.filterByTypeahead('group', 'premium-users', 'premium-users');
    subscriptionsPage.findRows().should('have.length', 2);
    subscriptionsPage.findFilterResetButton().should('exist').click();
    subscriptionsPage.findRows().should('have.length', 8);

    premiumRow.findKebabAction('View details').should('exist');
    premiumRow.findKebabAction('Edit').should('exist');
    premiumRow.findKebabAction('Delete').should('exist');
  });

  it('should expand and collapse inline rows in the subscriptions tab', () => {
    const subscriptions = mockSubscriptions().map((subscription) => {
      if (subscription.name !== 'premium-team-sub') {
        return subscription;
      }

      return {
        ...subscription,
        modelRefs: subscription.modelRefs.map((model) => {
          if (model.name !== 'flan-t5-small') {
            return model;
          }

          const { name, namespace, displayName, description } = model;
          return { name, namespace, displayName, description, unlimited: true };
        }),
      };
    });
    cy.intercept('GET', '/maas/api/v1/all-subscriptions', {
      body: { data: subscriptions },
    });
    maasGovernancePage.visit('subscriptions');

    const premiumRow = subscriptionsPage.getRow('Premium Team Subscription');

    // Expand the groups panel
    premiumRow.findExpandGroupButton().click();
    premiumRow.findExpandedGroupName().should('exist');
    premiumRow.findExpandedGroupName().should('have.length', 1);
    premiumRow.findExpandedGroupName().eq(0).should('contain.text', 'premium-users');
    premiumRow.findExpandedModelName().should('not.be.visible');

    // Clicking models while groups is open replaces the panel
    premiumRow.findExpandModelButton().click();
    premiumRow.findExpandedModelName().should('exist');
    premiumRow.findExpandedModelName().should('have.length', 2);
    premiumRow.findExpandedModelName().eq(0).should('contain.text', 'Granite 3 8B Instruct');
    // The panel keeps the seeded model names but not their descriptions.
    premiumRow
      .findModelsExpandedPanel()
      .should(
        'not.contain.text',
        'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
      )
      .and(
        'not.contain.text',
        'Flan T5 Small is a small language model that is used for basic tasks.',
      );
    premiumRow.findExpandedModelResourceName().should('have.length', 2);
    premiumRow
      .findExpandedModelResourceName()
      .eq(0)
      .should('contain.text', 'granite-3-8b-instruct');
    premiumRow.findExpandedModelTokenLimits().should('have.length', 2);
    premiumRow
      .findModelsExpandedPanel()
      .findByRole('columnheader', { name: 'Token rate limit' })
      .should('be.visible');
    premiumRow
      .findModelsExpandedPanel()
      .findByRole('row', { name: /Granite 3 8B Instruct/ })
      .findByRole('cell', { name: '100,000 / 24 hours' })
      .should('be.visible');
    premiumRow
      .findModelsExpandedPanel()
      .findByRole('row', { name: /Flan T5 Small/ })
      .findByRole('cell', { name: 'Unlimited' })
      .should('be.visible');
    premiumRow.findExpandedGroupName().should('not.be.visible');

    // Clicking models again collapses it
    premiumRow.findExpandModelButton().click();
    premiumRow.findExpandedModelName().should('not.be.visible');
    premiumRow.findExpandedGroupName().should('not.be.visible');
  });

  it('should filter subscriptions by typeahead selections and partial text fragments', () => {
    subscriptionsPage.filterByTypeahead('subscription', 'Team Subscription');
    subscriptionsPage.findRows().should('have.length', 2);
    subscriptionsPage.findFilterResetButton().click();
    subscriptionsPage.findRows().should('have.length', 8);

    subscriptionsPage.filterByTypeahead('subscription', 'enterprise');
    // The fragment matches the Enterprise subscription's display name and the
    // Premium subscription's description
    subscriptionsPage.findRows().should('have.length', 2);
    subscriptionsPage.getRow('Premium Team Subscription').findName().should('exist');
    subscriptionsPage.getRow('Enterprise Multi-Group Llama Access').findName().should('exist');
    subscriptionsPage.findFilterResetButton().click();
    subscriptionsPage.findRows().should('have.length', 8);

    subscriptionsPage.filterByTypeahead('model', 'Flan');
    subscriptionsPage.findRows().should('have.length', 4);
    subscriptionsPage.findFilterResetButton().click();
    subscriptionsPage.findRows().should('have.length', 8);

    subscriptionsPage.filterByTypeahead('group', 'interns', 'interns');
    subscriptionsPage.findRows().should('have.length', 1);
    subscriptionsPage.findFilterResetButton().click();
    subscriptionsPage.findRows().should('have.length', 8);
  });

  it('should disable the action buttons for a deleting subscription in the table and view page', () => {
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: mockSubscriptions(),
    });
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: 'deleting-sub' } },
      { data: mockSubscriptionInfo('deleting-sub') },
    );
    subscriptionsPage.visit();
    subscriptionsPage.getRow('deleting-sub').findActionsToggle().should('be.disabled');
    cy.visit(`/maas/maas-governance/subscriptions/view/deleting-sub`);
    viewSubscriptionPage.findActionsToggle().click();
    viewSubscriptionPage.findDeleteActionButton().should('be.disabled');
    viewSubscriptionPage.findEditActionButton().should('be.disabled');
  });

  it('should delete a subscription', () => {
    cy.interceptOdh(
      'DELETE /maas/api/v1/subscription/:name',
      { path: { name: 'premium-team-sub' } },
      { data: { message: "MaaSSubscription 'premium-team-sub' deleted successfully" } },
    ).as('deleteSubscription');

    subscriptionsPage.getRow('Premium Team Subscription').findKebabAction('Delete').click();
    deleteSubscriptionModal.shouldShowResourceName('Premium Team Subscription');
    deleteSubscriptionModal.findInput().type('Premium Team Subscription');
    deleteSubscriptionModal.findSubmitButton().should('be.enabled');
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: mockSubscriptions().filter((subscription) => subscription.name !== 'premium-team-sub'),
    }).as('getSubscriptions');

    deleteSubscriptionModal.findSubmitButton().click();
    cy.wait('@deleteSubscription').then((response) => {
      expect(response.response?.body).to.deep.equal({
        data: { message: "MaaSSubscription 'premium-team-sub' deleted successfully" },
      });
    });
    subscriptionsPage.findRows().should('have.length', 7);
    subscriptionsPage.findTable().should('not.contain', 'premium-team-sub');
  });
});

describe('View Subscription Page', () => {
  const subscriptionName = 'premium-team-sub';

  beforeEach(() => {
    setupCommonIntercepts();
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      { data: mockSubscriptionInfo(subscriptionName) },
    );
  });

  it('should display the page content with title, breadcrumb, details, groups, and models', () => {
    const info = mockSubscriptionInfo(subscriptionName);
    cy.intercept('GET', `/maas/api/v1/subscription-info/${subscriptionName}`, {
      body: {
        data: {
          ...info,
          subscription: {
            ...info.subscription,
            modelRefs: info.subscription.modelRefs.map((ref) =>
              ref.name === 'flan-t5-small'
                ? { name: ref.name, namespace: ref.namespace, unlimited: true }
                : ref,
            ),
          },
        },
      },
    });
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    subscriptionsPage.visit();
    subscriptionsPage.getRow('Premium Team Subscription').findKebabAction('View details').click();
    cy.url().should('include', `/maas/maas-governance/subscriptions/view/${subscriptionName}`);

    viewSubscriptionPage.findTitle().should('contain.text', 'Premium Team Subscription');

    viewSubscriptionPage
      .findDetailsSection()
      .and('contain.text', 'Status')
      .and('contain.text', 'Ready')
      .should('contain.text', 'Premium Team Subscription')
      .and('contain.text', 'Name')
      .and('contain.text', 'Created')
      .and('contain.text', 'Inference priority');

    viewSubscriptionPage.findGroupsSection().should('exist');
    viewSubscriptionPage.findGroupsTable().should('contain.text', 'premium-users');

    viewSubscriptionPage.findModelsSection().should('exist');
    viewSubscriptionPage
      .findModelsTable()
      .should('contain.text', 'granite-3-8b-instruct Display')
      .and('contain.text', 'granite-3-8b-instruct')
      .and('contain.text', 'maas-models');
    viewSubscriptionPage
      .findModelsTable()
      .findByRole('columnheader', { name: 'Token rate limit' })
      .should('be.visible');
    viewSubscriptionPage
      .findModelsTable()
      .findByRole('row', { name: /granite-3-8b-instruct Display/ })
      .findByRole('cell', { name: '100,000 / 24 hours' })
      .should('be.visible');
    viewSubscriptionPage
      .findModelsTable()
      .findByRole('row', { name: /flan-t5-small Display/ })
      .findByRole('cell', { name: 'Unlimited' })
      .should('be.visible');

    viewSubscriptionPage.findBreadcrumbSubscriptionsLink().click();
    cy.url().should('include', '/maas/maas-governance/subscriptions');
  });

  it("should list models from the subscription when model ref doesn't exist", () => {
    const orphanSubName = 'missing-model-summary-sub';
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: orphanSubName } },
      { data: mockSubscriptionInfoMissingModelSummaries() },
    );
    viewSubscriptionPage.visit(orphanSubName);
    viewSubscriptionPage.findModelsSection().should('exist');
    viewSubscriptionPage
      .findModelsTable()
      .should('contain.text', 'deleted-model-ref')
      .and('contain.text', 'maas-models')
      .and('contain.text', '50,000');
  });

  it('should show error state when the subscription-info API fails', () => {
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      { forceNetworkError: true } as never,
    );
    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findPageError().should('exist');
  });

  it('should display subscriptions content within the subscriptions tab, and navigate to the yaml tab', () => {
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    cy.interceptOdh('GET /maas/api/v1/yaml', {
      content:
        'apiVersion: maas.opendatahub.io/v1alpha1\nkind: MaaSSubscription\nmetadata:\n  name: premium-team-sub\n',
    });

    maasGovernancePage.visit('subscriptions');
    subscriptionsPage.findTable().should('exist');
    subscriptionsPage.findRows().should('have.length', 8);
    subscriptionsPage.findCreateSubscriptionButton().should('exist');

    subscriptionsPage.filterByTypeahead('subscription', 'premium');
    // The fragment matches only the Premium subscription's own details
    subscriptionsPage.findRows().should('have.length', 1);
    subscriptionsPage.findFilterResetButton().click();
    subscriptionsPage.findRows().should('have.length', 8);

    subscriptionsPage.getRow('Premium Team Subscription').findTitleButton().click();
    viewSubscriptionPage.findTitle().should('contain.text', 'Premium Team Subscription');
    viewSubscriptionPage.findYamlTab().click();
    viewSubscriptionPage.findYamlContent().should('exist');
    viewSubscriptionPage.findYamlContent().should('contain.text', 'MaaSSubscription');
    stubClipboard('copiedYAML');
    viewSubscriptionPage.findYAMLCodeEditor().copyToClipboard().should('exist').click();
    getClipboardContent('copiedYAML').then((copied: string[]) => {
      expect(copied).to.have.length.at.least(1);
      const yamlContent = copied[0];
      expect(yamlContent).to.include('apiVersion: maas.opendatahub.io/v1alpha1');
      expect(yamlContent).to.include('kind: MaaSSubscription');
    });

    stubDownload('downloadedYAML');
    viewSubscriptionPage.findYAMLCodeEditor().download().should('exist').click();
    getDownloadedContent('downloadedYAML').then((downloads: CapturedDownload[]) => {
      expect(downloads).to.have.length.at.least(1);
      expect(downloads[0].fileName).to.include('premium-team-sub');
      expect(downloads[0].content).to.include('apiVersion: maas.opendatahub.io/v1alpha1');
      expect(downloads[0].content).to.include('kind: MaaSSubscription');
    });
  });

  it('should render the YAML editor with the bundled Monaco and still open Projects (RHAI-20772)', () => {
    cy.interceptOdh('GET /maas/api/v1/yaml', {
      content:
        'apiVersion: maas.opendatahub.io/v1alpha1\nkind: MaaSSubscription\nmetadata:\n  name: premium-team-sub\n',
    });
    cy.interceptK8sList(ProjectModel, mockK8sResourceList([mockProjectK8sResource({})]));

    // The MaaS YAML tab is the first code editor on the page, so nothing else configured Monaco.
    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findYamlTab().click();
    viewSubscriptionPage.findYamlContent().should('contain.text', 'MaaSSubscription');
    shouldUseBundledMonaco();

    projectListPage.navigate();
    projectListPage.findProjectLink('Test Project').should('exist');
    shouldUseBundledMonaco();
  });

  it('should display inference priority status in the details section', () => {
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findDetailsSection().should('contain.text', 'Inference priority');
    viewSubscriptionPage.findDetailsSection().should('contain.text', '0');
    viewSubscriptionPage.findInferencePriorityStatusButton().click();
    inferencePriorityStatusModal.findInferencePriorityStatusModal().should('exist');
    inferencePriorityStatusModal
      .findInferencePriorityStatusModelReason('granite-3-8b-instruct')
      .should('contain.text', 'BackendNotReady');
    inferencePriorityStatusModal
      .findInferencePriorityStatusModelMessage('granite-3-8b-instruct')
      .should('contain.text', 'Waiting for HTTPRoute to be created');
    inferencePriorityStatusModal
      .findInferencePriorityStatusModelProject('granite-3-8b-instruct')
      .should('contain.text', 'maas-models');
    inferencePriorityStatusModal
      .findInferencePriorityStatusModelApplied('granite-3-8b-instruct')
      .should('contain.text', 'Not ready');
    inferencePriorityStatusModal
      .findInferencePriorityStatusModelModel('granite-3-8b-instruct')
      .should('contain.text', 'granite-3-8b-instruct');
    inferencePriorityStatusModal.findInferencePriorityStatusModalCloseButton().click();
    inferencePriorityStatusModal.shouldBeOpen(false);
  });

  it('should not surface inference priority when the subscription has no internal models', () => {
    const info = mockSubscriptionInfo(subscriptionName);
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      {
        data: {
          ...info,
          modelRefs: info.modelRefs.map((modelRef) => ({
            ...modelRef,
            modelRef: { kind: 'InferenceService', name: modelRef.modelRef.name },
          })),
        },
      },
    );

    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findDetailsSection().should('not.contain.text', 'Inference priority');
    viewSubscriptionPage.findInferencePriorityStatusButton().should('not.exist');
  });

  it('should not display inference priority when the inference priority field is disabled', () => {
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({ modelAsService: true, inferencePriorityField: false }),
    );
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findDetailsSection().should('not.contain.text', 'Inference priority');
    viewSubscriptionPage.findInferencePriorityStatusButton().should('not.exist');
  });

  it('should display model status in the models table', () => {
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    viewSubscriptionPage.visit(subscriptionName);
    viewSubscriptionPage.findModelsTable().should('contain.text', 'granite-3-8b-instruct');
    viewSubscriptionPage.findModelsTable().should('contain.text', 'maas-models');
    viewSubscriptionPage.findModelsTable().should('contain.text', '100,000');
    viewSubscriptionPage.findModelStatus('granite-3-8b-instruct').should('contain.text', 'Failed');
    viewSubscriptionPage.findModelStatus('granite-3-8b-instruct').click();
    phaseModal.find().should('exist');
    phaseModal.findAlert().should('exist');
    phaseModal.findAlertBody().should('exist');
    phaseModal.findApiDetailsButton().should('exist').click();
    phaseModal.findAlertDetailsCodeBlock().should('exist');
    phaseModal.findCloseButton().click();
    phaseModal.shouldBeOpen(false);
  });
});

describe('Subscription Create Page', () => {
  beforeEach(() => {
    setupCommonIntercepts();
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: mockSubscriptions(),
    });
  });

  it('should create a subscription with all fields', () => {
    const modelRefs = [
      {
        name: 'granite-3-8b-instruct',
        namespace: 'maas-models',
        tokenRateLimits: [{ limit: 5000, window: '1h' }],
      },
      { name: 'llama-3-70b-instruct', namespace: 'maas-models', unlimited: true },
    ];
    const { subscription, authPolicy } = mockCreateSubscriptionResponse();
    const policyModelRefs = modelRefs.map(({ name, namespace }) => ({ name, namespace }));
    cy.intercept('POST', '/maas/api/v1/new-subscription', {
      body: {
        data: {
          subscription: { ...subscription, modelRefs },
          authPolicy: { ...authPolicy, modelRefs: policyModelRefs },
        },
      },
    }).as('createSubscription');

    createSubscriptionPage.visit();
    createSubscriptionPage.findTitle().should('contain.text', 'Create subscription');

    // Submit button should be disabled initially
    createSubscriptionPage.findCreateButton().should('be.disabled');

    // Fill in display name and description
    createSubscriptionPage.findDisplayNameInput().type('Test Subscription');
    createSubscriptionPage.findDescriptionInput().type('A test subscription');

    // Select groups and add a custom one
    createSubscriptionPage.selectGroup('premium-users');
    createSubscriptionPage.typeCustomGroup('my-custom-group');

    // Add two models to the subscription
    createSubscriptionPage.findAddModelsButton().click();
    addModelsToSubscriptionModal.shouldBeOpen();
    addModelsToSubscriptionModal.findTable().should('exist');
    addModelsToSubscriptionModal
      .findToggleModelButton('granite-3-8b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal
      .findToggleModelButton('llama-3-70b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal.findConfirmButton().click();

    createSubscriptionPage
      .findModelsTable()
      .findByRole('columnheader', { name: 'Token rate limit' })
      .should('be.visible');
    createSubscriptionPage
      .findModelsTable()
      .findAllByRole('button', { name: 'Unlimited' })
      .should('have.length', 2);

    // Inference priority appears after an LLMInferenceService model is added
    createSubscriptionPage.findPriorityInput().clear();
    createSubscriptionPage.findPriorityInput().type('-2147483648');
    createSubscriptionPage.findPriorityMinusButton().should('be.disabled');

    createSubscriptionPage.findPriorityInput().clear();
    createSubscriptionPage.findPriorityInput().type('-2147483648123123'); // Out of range the input will snap to -2147483648
    createSubscriptionPage.findPriorityInput().should('have.value', '-2147483648');

    createSubscriptionPage.findPriorityInput().clear();
    createSubscriptionPage.findPriorityInput().type('2147483647');
    createSubscriptionPage.findPriorityPlusButton().should('be.disabled');

    createSubscriptionPage.findPriorityInput().clear();
    createSubscriptionPage.findPriorityInput().type('2147483647123'); // Out of range the input will snap to 2147483647
    createSubscriptionPage.findPriorityInput().should('have.value', '2147483647');

    createSubscriptionPage.findPriorityInput().clear();
    createSubscriptionPage.findPriorityInput().type('5');

    // Edit token rate limits for the added model from its actions menu
    createSubscriptionPage
      .findModelActionsMenu(0)
      .findDropdownItem('Manage token rate limit')
      .click();
    editRateLimitsModal.shouldBeOpen();
    editRateLimitsModal.findCustomModeRadio().check();
    editRateLimitsModal.findSaveButton().should('be.disabled');
    editRateLimitsModal.findUnitDropdown(0).should('contain.text', 'minute');
    editRateLimitsModal.findCountInput(0).clear();
    editRateLimitsModal.findCountInput(0).type('1000000001'); // exceeds max value
    editRateLimitsModal.findSaveButton().should('be.disabled');
    editRateLimitsModal
      .findHelperText(0)
      .should('contain.text', 'Token count exceeds maximum allowed value');
    editRateLimitsModal.findCountInput(0).clear();
    editRateLimitsModal.findCountInput(0).type('5000');
    editRateLimitsModal.findTimeInput(0).clear();
    editRateLimitsModal.findTimeInput(0).type('999999'); // 6 digits -> exceeds max value
    editRateLimitsModal.findSaveButton().should('be.disabled');
    editRateLimitsModal
      .findHelperText(0)
      .should('contain.text', 'Time value exceeds maximum allowed value');
    editRateLimitsModal.findTimeInput(0).clear();
    editRateLimitsModal.findTimeInput(0).type('1');
    editRateLimitsModal.selectUnit(0, 'hour');
    editRateLimitsModal.findSaveButton().click();

    createSubscriptionPage
      .findModelsTable()
      .findByRole('row', { name: /Granite 3 8B Instruct/ })
      .findByRole('button', { name: '5,000 / 1 hour' })
      .should('be.visible');
    createSubscriptionPage
      .findModelsTable()
      .findByRole('row', { name: /Llama 3 70B Instruct/ })
      .findByRole('button', { name: 'Unlimited' })
      .should('be.visible');

    // Verify the auth policy checkbox is checked by default
    createSubscriptionPage.findAuthPolicyCheckbox().should('be.checked');

    // Submit the form
    createSubscriptionPage.findCreateButton().should('be.enabled');
    createSubscriptionPage.findCreateButton().click();

    cy.wait('@createSubscription')
      .its('request.body.data.modelRefs')
      .should('deep.equal', modelRefs);
    cy.get('@createSubscription')
      .its('response.body.data')
      .should('containSubset', {
        subscription: {
          name: 'test-subscription',
          displayName: 'Test Subscription',
          description: 'A test subscription',
          inferencePriority: 5,
          owner: {
            groups: [{ name: 'premium-users' }, { name: 'my-custom-group' }],
          },
          modelRefs,
        },
        authPolicy: {
          name: 'test-subscription-policy',
          modelRefs: policyModelRefs,
          subjects: { groups: [{ name: 'premium-users' }, { name: 'my-custom-group' }] },
        },
      });

    cy.url().should('include', '/maas/maas-governance/subscriptions');
  });

  it('should show warning when system:authenticated group is used', () => {
    createSubscriptionPage.visit();
    createSubscriptionPage.selectGroup('system:authenticated');
    createSubscriptionPage.findSystemAuthenticatedWarning().should('exist');
  });

  it('should remove only the selected model through the model actions menu', () => {
    interceptMaasGovernanceData(
      mockSubscriptionFormData({
        modelRefs: mockModelRefSummaries().map((modelRef) => ({
          ...modelRef,
          modelRef: { kind: 'InferenceService', name: modelRef.modelRef.name },
        })),
      }),
    );

    createSubscriptionPage.visit();
    createSubscriptionPage.findPriorityField().should('not.exist');
    createSubscriptionPage.findDisplayNameInput().type('Test external model subscription');
    createSubscriptionPage.selectGroup('premium-users');

    createSubscriptionPage.findAddModelsButton().click();
    addModelsToSubscriptionModal.shouldBeOpen();
    addModelsToSubscriptionModal
      .findToggleModelButton('granite-3-8b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal
      .findToggleModelButton('llama-3-70b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal.findConfirmButton().click();

    createSubscriptionPage.findModelsTable().should('contain.text', 'Granite 3 8B Instruct');
    createSubscriptionPage.findPriorityField().should('not.exist');
    createSubscriptionPage.findCreateButton().should('be.enabled');

    createSubscriptionPage
      .findModelActionsMenu(0)
      .findDropdownItem('Manage token rate limit')
      .then(($manageRateLimit) => {
        const menuTextColor = $manageRateLimit.css('color');
        cy.findByRole('menuitem', { name: 'Remove model' }).should(
          'have.css',
          'color',
          menuTextColor,
        );
        cy.findByRole('menu').findByRole('separator').should('not.exist');
      });
    createSubscriptionPage.findModelActionsMenu(0).findDropdownItem('Remove model').click();
    createSubscriptionPage
      .findModelsTable()
      .should('not.contain.text', 'Granite 3 8B Instruct')
      .and('contain.text', 'Llama 3 70B Instruct');
    createSubscriptionPage.findCreateButton().should('be.enabled');

    createSubscriptionPage.findModelActionsMenu(0).findDropdownItem('Remove model').click();
    createSubscriptionPage.findModelsTable().should('not.exist');
    createSubscriptionPage.findCreateButton().should('be.disabled');
  });

  it('should not display inference priority when the inference priority field is disabled', () => {
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({ modelAsService: true, inferencePriorityField: false }),
    );

    createSubscriptionPage.visit();
    createSubscriptionPage.findPriorityField().should('not.exist');

    createSubscriptionPage.findAddModelsButton().click();
    addModelsToSubscriptionModal.shouldBeOpen();
    addModelsToSubscriptionModal
      .findToggleModelButton('granite-3-8b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal.findConfirmButton().click();

    createSubscriptionPage.findModelsTable().should('contain.text', 'Granite 3 8B Instruct');
    createSubscriptionPage.findPriorityField().should('not.exist');
  });

  it('should create a subscription without inference priority and show 0 on the view page', () => {
    const createdSubscription = {
      ...mockCreateSubscriptionResponse().subscription,
      inferencePriority: undefined,
    };

    cy.interceptOdh('POST /maas/api/v1/new-subscription', {
      data: {
        ...mockCreateSubscriptionResponse(),
        subscription: createdSubscription,
      },
    }).as('createSubscriptionWithoutPriority');

    createSubscriptionPage.visit();
    createSubscriptionPage.findDisplayNameInput().type('Test Subscription');
    createSubscriptionPage.findDescriptionInput().type('A test subscription');

    createSubscriptionPage.selectGroup('premium-users');
    createSubscriptionPage.findAddModelsButton().click();
    addModelsToSubscriptionModal.shouldBeOpen();
    addModelsToSubscriptionModal
      .findToggleModelButton('granite-3-8b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal.findConfirmButton().click();

    createSubscriptionPage.findPriorityInput().should('have.value', '');

    createSubscriptionPage.addTokenRateLimit(0);
    editRateLimitsModal.shouldBeOpen();
    editRateLimitsModal.findCountInput(0).clear().type('5000');
    editRateLimitsModal.findTimeInput(0).clear().type('1');
    editRateLimitsModal.selectUnit(0, 'hour');
    editRateLimitsModal.findSaveButton().click();

    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: [createdSubscription],
    });
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: createdSubscription.name } },
      {
        data: {
          subscription: createdSubscription,
          modelRefs: [],
          authPolicies: [],
        },
      },
    );

    createSubscriptionPage.findCreateButton().should('be.enabled').click();
    cy.wait('@createSubscriptionWithoutPriority')
      .its('request.body.data')
      .should('not.have.property', 'inferencePriority');

    cy.url().should('include', '/maas/maas-governance/subscriptions');

    subscriptionsPage.findViewDetailsButton('Test Subscription').click();
    viewSubscriptionPage
      .findDetailsSection()
      .should('contain.text', 'Inference priority')
      .and('contain.text', '0');
  });
});

describe('Edit Subscription Page', () => {
  const subscriptionName = 'basic-team-sub';

  beforeEach(() => {
    setupCommonIntercepts();
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      { data: mockSubscriptionInfo(subscriptionName) },
    );
  });

  it('should prefill the form with existing subscription data', () => {
    editSubscriptionPage.visit(subscriptionName);
    editSubscriptionPage.findTitle().should('contain.text', 'Edit subscription');

    editSubscriptionPage.findNameInput().should('have.value', 'Basic Team Subscription');
    editSubscriptionPage.findPriorityInput().should('have.value', '0');
    editSubscriptionPage.findGroupsSelect().should('contain.text', 'system:authenticated');
    editSubscriptionPage.findModelsTable().should('contain.text', 'flan-t5-small');
    editSubscriptionPage
      .findModelsTable()
      .findByRole('columnheader', { name: 'Token rate limit' })
      .should('be.visible');
    editSubscriptionPage
      .findModelsTable()
      .findByRole('button', { name: '10,000 / 24 hours' })
      .should('be.visible');
  });

  it('should save an updated subscription with both custom and Unlimited rates', () => {
    const info = mockSubscriptionInfo(subscriptionName);
    const unchangedModel = {
      name: 'flan-t5-small',
      namespace: 'maas-models',
      tokenRateLimits: [{ limit: 10000, window: '24 hours' }],
    };
    const switchedModel = { name: 'llama-3-70b-instruct', namespace: 'maas-models' };
    const updatedModelRefs = [unchangedModel, { ...switchedModel, unlimited: true }];
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscriptionName } },
      {
        data: {
          ...info,
          modelRefs: mockModelRefSummaries().filter(({ name }) =>
            [unchangedModel.name, switchedModel.name].includes(name),
          ),
          subscription: {
            ...info.subscription,
            modelRefs: [
              unchangedModel,
              { ...switchedModel, tokenRateLimits: [{ limit: 2000, window: '1h' }] },
            ],
          },
        },
      },
    );
    cy.intercept('PUT', `/maas/api/v1/update-subscription/${subscriptionName}`, {
      body: {
        data: {
          subscription: {
            ...info.subscription,
            displayName: 'Updated Subscription',
            description: 'Updated description',
            modelRefs: updatedModelRefs,
          },
        },
      },
    }).as('updateSubscription');

    editSubscriptionPage.visit(subscriptionName);
    editSubscriptionPage.findNameInput().clear().type('Updated Subscription');
    editSubscriptionPage.findDescriptionInput().clear().type('Updated description');
    editSubscriptionPage
      .findModelsTable()
      .findByRole('row', { name: /Llama 3 70B Instruct/ })
      .findByRole('button', { name: '2,000 / 1 hour' })
      .click();
    editRateLimitsModal.find().findByRole('radio', { name: 'Unlimited' }).check();
    editRateLimitsModal.findSaveButton().click();

    editSubscriptionPage.findSaveButton().click();
    cy.wait('@updateSubscription')
      .its('request.body.data.modelRefs')
      .should('deep.equal', updatedModelRefs);
    cy.url().should('include', '/maas/maas-governance/subscriptions');
  });

  it('should set inference priority, then clear it and show 0 on the view page', () => {
    const premiumName = 'premium-team-sub';
    const premiumInfo = mockSubscriptionInfo(premiumName);
    const clearedSubscription = {
      ...premiumInfo.subscription,
      inferencePriority: undefined,
    };
    const withPriority = {
      ...premiumInfo.subscription,
      inferencePriority: 25,
    };

    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: premiumName } },
      { data: premiumInfo },
    );
    cy.interceptOdh(
      'PUT /maas/api/v1/update-subscription/:name',
      { path: { name: premiumName } },
      { data: { subscription: withPriority } },
    ).as('setPriorityUpdate');

    editSubscriptionPage.visit(premiumName);
    editSubscriptionPage.findPriorityInput().should('have.value', '10');
    editSubscriptionPage.findPriorityInput().clear().type('25');
    editSubscriptionPage.findPriorityInput().should('have.value', '25');

    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: [withPriority],
    });
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: premiumName } },
      { data: { ...premiumInfo, subscription: withPriority } },
    );

    editSubscriptionPage.findSaveButton().click();
    cy.wait('@setPriorityUpdate').its('request.body.data.inferencePriority').should('eq', 25);

    cy.url().should('include', '/maas/maas-governance/subscriptions');
    subscriptionsPage.findViewDetailsButton('Premium Team Subscription').click();
    viewSubscriptionPage
      .findDetailsSection()
      .should('contain.text', 'Inference priority')
      .and('contain.text', '25');

    cy.interceptOdh(
      'PUT /maas/api/v1/update-subscription/:name',
      { path: { name: premiumName } },
      { data: { subscription: clearedSubscription } },
    ).as('clearPriorityUpdate');
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', {
      data: [clearedSubscription],
    });

    editSubscriptionPage.visit(premiumName);
    editSubscriptionPage.findPriorityInput().should('have.value', '25');
    editSubscriptionPage.findPriorityInput().clear();
    editSubscriptionPage.findPriorityInput().should('have.value', '');
    editSubscriptionPage.findSaveButton().click();

    cy.wait('@clearPriorityUpdate')
      .its('request.body.data')
      .should('not.have.property', 'inferencePriority');

    cy.url().should('include', '/maas/maas-governance/subscriptions');
    subscriptionsPage.findViewDetailsButton('Premium Team Subscription').click();
    viewSubscriptionPage
      .findDetailsSection()
      .should('contain.text', 'Inference priority')
      .and('contain.text', '0');
  });

  it('should surface a 409 stale-edit conflict on the form instead of overwriting', () => {
    const conflictMessage =
      'This subscription was modified by someone else. Refresh the page and try again.';

    cy.intercept('PUT', `/maas/api/v1/update-subscription/${subscriptionName}`, {
      statusCode: 409,
      body: {
        error: {
          code: '409',
          message: conflictMessage,
        },
      },
    }).as('staleEditConflict');

    editSubscriptionPage.visit(subscriptionName);
    editSubscriptionPage.findDescriptionInput().clear().type('Stale edit attempt');
    editSubscriptionPage.findSaveButton().click();

    cy.wait('@staleEditConflict');
    editSubscriptionPage.findSubmitError().should('contain.text', conflictMessage);
    editSubscriptionPage.findSubmitError().should('contain.text', 'Unable to save subscription');
    cy.url().should('include', `/maas/maas-governance/subscriptions/edit/${subscriptionName}`);
  });

  it('should show policy warning when groups are changed', () => {
    editSubscriptionPage.visit(subscriptionName);

    editSubscriptionPage.findPolicyChangeWarning().should('not.exist');

    editSubscriptionPage.selectGroup('premium-users');

    editSubscriptionPage.findPolicyChangeWarning().should('exist');
    editSubscriptionPage
      .findPolicyChangeWarning()
      .should('contain.text', 'Authorization policies are not automatically updated');
  });

  it('should navigate to subscriptions list on cancel', () => {
    editSubscriptionPage.visit(subscriptionName);
    editSubscriptionPage.findCancelButton().click();
    cy.url().should('include', '/maas/maas-governance/subscriptions');
  });
});

describe('MaaS Governance tenant', () => {
  it('should not look up tenants or send a tenant header from any Governance page', () => {
    const subscription = 'premium-team-sub';
    const policy = mockAuthPolicies()[0].name;
    setupCommonIntercepts();
    cy.interceptOdh('GET /maas/api/v1/all-subscriptions', { data: mockSubscriptions() });
    cy.interceptOdh('GET /maas/api/v1/all-policies', { data: mockAuthPolicies() }).as('policies');
    cy.interceptOdh(
      'GET /maas/api/v1/subscription-info/:name',
      { path: { name: subscription } },
      { data: mockSubscriptionInfo(subscription) },
    ).as('subscriptionInfo');
    cy.interceptOdh(
      'GET /maas/api/v1/view-policy/:name',
      { path: { name: policy } },
      { data: mockPolicyInfo(policy) },
    ).as('policyInfo');
    cy.interceptOdh('POST /maas/api/v1/new-subscription', {
      data: mockCreateSubscriptionResponse(),
    }).as('createSubscription');
    cy.interceptOdh('GET /maas/api/v1/tenants', { data: { tenants: [{ name: 'T2' }] } });
    const requests = recordMaasRequests();

    maasGovernancePage.visit();
    cy.wait('@policies');
    subscriptionsPage.visit();
    subscriptionsPage.findTable().should('exist');
    viewSubscriptionPage.visit(subscription);
    cy.wait('@subscriptionInfo');
    editSubscriptionPage.visit(subscription);
    cy.wait('@subscriptionInfo');
    authPoliciesPage.visit();
    authPoliciesPage.findTable().should('exist');
    viewAuthPolicyPage.visit(policy);
    cy.wait('@policyInfo');
    policyPage.visit(policy);
    cy.wait('@policyInfo');
    policyPage.visit();
    policyPage.findAddModelsButton().should('exist');
    createSubscriptionPage.visit();
    createSubscriptionPage.findDisplayNameInput().type('Test Subscription');
    createSubscriptionPage.selectGroup('premium-users');
    createSubscriptionPage.findAddModelsButton().click();
    addModelsToSubscriptionModal
      .findToggleModelButton('granite-3-8b-instruct', 'maas-models')
      .click();
    addModelsToSubscriptionModal.findConfirmButton().click();
    createSubscriptionPage.findCreateButton().click();
    cy.wait('@createSubscription').then(() => {
      const seen = requests.map(({ request }) => request);
      expect(seen).to.include.members([
        'GET /maas/api/v1/all-subscriptions',
        'GET /maas/api/v1/all-policies',
        `GET /maas/api/v1/subscription-info/${subscription}`,
        `GET /maas/api/v1/view-policy/${policy}`,
        'POST /maas/api/v1/new-subscription',
      ]);
      expect(seen).not.to.include('GET /maas/api/v1/tenants');
      expect(requests.filter(({ tenant }) => tenant !== undefined)).to.deep.equal([]);
    });
  });
});
