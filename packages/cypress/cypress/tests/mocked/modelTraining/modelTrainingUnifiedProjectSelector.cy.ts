/* eslint-disable camelcase */
import {
  initIntercepts,
  mockAllProjectsRayJobs,
  mockAllProjectsTrainJobs,
  mockRayJobs,
  mockTrainJobs,
  otherProjectName,
  projectDisplayName,
  projectName,
} from './modelTrainingTestUtils';
import { asClusterAdminUser, asProjectEditUser } from '../../../utils/mockUsers';
import { modelTrainingGlobal } from '../../../pages/modelTraining';

const switchToOtherProjectWithMastheadSelector = () => {
  initIntercepts({ allProjects: true });
  modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=true']);
  modelTrainingGlobal.findTrainingJobTable().should('contain.text', mockTrainJobs[0].metadata.name);

  modelTrainingGlobal.selectWorkingProject(otherProjectName);

  cy.location('pathname').should('eq', `/develop-train/training-jobs/${otherProjectName}`);
  modelTrainingGlobal
    .findTrainingJobTable()
    .should('contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '')
    .and('contain.text', mockAllProjectsRayJobs.at(-1)?.metadata.name ?? '')
    .and('not.contain.text', mockTrainJobs[0].metadata.name)
    .and('not.contain.text', mockRayJobs[0].metadata.name);
  modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
  cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
  cy.get('@allProjectsRayJobs.all').should('have.length', 0);
};

describe('Model Training unified project selector', () => {
  beforeEach(() => {
    asClusterAdminUser();
  });

  it('should keep an admin on the selected project when the flag is enabled', () => {
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=true']);
    cy.testA11y();

    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name)
      .and('contain.text', mockRayJobs[0].metadata.name)
      .and('not.contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '')
      .and('not.contain.text', mockAllProjectsRayJobs.at(-1)?.metadata.name ?? '');
    modelTrainingGlobal.findViewAcrossAllProjectsLink().should('not.exist');
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
    cy.get('@allProjectsRayJobs.all').should('have.length', 0);
  });

  it('should redirect a legacy allProjects URL to the selected project for an admin', () => {
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=true']);
    modelTrainingGlobal.findTrainingJobTable().should('be.visible');

    cy.visitWithLogin(
      '/develop-train/training-jobs?allProjects=true&devFeatureFlags=unifiedProjectSelector=true',
    );

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    cy.location('search').should('not.contain', 'allProjects');
    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name)
      .and('not.contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '');
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
    cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
    cy.get('@allProjectsRayJobs.all').should('have.length', 0);
  });

  it('should redirect a legacy allProjects URL to the selected project for a non-admin', () => {
    asProjectEditUser({ projects: [projectName] });
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=true']);
    modelTrainingGlobal.findTrainingJobTable().should('be.visible');

    cy.visitWithLogin(
      '/develop-train/training-jobs?allProjects=true&devFeatureFlags=unifiedProjectSelector=true',
    );

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
    cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
    cy.get('@allProjectsRayJobs.all').should('have.length', 0);
  });

  it('should switch an admin to another project with the masthead selector', () => {
    switchToOtherProjectWithMastheadSelector();
  });

  it('should switch a non-admin to another project with the masthead selector', () => {
    asProjectEditUser({ projects: [projectName, otherProjectName] });
    switchToOtherProjectWithMastheadSelector();
  });

  it('should preserve the legacy project selector when the flag is disabled', () => {
    initIntercepts();
    modelTrainingGlobal.visit(projectName);

    modelTrainingGlobal.findProjectSelectorToggle().should('be.visible');
    modelTrainingGlobal.findViewAcrossAllProjectsLink().should('not.exist');
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
  });

  it('should fall back to the normal selector when the unified selector flag is disabled', () => {
    initIntercepts();
    modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=false']);

    modelTrainingGlobal.findProjectSelectorToggle().should('be.visible').click();
    modelTrainingGlobal.findProjectMenuItem(projectDisplayName).should('be.visible');
    modelTrainingGlobal.findViewAcrossAllProjectsLink().should('not.exist');
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
  });

  it('should keep a non-admin on the selected project when the flag is enabled', () => {
    asProjectEditUser({ projects: [projectName] });
    initIntercepts({ allProjects: true });

    modelTrainingGlobal.visit(projectName, false, ['unifiedProjectSelector=true']);

    modelTrainingGlobal.findProjectSelectorToggle().should('not.exist');
    modelTrainingGlobal.findViewAcrossAllProjectsLink().should('not.exist');
    modelTrainingGlobal.findAllProjectsBanner().should('not.exist');
    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
  });
});
