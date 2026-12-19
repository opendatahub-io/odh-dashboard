import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { asProductAdminUser } from '../../../utils/mockUsers';
import {
  authPoliciesPage,
  deleteAuthPolicyModal,
  phaseModal,
  policyPage,
  maasGovernancePage,
  viewAuthPolicyPage,
} from '../../../pages/modelsAsAService';
import {
  mockAuthPolicies,
  mockCreatePolicyResponse,
  mockPolicyInfo,
  interceptMaasGovernanceData,
  mockPolicyInfoMissingModelSummaries,
} from '../../../utils/maasUtils';
import { getClipboardContent, stubClipboard } from '../../../utils/clipboardUtils';
import type { CapturedDownload } from '../../../utils/downloadUtils';
import { stubDownload, getDownloadedContent } from '../../../utils/downloadUtils';

const setupAuthPoliciesCommon = () => {
  asProductAdminUser();
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ modelAsService: true }));
  cy.interceptOdh('GET /maas/api/v1/whoami', {
    data: { sub: 'test-user', isAdmin: false },
  });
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

const setupAuthPolicyEditorSharedIntercepts = () => {
  setupAuthPoliciesCommon();
  cy.interceptOdh('GET /maas/api/v1/all-policies', { data: mockAuthPolicies() });
};

const setupAuthPolicyCreatePageIntercepts = () => {
  setupAuthPolicyEditorSharedIntercepts();
  cy.interceptOdh('POST /maas/api/v1/new-policy', {
    data: mockCreatePolicyResponse(),
  }).as('createPolicy');
};

const setupAuthPolicyEditPageIntercepts = (policyName: string) => {
  setupAuthPolicyEditorSharedIntercepts();
  cy.interceptOdh(
    'GET /maas/api/v1/view-policy/:name',
    { path: { name: policyName } },
    { data: mockPolicyInfo(policyName) },
  );
  cy.interceptOdh(
    'PUT /maas/api/v1/update-policy/:name',
    { path: { name: policyName } },
    { data: mockPolicyInfo(policyName).policy },
  ).as('updatePolicy');
};

