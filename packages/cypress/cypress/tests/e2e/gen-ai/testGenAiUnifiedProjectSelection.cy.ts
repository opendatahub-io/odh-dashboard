import { HTPASSWD_CLUSTER_ADMIN_USER } from '../../../utils/e2eUsers';
import { createCleanProject } from '../../../utils/projectChecker';
import { generateTestUUID } from '../../../utils/uuidGenerator';
import { retryableBefore } from '../../../utils/retryableHooks';
import {
  deleteOpenShiftProject,
  waitForUserProjectAccess,
} from '../../../utils/oc_commands/project';
import { appChrome } from '../../../pages/appChrome';
import { genAiPlayground } from '../../../pages/genAiPlayground';

describe('Gen AI Studio unified project selection', { testIsolation: false }, () => {
  const projectA = `gen-ai-ups-a-${generateTestUUID()}`;
  const projectB = `gen-ai-ups-b-${generateTestUUID()}`;

  retryableBefore(() => {
    cy.step('Create two isolated projects');
    createCleanProject(projectA);
    createCleanProject(projectB);
    waitForUserProjectAccess(projectA, HTPASSWD_CLUSTER_ADMIN_USER.USERNAME);
    waitForUserProjectAccess(projectB, HTPASSWD_CLUSTER_ADMIN_USER.USERNAME);
    cy.step('Log in as cluster admin');
    cy.visitWithLogin('/', HTPASSWD_CLUSTER_ADMIN_USER);
  });

  after(() => {
    deleteOpenShiftProject(projectA, { wait: false, ignoreNotFound: true });
    deleteOpenShiftProject(projectB, { wait: false, ignoreNotFound: true });
  });

  it(
    'renders AI asset endpoints without the page-level project selector',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      cy.step('Open AI asset endpoints for project A');
      genAiPlayground.navigateToAssets(projectA);
      genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');
      genAiPlayground.findAssetsContent().should('be.visible');
      appChrome.findWorkingProjectSelector().should('contain.text', projectA);
      genAiPlayground.findPageLevelProjectSelector().should('not.exist');
    },
  );

  it(
    'renders the playground without the page-level project selector',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      cy.step('Open the playground for project A');
      genAiPlayground.navigate(projectA);
      genAiPlayground.findPageTitle().should('contain.text', 'Playground');
      genAiPlayground.findPlaygroundContent().should('be.visible');
      appChrome.findWorkingProjectSelector().should('contain.text', projectA);
      genAiPlayground.findPageLevelProjectSelector().should('not.exist');
    },
  );

  it(
    'updates the AI asset endpoints route when the masthead project changes',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      cy.step('Open AI asset endpoints for project A');
      genAiPlayground.navigateToAssets(projectA);
      appChrome.findWorkingProjectSelector().should('contain.text', projectA);

      cy.step('Switch the working project to B from the masthead');
      appChrome.selectWorkingProject(projectB);
      appChrome.findWorkingProjectSelector().should('contain.text', projectB);
      cy.location('pathname').should('eq', `/gen-ai-studio/assets/${projectB}`);
      genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');
    },
  );

  it(
    'updates the playground route when the masthead project changes',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      cy.step('Open the playground for project A');
      genAiPlayground.navigate(projectA);
      genAiPlayground.findPageTitle().should('contain.text', 'Playground');

      cy.step('Switch the working project to B from the masthead');
      appChrome.selectWorkingProject(projectB);
      appChrome.findWorkingProjectSelector().should('contain.text', projectB);
      cy.location('pathname').should('eq', `/gen-ai-studio/playground/${projectB}`);
      genAiPlayground.findPlaygroundContent().should('be.visible');
    },
  );

  it('keeps the project and route after a reload', { tags: ['@GenAI', '@GenAICI'] }, () => {
    cy.step('Open AI asset endpoints for project B');
    genAiPlayground.navigateToAssets(projectB);
    genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');
    appChrome.findWorkingProjectSelector().should('contain.text', projectB);

    cy.step('Reload the page');
    cy.reload();
    cy.location('pathname').should('eq', `/gen-ai-studio/assets/${projectB}`);
    appChrome.findWorkingProjectSelector().should('contain.text', projectB);
    genAiPlayground.findAssetsContent().should('be.visible');
  });

  it('re-applies the project on browser back and forward', { tags: ['@GenAI', '@GenAICI'] }, () => {
    cy.step('Open AI asset endpoints for project A');
    genAiPlayground.navigateToAssets(projectA);
    genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');

    cy.step('Navigate to the playground through the sidebar');
    appChrome.findNavItem({ name: 'Playground', rootSection: 'Gen AI studio' }).click();
    cy.location('pathname').should('eq', `/gen-ai-studio/playground/${projectA}`);
    genAiPlayground.findPageTitle().should('contain.text', 'Playground');

    cy.step('Switch the working project to B from the masthead');
    appChrome.selectWorkingProject(projectB);
    cy.location('pathname').should('eq', `/gen-ai-studio/playground/${projectB}`);

    cy.step('Go back to AI asset endpoints for project A');
    cy.go('back');
    cy.location('pathname').should('eq', `/gen-ai-studio/assets/${projectA}`);
    appChrome.findWorkingProjectSelector().should('contain.text', projectA);
    genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');

    cy.step('Go forward to the playground for project B');
    cy.go('forward');
    cy.location('pathname').should('eq', `/gen-ai-studio/playground/${projectB}`);
    appChrome.findWorkingProjectSelector().should('contain.text', projectB);
    genAiPlayground.findPageTitle().should('contain.text', 'Playground');
  });

  it(
    'lets the project in the URL win over the persisted working project',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      cy.step('Open AI asset endpoints for project A');
      genAiPlayground.navigateToAssets(projectA);

      cy.step('Switch the working project to B from the masthead');
      appChrome.selectWorkingProject(projectB);
      appChrome.findWorkingProjectSelector().should('contain.text', projectB);

      cy.step('Open AI asset endpoints for project A by URL');
      genAiPlayground.navigateToAssets(projectA);
      genAiPlayground.findPageTitle().should('contain.text', 'AI asset endpoints');
      appChrome.findWorkingProjectSelector().should('contain.text', projectA);
      cy.location('pathname').should('eq', `/gen-ai-studio/assets/${projectA}`);
    },
  );

  it(
    'shows the recovery selector when the URL project does not exist',
    { tags: ['@GenAI', '@GenAICI'] },
    () => {
      const missingProject = `gen-ai-ups-missing-${generateTestUUID()}`;

      cy.step('Open AI asset endpoints for a project that does not exist');
      genAiPlayground.navigateToAssets(missingProject);
      genAiPlayground.findProjectNotFoundTitle().should('be.visible');
      genAiPlayground.findPageLevelProjectSelector().should('be.visible');
    },
  );
});
