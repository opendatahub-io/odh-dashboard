import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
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
import { ProjectModel } from '../../../utils/models';

const switchToOtherProjectWithMastheadSelector = () => {
  initIntercepts({ allProjects: true });
  modelTrainingGlobal.visit(projectName, false);
  modelTrainingGlobal.findTrainingJobTable().should('contain.text', mockTrainJobs[0].metadata.name);

  modelTrainingGlobal.selectWorkingProject(otherProjectName);

  cy.location('pathname').should('eq', `/develop-train/training-jobs/${otherProjectName}`);
  modelTrainingGlobal
    .findTrainingJobTable()
    .should('contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '')
    .and('contain.text', mockAllProjectsRayJobs.at(-1)?.metadata.name ?? '')
    .and('not.contain.text', mockTrainJobs[0].metadata.name)
    .and('not.contain.text', mockRayJobs[0].metadata.name);
  cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
  cy.get('@allProjectsRayJobs.all').should('have.length', 0);
};

describe('Model Training unified project selector', () => {
  beforeEach(() => {
    asClusterAdminUser();
  });

  it('should keep an admin on the selected project', () => {
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false);
    cy.testA11y();

    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name)
      .and('contain.text', mockRayJobs[0].metadata.name)
      .and('not.contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '')
      .and('not.contain.text', mockAllProjectsRayJobs.at(-1)?.metadata.name ?? '');
    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
    cy.get('@allProjectsRayJobs.all').should('have.length', 0);
  });

  it('should redirect a legacy allProjects URL to the selected project for an admin', () => {
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false);
    modelTrainingGlobal.findTrainingJobTable().should('be.visible');

    cy.visitWithLogin('/develop-train/training-jobs?allProjects=true');

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    cy.location('search').should('not.contain', 'allProjects');
    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name)
      .and('not.contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '');
    cy.get('@allProjectsTrainJobs.all').should('have.length', 0);
    cy.get('@allProjectsRayJobs.all').should('have.length', 0);
  });

  it('should redirect a legacy allProjects URL to the selected project for a non-admin', () => {
    asProjectEditUser({ projects: [projectName] });
    initIntercepts({ allProjects: true });
    modelTrainingGlobal.visit(projectName, false);
    modelTrainingGlobal.findTrainingJobTable().should('be.visible');

    cy.visitWithLogin('/develop-train/training-jobs?allProjects=true');

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name)
      .and('not.contain.text', mockAllProjectsTrainJobs.at(-1)?.metadata.name ?? '');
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

  it('keeps the training jobs visible when selecting the already active project', () => {
    initIntercepts();
    modelTrainingGlobal.visit(projectName, false);
    modelTrainingGlobal.findWorkingProjectSelector().should('contain.text', projectDisplayName);

    modelTrainingGlobal.selectProject(projectName);

    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name);
  });

  it('uses the project in the URL instead of the saved working project', () => {
    initIntercepts();

    cy.visit(`/develop-train/training-jobs/${projectName}`, {
      onBeforeLoad: (win) => {
        win.localStorage.setItem('mod-arch.namespace.lastUsed', JSON.stringify(otherProjectName));
      },
    });

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${projectName}`);
    modelTrainingGlobal.findWorkingProjectSelector().should('contain.text', projectDisplayName);
    modelTrainingGlobal
      .findTrainingJobTable()
      .should('contain.text', mockTrainJobs[0].metadata.name);
  });

  it('shows a project not found message when a regular user cannot access the URL project', () => {
    asProjectEditUser({ projects: [projectName] });
    initIntercepts();
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([
        mockProjectK8sResource({ k8sName: projectName, displayName: projectDisplayName }),
      ]),
    );

    modelTrainingGlobal.visit(otherProjectName, false);

    cy.location('pathname').should('eq', `/develop-train/training-jobs/${otherProjectName}`);
    modelTrainingGlobal
      .findEmptyState()
      .should('be.visible')
      .and('contain.text', 'Project not found')
      .and('contain.text', `Project ${otherProjectName} was not found.`);
    modelTrainingGlobal.findTrainingJobTable().should('not.exist');
  });
});
