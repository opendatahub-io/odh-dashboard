import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { appChrome } from '../../../pages/appChrome';
import { mlflowFederatedExperiments } from '../../../pages/mlflowFederatedExperiments';
import { interceptMlflowStatus } from '../../../utils/mlflowUtils';
import { asProductAdminUser } from '../../../utils/mockUsers';
import { ProjectModel } from '../../../utils/models';

const PROJECT_A = 'test-project-a';
const PROJECT_B = 'test-project-b';
const EXPERIMENTS_PATH = '/_bff/mlflow/api/v1/experiments';

describe('Federated MLflow experiments working project', () => {
  it('should display the working project read-only and load experiments after a masthead switch', () => {
    asProductAdminUser();
    cy.interceptOdh('GET /api/config', mockDashboardConfig({}));
    interceptMlflowStatus();
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([
        mockProjectK8sResource({ k8sName: PROJECT_A, displayName: 'Project A' }),
        mockProjectK8sResource({ k8sName: PROJECT_B, displayName: 'Project B' }),
      ]),
    );

    cy.intercept(
      { method: 'GET', pathname: EXPERIMENTS_PATH, query: { workspace: PROJECT_A } },
      { body: { data: { experiments: [{ id: '1', name: 'Experiment A' }] } } },
    ).as('getProjectAExperiments');
    cy.intercept(
      { method: 'GET', pathname: EXPERIMENTS_PATH, query: { workspace: PROJECT_B } },
      { body: { data: { experiments: [{ id: '2', name: 'Experiment B' }] } } },
    ).as('getProjectBExperiments');

    mlflowFederatedExperiments.visit();

    appChrome.findWorkingProjectSelector().should('contain.text', 'Project: Project A');
    mlflowFederatedExperiments
      .findWorkingProject()
      .should('be.visible')
      .and('have.text', 'Project A');
    mlflowFederatedExperiments.findProjectSelector().should('not.exist');
    mlflowFederatedExperiments.shouldHaveWorkspace(PROJECT_A);
    cy.wait('@getProjectAExperiments');
    mlflowFederatedExperiments.findWorkingProject().testA11y();

    mlflowFederatedExperiments.findExperimentSelector().click();
    mlflowFederatedExperiments.findExperimentMenu().should('contain.text', 'Experiment A');
    mlflowFederatedExperiments.findExperimentSelector().click();

    appChrome.selectWorkingProject(PROJECT_B);

    appChrome.findWorkingProjectSelector().should('contain.text', 'Project: Project B');
    mlflowFederatedExperiments.findWorkingProject().should('have.text', 'Project B');
    mlflowFederatedExperiments.shouldHaveWorkspace(PROJECT_B);
    cy.wait('@getProjectBExperiments');

    mlflowFederatedExperiments.findExperimentSelector().click();
    mlflowFederatedExperiments
      .findExperimentMenu()
      .should('contain.text', 'Experiment B')
      .and('not.contain.text', 'Experiment A');
  });
});