describe('MaaS Auth Policies', () => {
  beforeEach(() => {
    setupAuthPoliciesCommon();
    cy.interceptOdh('GET /maas/api/v1/all-policies', { data: mockAuthPolicies() });
    authPoliciesPage.visit();
  });

  it('should show the empty state when there are no auth policies', () => {
    cy.interceptOdh('GET /maas/api/v1/all-policies', { data: [] });
    authPoliciesPage.visit();
    authPoliciesPage.findEmptyState().should('exist');
    authPoliciesPage.findCreateAuthPolicyButton().should('exist');
  });

  it('should display a useful error state when the auth policies search fails', () => {
    cy.intercept('GET', '/maas/api/v1/all-policies', {
      statusCode: 500,
      body: {
        error: {
          code: '500',
          message:
            'Internal Server Error - here is a bunch of info to help you debug it: /maas/api/v1/all-policies',
        },
      },
    }).as('searchError');
    authPoliciesPage.visit();
    cy.wait('@searchError');
    authPoliciesPage.findErrorState().should('exist');
    authPoliciesPage
      .findErrorState()
      .should(
        'contain.text',
        'Internal Server Error - here is a bunch of info to help you debug it: /maas/api/v1/all-policies',
      );
  });

  it('should display the auth policies table with correct page content', () => {
    authPoliciesPage.findTitle().should('contain.text', 'MaaS governance');
    authPoliciesPage.findTable().should('exist');
    authPoliciesPage.findRows().should('have.length', 8);
    authPoliciesPage.findCreateAuthPolicyButton().should('exist');

    const premiumRow = authPoliciesPage.getRow('Premium Team Policy');
    premiumRow.findName().should('contain.text', 'Premium Team Policy');
    premiumRow.findPhase().should('contain.text', 'Ready');
    premiumRow.findGroups().should('contain.text', '1');
    premiumRow.findModels().should('contain.text', '2');
    const basicRow = authPoliciesPage.getRow('basic-team-policy');
    basicRow.findName().should('contain.text', 'basic-team-policy');
    basicRow.findPhase().should('contain.text', 'Ready');
    basicRow.findGroups().should('contain.text', '1');
    basicRow.findModels().should('contain.text', '1');

    const failedRow = authPoliciesPage.getRow('failed-policy');
    failedRow.findPhase().should('contain.text', 'Failed');
    failedRow.findPhaseLabel().click();
    phaseModal.find().should('exist');
    phaseModal.findAlert().should('exist');
    phaseModal.findAlertBody().should('exist');
    phaseModal.findApiDetailsButton().should('exist').click();
    phaseModal.findAlertDetailsCodeBlock().should('exist');
    phaseModal.findViewDetailsLink().should('exist');
    phaseModal.findCloseButton().click();
    phaseModal.shouldBeOpen(false);

    const pendingRow = authPoliciesPage.getRow('pending-policy');
    pendingRow.findPhase().should('contain.text', 'Pending');

    const degradedRow = authPoliciesPage.getRow('degraded-policy');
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
  });

  it('should filter policies by partial text fragments and typeahead selections', () => {
    authPoliciesPage.findRows().should('have.length', 8);

    authPoliciesPage.filterByTypeahead('policy', 'premium');
    authPoliciesPage.findRows().should('have.length', 1);
    authPoliciesPage
      .getRow('Premium Team Policy')
      .findName()
      .should('contain.text', 'Premium Team Policy');

    authPoliciesPage.clearAllFilters();
    authPoliciesPage.findRows().should('have.length', 8);
  });

  it('should filter policies by description fragments', () => {
    authPoliciesPage.filterByTypeahead('policy', 'research and analytics');
    authPoliciesPage.findRows().should('have.length', 1);
    authPoliciesPage.getRow('Gemma Research Policy').findName().should('exist');

    authPoliciesPage.clearAllFilters();
    authPoliciesPage.findRows().should('have.length', 8);
  });

  it('should disable the action buttons for a deleting policy in the table and view page', () => {
    cy.interceptOdh('GET /maas/api/v1/all-policies', {
      data: mockAuthPolicies(),
    });
    cy.interceptOdh(
      'GET /maas/api/v1/view-policy/:name',
      { path: { name: 'deleting-policy' } },
      { data: mockPolicyInfo('deleting-policy') },
    );
    authPoliciesPage.visit();
    authPoliciesPage.getRow('deleting-policy').findActionsToggle().should('be.disabled');
    cy.visit(`/maas/maas-governance/auth-policies/view/deleting-policy`);
    viewAuthPolicyPage.findActionsToggle().click();
    viewAuthPolicyPage.findDeleteActionButton().should('be.disabled');
    viewAuthPolicyPage.findEditActionButton().should('be.disabled');
  });

  it('should delete an auth policy', () => {
    cy.interceptOdh(
      'DELETE /maas/api/v1/delete-policy/:name',
      { path: { name: 'premium-team-policy' } },
      { data: { message: "MaaSAuthPolicy 'premium-team-policy' deleted successfully" } },
    ).as('deleteAuthPolicy');
    authPoliciesPage.getRow('Premium Team Policy').findKebabAction('Delete').click();
    deleteAuthPolicyModal.shouldShowResourceName('Premium Team Policy');
    deleteAuthPolicyModal.findInput().type('Premium Team Policy');
    deleteAuthPolicyModal.findSubmitButton().should('be.enabled');
    deleteAuthPolicyModal.findSubmitButton().click();
    cy.wait('@deleteAuthPolicy').then((response) => {
      expect(response.response?.body).to.deep.equal({
        data: { message: "MaaSAuthPolicy 'premium-team-policy' deleted successfully" },
      });
    });
  });

  it('should expand and collapse inline rows in the auth policies tab', () => {
    maasGovernancePage.visit('auth-policies');

    const premiumPolicy = authPoliciesPage.getRow('Premium Team Policy');

    // Expand the groups panel
    premiumPolicy.findExpandGroupButton().click();
    premiumPolicy.findExpandedGroupName().should('exist');
    premiumPolicy.findExpandedGroupName().should('have.length', 1);
    premiumPolicy.findExpandedGroupName().eq(0).should('contain.text', 'premium-users');
    premiumPolicy.findExpandedModelName().should('not.be.visible');

    // Clicking models while groups is open replaces the panel
    premiumPolicy.findExpandModelButton().click();
    premiumPolicy.findExpandedModelName().should('exist');
    premiumPolicy.findExpandedModelName().should('have.length', 2);
    premiumPolicy.findExpandedModelName().eq(0).should('contain.text', 'Granite 3 8B Instruct');
    // The panel keeps the seeded model names but not their descriptions.
    premiumPolicy
      .findModelsExpandedPanel()
      .should(
        'not.contain.text',
        'Granite 3 8B Instruct is a large language model that is used for advanced tasks.',
      )
      .and(
        'not.contain.text',
        'Flan T5 Small is a small language model that is used for basic tasks.',
      );
    premiumPolicy.findExpandedModelResourceName().should('have.length', 2);
    premiumPolicy
      .findExpandedModelResourceName()
      .eq(0)
      .should('contain.text', 'granite-3-8b-instruct');
    premiumPolicy.findExpandedGroupName().should('not.be.visible');

    // Clicking models again collapses it
    premiumPolicy.findExpandModelButton().click();
    premiumPolicy.findExpandedModelName().should('not.be.visible');
    premiumPolicy.findExpandedGroupName().should('not.be.visible');
  });
});

