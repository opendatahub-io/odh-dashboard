import { aiAssetsPage } from '~/__tests__/cypress/cypress/pages/aiAssetsPage';
import { chatbotPage } from '~/__tests__/cypress/cypress/pages/chatbotPage';
import { genAiStudioHeader } from '~/__tests__/cypress/cypress/pages/genAiStudioHeader';

// The BFF serves namespaces with a camelCase `displayName` (`models.NamespaceModel`). The shared
// namespace mocks in this harness emit `display_name` instead, which leaves the project selector
// label empty, so this spec defines the payload in the shape the API actually returns. That also
// makes the display names differ from the namespace names, so a selector showing the raw name
// instead of the label fails.
const PROJECTS = [
  { name: 'test-namespace', displayName: 'Test Namespace' },
  { name: 'team-alpha', displayName: 'Team Alpha' },
  { name: 'crimson-show', displayName: 'Crimson Show' },
];

const ASSETS_NAMESPACE = 'test-namespace';
const ASSETS_NAMESPACE_DISPLAY_NAME = 'Test Namespace';
const PLAYGROUND_NAMESPACE = 'team-alpha';
const PLAYGROUND_NAMESPACE_DISPLAY_NAME = 'Team Alpha';
const OTHER_PROJECT_DISPLAY_NAME = 'Crimson Show';

const assetsRoute = (namespace: string): string => `/gen-ai-studio/assets/${namespace}`;
const playgroundRoute = (namespace: string): string => `/gen-ai-studio/playground/${namespace}`;

/**
 * Gen AI Studio runs standalone in this harness: it mounts no WorkingProjectProvider, so
 * `useWorkingProject()` reports `ProviderAbsent` and GenAiCoreHeader renders the page-level
 * project selector. These specs cover the standalone path that used to be gated by the removed
 * `unifiedProjectSelector` feature flag.
 */
describe('Gen AI Studio standalone project selector', () => {
  beforeEach(() => {
    cy.interceptGenAi('GET /api/v1/namespaces', { data: PROJECTS });
  });

  describe('Assets route', () => {
    it(
      'should render the page-level project selector in the assets header',
      { tags: ['@GenAI', '@Standalone', '@ProjectSelector', '@AIAssets'] },
      () => {
        cy.step('Visit the assets route for the current project');
        aiAssetsPage.visit(ASSETS_NAMESPACE);

        cy.step('Verify the header renders the project label and selector');
        genAiStudioHeader.findProjectLabel().should('be.visible');
        genAiStudioHeader
          .findProjectSelectorToggle()
          .should('be.visible')
          .and('contain.text', ASSETS_NAMESPACE_DISPLAY_NAME);

        cy.step('Open the selector and verify the available projects are listed');
        genAiStudioHeader.openProjectMenu();
        genAiStudioHeader.findProjectMenuItem(ASSETS_NAMESPACE_DISPLAY_NAME).should('be.visible');
        genAiStudioHeader.findProjectMenuItem(OTHER_PROJECT_DISPLAY_NAME).should('be.visible');
      },
    );

    it(
      'should navigate to the selected project on the assets route',
      { tags: ['@GenAI', '@Standalone', '@ProjectSelector', '@AIAssets'] },
      () => {
        cy.step('Visit the assets route for the current project');
        aiAssetsPage.visit(ASSETS_NAMESPACE);

        cy.step('Select another project from the header selector');
        genAiStudioHeader.selectProject(PLAYGROUND_NAMESPACE_DISPLAY_NAME);

        cy.step('Verify the route points to the assets page of the selected project');
        cy.location('pathname').should('eq', assetsRoute(PLAYGROUND_NAMESPACE));

        cy.step('Verify the header selector reflects the new route project');
        genAiStudioHeader
          .findProjectSelectorToggle()
          .should('be.visible')
          .and('contain.text', PLAYGROUND_NAMESPACE_DISPLAY_NAME);
      },
    );
  });

  describe('Playground route', () => {
    it(
      'should render the page-level project selector in the playground header',
      { tags: ['@GenAI', '@Standalone', '@ProjectSelector', '@Chatbot'] },
      () => {
        cy.step('Visit the playground route for a project with a display name');
        chatbotPage.visit(PLAYGROUND_NAMESPACE);

        cy.step('Verify the header renders the project label and selector');
        genAiStudioHeader.findProjectLabel().should('be.visible');
        genAiStudioHeader
          .findProjectSelectorToggle()
          .should('be.visible')
          .and('contain.text', PLAYGROUND_NAMESPACE_DISPLAY_NAME);

        cy.step('Open the selector and verify the other projects are listed');
        genAiStudioHeader.openProjectMenu();
        genAiStudioHeader.findProjectMenuItem(OTHER_PROJECT_DISPLAY_NAME).should('be.visible');
      },
    );

    it(
      'should navigate to the selected project on the playground route',
      { tags: ['@GenAI', '@Standalone', '@ProjectSelector', '@Chatbot'] },
      () => {
        cy.step('Visit the playground route for a project with a display name');
        chatbotPage.visit(PLAYGROUND_NAMESPACE);

        cy.step('Select another project from the header selector');
        genAiStudioHeader.selectProject(OTHER_PROJECT_DISPLAY_NAME);

        cy.step('Verify the route points to the playground of the selected project');
        cy.location('pathname').should('eq', playgroundRoute('crimson-show'));

        cy.step('Verify the header selector reflects the new route project');
        genAiStudioHeader
          .findProjectSelectorToggle()
          .should('be.visible')
          .and('contain.text', OTHER_PROJECT_DISPLAY_NAME);
      },
    );
  });

  it(
    'should not render the global working-project selector in the standalone harness',
    { tags: ['@GenAI', '@Standalone', '@ProjectSelector'] },
    () => {
      cy.step('Visit an assets route');
      aiAssetsPage.visit(ASSETS_NAMESPACE);

      // This harness has no UPS masthead, which is why standalone mode is the only mode reachable
      // here and why the page-level selector is the single project control on screen.
      cy.step('Verify the UPS masthead selector is absent');
      genAiStudioHeader.findWorkingProjectSelector().should('not.exist');

      cy.step('Verify the page-level selector is the only project control');
      genAiStudioHeader.findAllProjectSelectorToggles().should('have.length', 1);
    },
  );
});
