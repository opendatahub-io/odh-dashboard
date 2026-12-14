import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { asProjectAdminUser } from '../../../utils/mockUsers';
import {
  ProjectModel,
  ProjectRequestModel,
  SelfSubjectAccessReviewModel,
} from '../../../utils/models';
import { createProjectModal } from '../../../pages/projects';
import { appChrome } from '../../../pages/appChrome';
import { toastNotifications } from '../../../pages/components/ToastNotifications';

describe('Masthead project creation', () => {
  it('should close the dialog and show the first created project in the masthead', () => {
    asProjectAdminUser({ projects: [], isSelfProvisioner: true });
    const project = mockProjectK8sResource({});
    cy.interceptK8sList(ProjectModel, mockK8sResourceList([]));
    cy.interceptK8s(
      'POST',
      SelfSubjectAccessReviewModel,
      mockSelfSubjectAccessReview({ allowed: true }),
    );
    cy.interceptK8s('POST', ProjectRequestModel, project).as('createProjectRequest');
    cy.interceptOdh(
      'GET /api/namespaces/:namespace/:context',
      { path: { namespace: 'test-project', context: '0' } },
      { applied: true },
    );

    cy.visitWithLogin('/projects?devFeatureFlags=unifiedProjectSelector=true');
    appChrome.findMainContent().should('be.visible');
    cy.testA11y();
    appChrome.findWorkingProjectSelector().should('contain.text', 'No projects').click();
    appChrome.findProjectSelectorDialog().testA11y();
    appChrome.findCreateProjectButton().click();
    createProjectModal.shouldBeOpen();
    createProjectModal.k8sNameDescription.findDisplayNameInput().type('Test Project');
    createProjectModal.findSubmitButton().click();
    cy.wait('@createProjectRequest');
    cy.wsK8s('ADDED', ProjectModel, project);

    appChrome.findWorkingProjectSelector().should('contain.text', 'Project: Test Project');
    createProjectModal.shouldBeOpen(false);
    toastNotifications
      .findToastNotificationList()
      .should('not.contain.text', 'Working project updated');
    toastNotifications.findToastNotification(0).should('contain.text', 'Project created');
    toastNotifications.findToastNotification(1).should('not.exist');
    appChrome.findProjectSelectorDialog().should('not.exist');
    cy.location('pathname').should('eq', '/projects');
    cy.testA11y();
  });
});
