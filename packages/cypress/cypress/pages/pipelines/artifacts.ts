import type {
  ArtifactKF,
  ListArtifactsResponseKF,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { Contextual } from '../components/Contextual';

class ArtifactsGlobal {
  visit(projectName: string) {
    cy.visitWithLogin(`/develop-train/pipelines/artifacts/${projectName}`);
    this.wait();
  }

  private wait() {
    cy.findByTestId('app-page-title').contains('Artifacts');
    cy.testA11y();
  }

  findEmptyState() {
    return cy.findByTestId('empty-state-title');
  }

  findTableToolbar() {
    return cy.findByTestId('artifacts-table-toolbar');
  }

  selectFilterByName(name: string) {
    cy.findByTestId('filter-toolbar-dropdown').findDropdownItem(name).click();
  }

  findFilterField() {
    return cy.findByTestId('filter-toolbar-text-field');
  }

  findFilterFieldInput() {
    return this.findFilterField().find('input');
  }

  selectFilterType(type: string) {
    cy.findByTestId('artifact-type-filter-select').findByTestId(type).click();
  }
}

class ArtifactsTable {
  find() {
    return cy.findByTestId('artifacts-list-table');
  }

  findRows() {
    return this.find().find('tbody tr');
  }

  getRowByName(name: string) {
    return new ArtifactsTableRow(() =>
      this.find().find(`[data-label="Artifact"]`).contains(name).parents('tr'),
    );
  }

  findEmptyState() {
    return cy.findByTestId('artifacts-list-empty-state');
  }

  mockListArtifactResources(
    projectName: string,
    response: ListArtifactsResponseKF,
    times?: number,
  ) {
    return cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/artifacts',
      { path: { namespace: projectName, serviceName: 'dspa' }, times },
      response,
    );
  }
}

class ArtifactsTableRow extends Contextual<HTMLTableRowElement> {
  findName() {
    return this.find().find(`[data-label=Artifact]`);
  }

  findType() {
    return this.find().find(`[data-label=Type]`);
  }

  findId() {
    return this.find().find(`[data-label=ID]`);
  }

  findUri() {
    return this.find().find(`[data-label=URI]`);
  }

  findCreated() {
    return this.find().find(`[data-label=Created]`);
  }

  findLabel() {
    return this.find().findByTestId('model-registered-label');
  }
}

class ArtifactDetails {
  visit(projectName: string, artifactName: string, artifactId: string) {
    cy.visitWithLogin(`/develop-train/pipelines/artifacts/${projectName}/${artifactId}`);
    this.wait(artifactName);
  }

  private wait(pageTitle: string) {
    cy.findByTestId('app-page-title').contains(pageTitle);
    cy.testA11y();
  }

  findProjectNavigatorLink() {
    return cy.findByTestId('project-navigator-link-in-breadcrumb');
  }

  shouldFailToLoadRun() {
    cy.findByTestId('error-icon').should('exist');
    return this;
  }

  findDatasetItemByLabel(label: string) {
    return cy.findByTestId(`dataset-description-list-${label}`);
  }

  findMetadataSection() {
    return cy.findByTestId('artifact-metadata-section');
  }

  findRegisteredModelSection() {
    return cy.findByTestId('registered-model-details');
  }

  findModelVersionLink() {
    return cy.findByTestId('model-version-link').invoke('attr', 'href');
  }

  mockGetArtifactResource(projectName: string, artifactId: string, response: ArtifactKF) {
    return cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/artifacts/:artifactId',
      { path: { namespace: projectName, serviceName: 'dspa', artifactId } },
      response,
    );
  }
}

export const artifactsGlobal = new ArtifactsGlobal();
export const artifactsTable = new ArtifactsTable();
export const artifactDetails = new ArtifactDetails();