describe('Auth policy create and edit pages', () => {
  describe('create authorization policy page', () => {
    beforeEach(() => {
      setupAuthPolicyCreatePageIntercepts();
    });

    it('should create a policy with groups and models', () => {
      policyPage.visit();
      policyPage.findTitle().should('contain.text', 'Create authorization policy');
      policyPage.findSubmitButton().should('be.disabled');

      policyPage.findDisplayNameInput().type('New Test Policy');
      policyPage.selectGroup('premium-users');
      policyPage.findAddModelsButton().click();
      policyPage.findAddModelsModal().should('exist');
      policyPage.findToggleModelInModal('granite-3-8b-instruct', 'maas-models').click();
      policyPage.findConfirmAddModelsButton().click();
      policyPage.findModelsTable().should('contain.text', 'Granite 3 8B Instruct');

      policyPage.findSubmitButton().should('not.be.disabled');
      policyPage.findSubmitButton().click();

      cy.wait('@createPolicy').then((interception) => {
        expect(interception.request.body).to.containSubset({
          data: {
            name: 'new-test-policy',
            displayName: 'New Test Policy',
            subjects: { groups: [{ name: 'premium-users' }] },
            modelRefs: [{ name: 'granite-3-8b-instruct', namespace: 'maas-models' }],
          },
        });
      });
      cy.url().should('match', /\/maas\/maas-governance\/auth-policies$/);
    });

    it('should show warning when system:authenticated group is used', () => {
      policyPage.visit();
      policyPage.selectGroup('system:authenticated');
      policyPage.findSystemAuthenticatedWarning().should('exist');
    });
  });

  describe('edit policy page', () => {
    beforeEach(() => {
      setupAuthPolicyEditPageIntercepts('premium-team-policy');
    });

    it('should update a policy', () => {
      policyPage.visit('premium-team-policy');
      policyPage.findTitle().should('contain.text', 'Edit authorization policy');

      policyPage.findCancelButton().click();
      cy.url().should('match', /\/maas\/maas-governance\/auth-policies$/);

      policyPage.visit('premium-team-policy');
      policyPage.findDescriptionInput().clear();
      policyPage.findDescriptionInput().type('Updated policy description');
      policyPage.findSubmitButton().click();

      cy.wait('@updatePolicy').then((interception) => {
        expect(interception.request.body).to.containSubset({
          data: { description: 'Updated policy description' },
        });
      });
      cy.url().should('match', /\/maas\/maas-governance\/auth-policies$/);
    });
  });
});

