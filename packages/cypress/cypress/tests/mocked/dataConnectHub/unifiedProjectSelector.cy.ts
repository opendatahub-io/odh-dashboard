/* eslint-disable camelcase */
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDchConnection, mockDchConnectionType } from '../../../__mocks__/dataConnectHub';
import { appChrome } from '../../../pages/appChrome';
import { dataConnectHubConnectionsPage as connectionsPage } from '../../../pages/dataConnectHub/connectionsPage';
import { asProjectAdminUser } from '../../../utils/mockUsers';
import { ProjectModel } from '../../../utils/models';

const firstProject = 'dch-project-one';
const secondProject = 'dch-project-two';
const connectionTypeId = mockDchConnectionType(firstProject).metadata.id;

const expectProject = (namespace: string) => {
  cy.location('search').should((search) => {
    expect(new URLSearchParams(search).get('project')).to.equal(namespace);
  });
  appChrome.findWorkingProjectSelector().should('contain.text', namespace);
};

describe('Data Connect Hub unified project selection', () => {
  beforeEach(() => {
    asProjectAdminUser();
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList(
        [firstProject, secondProject].map((namespace) =>
          mockProjectK8sResource({ k8sName: namespace, displayName: namespace }),
        ),
      ),
    );
    // No BFF or cluster is used: unhandled module API calls must not reach a real service.
    cy.intercept({ pathname: '/data-connect-hub/api/**' }, { statusCode: 404 });
    cy.intercept('GET', '/data-connect-hub/api/v1/namespaces', {
      data: [firstProject, secondProject].map((name) => ({ name, displayName: name })),
    });
    cy.intercept('POST', '/data-connect-hub/api/v1/namespaces/access', {
      data: [firstProject, secondProject].map((name) => ({ name, displayName: name })),
    });
    [firstProject, secondProject].forEach((namespace) => {
      const connection = mockDchConnection(namespace);
      const connectionType = mockDchConnectionType(namespace);
      const otherConnectionType = mockDchConnectionType(namespace, {
        metadata: { ...connectionType.metadata, id: '550e8400-e29b-41d4-a716-446655440004' },
        resource: { ...connectionType.resource, name: 'URI', provider: 'uri' },
      });
      cy.intercept(
        { method: 'GET', pathname: '/data-connect-hub/api/v1/connections', query: { namespace } },
        { data: [connection] },
      ).as(`${namespace}-connections`);
      cy.intercept(
        {
          method: 'GET',
          pathname: `/data-connect-hub/api/v1/connections/${connection.metadata.id}`,
          query: { namespace },
        },
        { data: connection },
      );
      cy.intercept(
        {
          method: 'GET',
          pathname: '/data-connect-hub/api/v1/connection-types',
          query: { namespace },
        },
        { data: [connectionType, otherConnectionType] },
      ).as(`${namespace}-types`);
      cy.intercept(
        {
          method: 'GET',
          pathname: `/data-connect-hub/api/v1/connection-types/${connectionTypeId}`,
          query: { namespace },
        },
        { data: connectionType },
      );
    });
    cy.intercept('GET', '/data-connect-hub/api/v1/connection-name-availability*', {
      data: { available: true, conflicts_with: [] },
    });
  });

  it('should honor query deep links over a saved project and hide the page selector', () => {
    cy.visit(
      `/ai-hub/connections/connections?project=${secondProject}&devFeatureFlags=dataConnectHub=true`,
      {
        onBeforeLoad: (win) => {
          win.localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify(firstProject));
        },
      },
    );
    cy.wait(`@${secondProject}-connections`);
    expectProject(secondProject);
    connectionsPage.findProjectSelect().should('not.exist');
    connectionsPage.findConnectionsTable().should('contain.text', `${secondProject} warehouse`);
    cy.testA11y();

    connectionsPage.findTab('connection-types').click();
    connectionsPage.shouldBeOnRoute('connection-types');
    expectProject(secondProject);
    connectionsPage.findConnectionTypesGallery().should('be.visible');
    connectionsPage.findProjectSelect().should('not.exist');
  });

  it('should update the query and reset name and type filters when switching projects', () => {
    connectionsPage.visitConnections(firstProject);
    cy.wait(`@${firstProject}-connections`);
    cy.testA11y();
    connectionsPage.findConnectionNameFilter().type(firstProject);
    connectionsPage.findConnectionTypeFilterToggle().click();
    connectionsPage.findConnectionTypeFilterOption(connectionTypeId).click();
    connectionsPage.findConnectionTypeFilterToggle().click();
    connectionsPage.findConnectionTypeFilterLabels().should('contain.text', 'PostgreSQL');

    connectionsPage.selectWorkingProject(secondProject);
    cy.wait(`@${secondProject}-connections`);
    connectionsPage.shouldBeOnRoute('connections');
    expectProject(secondProject);
    connectionsPage.findConnectionNameFilter().should('have.value', '');
    connectionsPage.findConnectionTypeFilterLabels().should('not.exist');
    connectionsPage
      .findConnectionsTable()
      .should('contain.text', `${secondProject} warehouse`)
      .and('not.contain.text', `${firstProject} warehouse`);
  });

  it('should clear the selected connection and return from its detail route to the new project list', () => {
    connectionsPage.visitConnections(firstProject);
    connectionsPage.findConnectionLink(`${firstProject} warehouse`).click();
    connectionsPage.findConnectionDetails().should('be.visible');
    expectProject(firstProject);
    cy.testA11y();

    connectionsPage.selectWorkingProject(secondProject);
    connectionsPage.shouldBeOnRoute('connections');
    expectProject(secondProject);
    connectionsPage.findConnectionDetails().should('not.exist');
    connectionsPage
      .findConnectionsTable()
      .should('contain.text', `${secondProject} warehouse`)
      .and('not.contain.text', `${firstProject} warehouse`);
  });

  it('should keep connection type routes and wizard project selectors project-scoped', () => {
    connectionsPage.visitConnectionTypes(firstProject);
    cy.wait(`@${firstProject}-types`);
    cy.testA11y();
    connectionsPage.findConnectionTypeCard(connectionTypeId).click();
    connectionsPage.findConnectionTypeDetails().should('be.visible');
    expectProject(firstProject);
    connectionsPage
      .findConnectionTypeDetailsCreateButton()
      .should('not.have.attr', 'aria-disabled', 'true')
      .click();
    connectionsPage
      .findWizardProjectSelect()
      .should('be.visible')
      .and('contain.text', firstProject);
    connectionsPage.findWizardCancelButton().click();

    connectionsPage.selectWorkingProject(secondProject);
    connectionsPage.shouldBeOnRoute('connection-types');
    expectProject(secondProject);
    connectionsPage.findConnectionTypeDetails().should('not.exist');
    connectionsPage.findTab('connections').click();
    connectionsPage.findCreateConnectionButton().click();
    connectionsPage.selectConnectionType('PostgreSQL');
    connectionsPage.findWizardNextButton().click();
    connectionsPage
      .findWizardProjectSelect()
      .should('be.visible')
      .and('contain.text', secondProject);
  });

  it('should keep the query project and tab synchronized through reload and Back/Forward', () => {
    connectionsPage.visitConnectionTypes(firstProject);
    connectionsPage.findConnectionTypesGallery().should('be.visible');
    cy.testA11y();
    connectionsPage.findTab('connections').click();
    connectionsPage.findConnectionsTable().should('contain.text', `${firstProject} warehouse`);
    connectionsPage.selectWorkingProject(secondProject);
    connectionsPage.findConnectionsTable().should('contain.text', `${secondProject} warehouse`);
    expectProject(secondProject);

    cy.reload();
    connectionsPage.shouldBeOnRoute('connections');
    expectProject(secondProject);
    connectionsPage.findConnectionsTable().should('contain.text', `${secondProject} warehouse`);

    cy.go('back');
    // Masthead changes replace the current history entry; the preceding tab retains its project.
    connectionsPage.shouldBeOnRoute('connection-types');
    expectProject(firstProject);
    connectionsPage.findConnectionTypesGallery().should('be.visible');
    cy.go('forward');
    connectionsPage.shouldBeOnRoute('connections');
    expectProject(secondProject);
    connectionsPage.findConnectionsTable().should('contain.text', `${secondProject} warehouse`);
  });

  ['connections', 'connection type details'].forEach((entryPoint) => {
    it(`should discard the open ${entryPoint} wizard and its draft when history changes the project`, () => {
      connectionsPage.visitConnections(firstProject);
      connectionsPage.findConnectionsTable().should('be.visible');
      cy.testA11y();
      connectionsPage.findTab('connection-types').click();
      connectionsPage.findConnectionTypesGallery().should('be.visible');
      connectionsPage.selectWorkingProject(secondProject);
      expectProject(secondProject);
      if (entryPoint === 'connections') {
        connectionsPage.findTab('connections').click();
        connectionsPage.findConnectionsTable().should('contain.text', `${secondProject} warehouse`);
        connectionsPage.findCreateConnectionButton().click();
        connectionsPage.selectConnectionType('PostgreSQL');
        connectionsPage.findWizardNextButton().click();
      } else {
        connectionsPage.findConnectionTypeCard(connectionTypeId).click();
        connectionsPage
          .findConnectionTypeDetailsCreateButton()
          .should('not.have.attr', 'aria-disabled', 'true')
          .click();
      }
      connectionsPage
        .findWizardProjectSelect()
        .should('be.visible')
        .and('contain.text', secondProject);
      connectionsPage.findConnectionNameInput().type('unsaved-project-two-draft');
      connectionsPage.findConnectionDescriptionInput().type('Project two only');
      connectionsPage.findCreateConnectionTearsheet().should('be.visible');
      connectionsPage.findConnectionNameInput().should('have.value', 'unsaved-project-two-draft');

      // Browser history remains available while the tearsheet blocks masthead interaction.
      // Both entry points are two entries after the original first-project connections list.
      cy.go(-2);
      connectionsPage.shouldBeOnRoute('connections');
      expectProject(firstProject);
      connectionsPage.findCreateConnectionTearsheet().should('not.exist');
      connectionsPage
        .findConnectionsTable()
        .should('contain.text', `${firstProject} warehouse`)
        .and('not.contain.text', `${secondProject} warehouse`);
      if (entryPoint === 'connections') {
        connectionsPage.findCreateConnectionButton().click();
        connectionsPage.findWizardNextButton().should('be.disabled');
        connectionsPage.selectConnectionType('PostgreSQL');
        connectionsPage.findWizardNextButton().click();
      } else {
        connectionsPage.findTab('connection-types').click();
        connectionsPage.findConnectionTypeCard(connectionTypeId).click();
        connectionsPage
          .findConnectionTypeDetailsCreateButton()
          .should('not.have.attr', 'aria-disabled', 'true')
          .click();
      }
      connectionsPage
        .findWizardProjectSelect()
        .should('be.visible')
        .and('contain.text', firstProject);
      connectionsPage.findConnectionNameInput().should('have.value', '');
      connectionsPage.findConnectionDescriptionInput().should('have.value', '');
    });
  });
});
