import { mockAssetResponse } from '@odh-dashboard/data-registry/__mocks__/mockAssetResponse';
import { mockRhaiConnection } from '@odh-dashboard/data-registry/__mocks__/mockConnection';
import { mockNamespace } from '@odh-dashboard/data-registry/__mocks__/mockNamespace';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { appChrome } from '../../../pages/appChrome';
import dataRegistryPage from '../../../pages/dataRegistry/dataRegistryPage';
import { ProjectModel } from '../../../utils/models';
import { asClusterAdminUser } from '../../../utils/mockUsers';

const BROWSE_PATH = '/ai-hub/data/browse';
const API = '/data-registry/api/v1';
const PROJECT_A = 'registry-project-a';
const PROJECT_B = 'registry-project-b';

const projectData = (name: string, displayName: string) => {
  const collection = `${name}-collection`;
  const label = `${name}-label`;
  return {
    name,
    displayName,
    collection,
    label,
    asset: mockAssetResponse({ name: `${name}-asset`, collection, labels: [label] }),
    connection: mockRhaiConnection({ name: `${displayName} connection` }),
  };
};

const firstProject = projectData(PROJECT_A, 'Registry Project A');
const secondProject = projectData(PROJECT_B, 'Registry Project B');

const interceptProjectData = ({
  name,
  collection,
  label,
  asset,
  connection,
}: typeof firstProject) => {
  const namespacePath = `${API}/${name}/namespaces`;
  const tablePath = `${namespacePath}/${collection}/generic-tables`;
  cy.intercept('GET', namespacePath, { body: { namespaces: [[collection]] } });
  cy.intercept('GET', `${namespacePath}/${collection}`, {
    body: { namespace: [collection], properties: {} },
  });
  cy.intercept('GET', tablePath, { body: { assets: [asset] } });
  cy.intercept('GET', `${tablePath}/${asset.name}`, { body: asset });
  cy.intercept('GET', `${namespacePath}/${collection}/volumes`, { body: { volumes: [] } });
  cy.intercept('GET', `${API}/${name}/labels`, { body: { labels: [label] } });
  cy.intercept('GET', `${API}/connections/${name}`, { body: { data: [connection] } });
};

const visitBrowse = (project = PROJECT_A) => cy.visitWithLogin(`${BROWSE_PATH}?project=${project}`);

const expectBrowseProject = ({ name, displayName, asset }: typeof firstProject) => {
  cy.location('pathname').should('eq', BROWSE_PATH);
  cy.location('search').should('eq', `?project=${name}`);
  appChrome.findWorkingProjectSelector().should('contain.text', displayName);
  dataRegistryPage.findAssetLink(asset.name).should('be.visible');
};

describe('Data Registry unified project selector', () => {
  beforeEach(() => {
    asClusterAdminUser();
    cy.interceptOdh('GET /api/config', mockDashboardConfig({ dataRegistry: true }));
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.DATA_REGISTRY]: { managementState: 'Managed' },
        },
      }),
    );
    const projects = [firstProject, secondProject];
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList(
        projects.map(({ name, displayName }) =>
          mockProjectK8sResource({ k8sName: name, displayName }),
        ),
      ),
    );
    cy.intercept('GET', `${API}/namespaces`, {
      body: { data: projects.map(({ name }) => mockNamespace({ name })) },
    });
    cy.intercept('GET', `${API}/registry-access*`, {
      body: { data: { create: true, patch: true, delete: true } },
    });
    projects.forEach(interceptProjectData);
  });

  it('should select the project from the project query parameter', () => {
    visitBrowse(PROJECT_B);
    expectBrowseProject(secondProject);
    dataRegistryPage.findAssetLink(firstProject.asset.name).should('not.exist');
  });

  it('should update the route and replace the table state when switching in the masthead', () => {
    visitBrowse();
    expectBrowseProject(firstProject);
    dataRegistryPage.findProjectSelector().should('not.exist');
    dataRegistryPage.findRegistryTable().testA11y();
    dataRegistryPage.findAssetSearchInput().type(firstProject.asset.name);

    appChrome.selectWorkingProject(PROJECT_B);

    expectBrowseProject(secondProject);
    dataRegistryPage.findAssetSearchInput().should('have.value', '');
    dataRegistryPage
      .findRegistryTable()
      .should('not.contain.text', firstProject.asset.name)
      .and('contain.text', secondProject.connection.name)
      .and('not.contain.text', firstProject.connection.name);
    dataRegistryPage.openManageCollections();
    dataRegistryPage
      .findCollectionsTable()
      .should('contain.text', secondProject.collection)
      .and('not.contain.text', firstProject.collection);
    dataRegistryPage.closeManageCollections();

    dataRegistryPage.openManageLabels();
    dataRegistryPage
      .findManageLabelsModal()
      .should('contain.text', secondProject.label)
      .and('not.contain.text', firstProject.label);

    cy.reload();
    expectBrowseProject(secondProject);
  });

  it('should leave asset details on a project switch and follow browser history without the draft', () => {
    visitBrowse();
    expectBrowseProject(firstProject);
    dataRegistryPage.openAsset(firstProject.asset.name);
    dataRegistryPage.shouldHaveAssetDetailUrl(
      PROJECT_A,
      firstProject.collection,
      firstProject.asset.name,
    );
    dataRegistryPage.findAssetDescription().should('be.visible');

    appChrome.selectWorkingProject(PROJECT_B);
    expectBrowseProject(secondProject);
    dataRegistryPage.findRegisterDataButton().click();
    dataRegistryPage.findDataNameInput().type('unsaved asset');

    cy.go('back');
    expectBrowseProject(firstProject);
    dataRegistryPage.findRegisterDataModal().should('not.exist');

    cy.go('forward');
    expectBrowseProject(secondProject);
    dataRegistryPage.findRegisterDataModal().should('not.exist');
    dataRegistryPage.findRegisterDataButton().click();
    dataRegistryPage.findDataNameInput().should('have.value', '');
  });
});
