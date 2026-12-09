import { mockDocs } from '@odh-dashboard/internal/__mocks__/mockDocs';
import { mockComponents } from '@odh-dashboard/internal/__mocks__/mockComponents';
import { mockQuickStarts } from '@odh-dashboard/internal/__mocks__/mockQuickStarts';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockServingRuntimeTemplateK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import { notebookImageSettings } from '../../../pages/notebookImageSettings';
import { asProductAdminUser, asProjectEditUser } from '../../../utils/mockUsers';
import { homePage } from '../../../pages/home/home';
import { verifyRelativeURL } from '../../../utils/url';
import { ProjectModel, TemplateModel } from '../../../utils/models';

const customServingRuntimesIntercept = (): void => {
  cy.interceptK8sList(
    TemplateModel,
    mockK8sResourceList([mockServingRuntimeTemplateK8sResource({ name: 'template-1' })]),
  );
  cy.interceptK8sList(ProjectModel, mockK8sResourceList([mockProjectK8sResource({})]));
  cy.interceptOdh(
    'GET /api/templates/:namespace',
    { path: { namespace: 'opendatahub' } },
    mockK8sResourceList([mockServingRuntimeTemplateK8sResource({ name: 'template-1' })]),
  );
};

describe('Home page Admin section', () => {
  beforeEach(() => {
    cy.interceptOdh('GET /api/docs', mockDocs());
    cy.interceptOdh('GET /api/components', null, mockComponents());
    cy.interceptOdh('GET /api/quickstarts', mockQuickStarts());
  });
  it('should show the admin section for admins', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts();
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findNotebookImageCard().should('be.visible');
    homeAdminSection.findServingRuntimeCard().should('be.visible');
    homeAdminSection.findClusterSettingCard().should('be.visible');
    homeAdminSection.findUserManagementCard().should('be.visible');
  });

  it('should hide the admin section for non-admin users', () => {
    asProjectEditUser();
    homePage.initHomeIntercepts();
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().should('not.exist');
  });

  it('the enable your team card should opt into the glass surface', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts();
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findSectionCard().should('have.class', 'pf-m-glass');
  });

  it('should hide notebook images card when not available', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts({ disableBYONImageStream: true });
    homePage.visit();

    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.findNotebookImageCard().should('not.exist');
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findServingRuntimeCard().should('be.visible');
    homeAdminSection.findClusterSettingCard().should('be.visible');
    homeAdminSection.findUserManagementCard().should('be.visible');
  });

  it('should hide serving runtimes card when not available', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts({ disableCustomServingRuntimes: true });
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findNotebookImageCard().should('be.visible');
    homeAdminSection.findServingRuntimeCard().should('not.exist');
    homeAdminSection.findClusterSettingCard().should('be.visible');
    homeAdminSection.findUserManagementCard().should('be.visible');
  });

  it('should hide cluster settings card when not available', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts({ disableClusterManager: true });
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findNotebookImageCard().should('be.visible');
    homeAdminSection.findServingRuntimeCard().should('be.visible');
    homeAdminSection.findClusterSettingCard().should('not.exist');
    homeAdminSection.findUserManagementCard().should('be.visible');
  });

  it('should hide user management card when not available', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts({ disableUserManagement: true });
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().scrollIntoView();
    homeAdminSection.findNotebookImageCard().should('be.visible');
    homeAdminSection.findServingRuntimeCard().should('be.visible');
    homeAdminSection.findClusterSettingCard().should('be.visible');
    homeAdminSection.findUserManagementCard().should('not.exist');
  });

  it('should hide the admin section if all cards are hidden', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts({
      disableBYONImageStream: true,
      disableCustomServingRuntimes: true,
      disableClusterManager: true,
      disableUserManagement: true,
    });

    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.find().should('not.exist');
  });

  it('should navigate to the correct section when the title is clicked', () => {
    asProductAdminUser();
    homePage.initHomeIntercepts();
    customServingRuntimesIntercept();
    homePage.visit();
    const homeAdminSection = homePage.getHomeAdminSection();
    homeAdminSection.findNotebookImageButton().click();
    verifyRelativeURL('/settings/environment-setup/workbench-images');

    // Verify the Settings nav menu is now expanded
    notebookImageSettings.findNavItem().should('be.visible');

    homePage.returnToHome();
    homeAdminSection.findServingRuntimeButton().click();
    verifyRelativeURL(
      '/settings/model-resources-operations/model-deployment-settings/serving-runtime-templates',
    );
    homePage.returnToHome();
    homeAdminSection.findClusterSettingButton().click();
    homePage.findAppPageTitle().should('have.text', 'General settings');
    homePage.returnToHome();
    homeAdminSection.findUserManagementButton().click();
    verifyRelativeURL('/settings/user-management');
  });
});