describe('View Auth Policy Page', () => {
  const policyName = 'premium-team-policy';
  const policyDisplayName = 'Premium Team Policy';

  beforeEach(() => {
    setupAuthPoliciesCommon();
    cy.interceptOdh(
      'GET /maas/api/v1/view-policy/:name',
      { path: { name: policyName } },
      { data: mockPolicyInfo(policyName) },
    );
  });

  it('should display the page content with title, breadcrumb, details, groups, and models', () => {
    cy.interceptOdh('GET /maas/api/v1/all-policies', { data: mockAuthPolicies() });
    authPoliciesPage.visit();
    authPoliciesPage.getRow(policyDisplayName).findKebabAction('View details').click();
    cy.url().should('include', `/maas/maas-governance/auth-policies/view/${policyName}`);

    viewAuthPolicyPage.findTitle().should('contain.text', policyDisplayName);
    viewAuthPolicyPage.findSubtitle().should('contain.text', 'Authorization policy');
    viewAuthPolicyPage.findHeader().should('exist');
    viewAuthPolicyPage.findStickyHeaderGroup().should('exist');
    viewAuthPolicyPage.findStickyHeaderGroup().should('not.have.class', 'pf-m-fill');
    viewAuthPolicyPage.findStickyHeaderGroup().findByTestId('app-page-header').should('exist');

    viewAuthPolicyPage
      .findDetailsSection()
      .should('contain.text', 'Authorization policy details')
      .and('contain.text', policyName)
      .and('contain.text', 'Status')
      .and('contain.text', 'Ready')
      .and('contain.text', 'Name')
      .and('contain.text', 'Resource name')
      .and('contain.text', 'Description')
      .and('contain.text', 'Created');

    // Governance details use card layout with responsive compact horizontal lists
    cy.get('.pf-v6-c-card').should('have.length.at.least', 3);
    cy.get('.pf-v6-l-grid').should('exist');
    cy.get('.pf-v6-c-description-list.pf-m-compact.pf-m-horizontal').should('exist');

    viewAuthPolicyPage.findGroupsSection().should('exist');
    viewAuthPolicyPage.findGroupsTable().should('contain.text', 'premium-users');

    viewAuthPolicyPage.findModelsSection().should('exist');
    viewAuthPolicyPage
      .findModelsTable()
      .should('contain.text', 'granite-3-8b-instruct Display')
      .and('contain.text', 'maas-models');

    // Verify sticky header remains visible after scrolling content
    cy.get('.pf-v6-c-page__main-group.pf-m-sticky-top').scrollIntoView();
    viewAuthPolicyPage.findHeader().should('be.visible');

    viewAuthPolicyPage.findBreadcrumbPoliciesLink().click();
    cy.url().should('include', '/maas/maas-governance/auth-policies');
  });

  it("should list models from the policy when model ref doesn't exist", () => {
    const orphanPolicyName = 'missing-model-summary-policy';
    cy.interceptOdh(
      'GET /maas/api/v1/view-policy/:name',
      { path: { name: orphanPolicyName } },
      { data: mockPolicyInfoMissingModelSummaries() },
    );
    viewAuthPolicyPage.visit(orphanPolicyName);
    viewAuthPolicyPage.findModelsSection().should('exist');
    viewAuthPolicyPage
      .findModelsTable()
      .should('contain.text', 'deleted-model-ref')
      .and('contain.text', 'maas-models');
  });

  it('should show error state when the view-policy API fails', () => {
    cy.interceptOdh('GET /maas/api/v1/view-policy/:name', { path: { name: policyName } }, {
      forceNetworkError: true,
    } as never);
    viewAuthPolicyPage.visit(policyName);
    viewAuthPolicyPage.findPageError().should('exist');
  });

  it('should display auth policies content within the auth policies tab, and navigate to the yaml tab', () => {
    cy.interceptOdh('GET /maas/api/v1/all-policies', { data: mockAuthPolicies() });
    cy.interceptOdh('GET /maas/api/v1/yaml', {
      content:
        'apiVersion: maas.opendatahub.io/v1alpha1\nkind: MaaSAuthPolicy\nmetadata:\n  name: premium-team-policy\n',
    });

    maasGovernancePage.visit('auth-policies');
    authPoliciesPage.findTable().should('exist');
    authPoliciesPage.findRows().should('have.length', 8);
    authPoliciesPage.findCreateAuthPolicyButton().should('exist');

    authPoliciesPage.filterByTypeahead('policy', 'premium');
    authPoliciesPage.findRows().should('have.length', 1);
    authPoliciesPage.clearAllFilters();
    authPoliciesPage.findRows().should('have.length', 8);

    authPoliciesPage.getRow('Premium Team Policy').findTitleButton().click();
    viewAuthPolicyPage.findTitle().should('contain.text', 'Premium Team Policy');
    viewAuthPolicyPage.findYamlTab().click();
    viewAuthPolicyPage.findYamlContent().should('exist');
    viewAuthPolicyPage.findYamlContent().should('contain.text', 'MaaSAuthPolicy');
    stubClipboard('copiedYAML');
    viewAuthPolicyPage.findYAMLCodeEditor().copyToClipboard().should('exist').click();
    getClipboardContent('copiedYAML').then((copied: string[]) => {
      expect(copied).to.have.length.at.least(1);
      const yamlContent = copied[0];
      expect(yamlContent).to.include('apiVersion: maas.opendatahub.io/v1alpha1');
      expect(yamlContent).to.include('kind: MaaSAuthPolicy');
    });

    stubDownload('downloadedYAML');
    viewAuthPolicyPage.findYAMLCodeEditor().download().should('exist').click();
    getDownloadedContent('downloadedYAML').then((downloads: CapturedDownload[]) => {
      expect(downloads).to.have.length.at.least(1);
      expect(downloads[0].fileName).to.include('premium-team-policy');
      expect(downloads[0].content).to.include('apiVersion: maas.opendatahub.io/v1alpha1');
      expect(downloads[0].content).to.include('kind: MaaSAuthPolicy');
    });
  });
});
