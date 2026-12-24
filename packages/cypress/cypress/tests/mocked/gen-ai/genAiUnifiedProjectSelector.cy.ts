import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import {
  genAiAgentProfileDisplayName,
  genAiAgentProfileId,
  genAiAssetsPath,
  genAiCustomEndpointModelName,
  genAiModelDisplayNameForProject,
  genAiModelIdForProject,
  genAiPlaygroundPath,
  genAiProjectA,
  genAiProjectB,
  genAiRequestNamespace,
  genAiVectorStoreId,
  genAiVectorStoreName,
  initGenAiAgentProfileIntercepts,
  initGenAiIntercepts,
  initGenAiModelIntercepts,
} from './genAiTestUtils';
import { appChrome } from '../../../pages/appChrome';
import { genAiPlayground } from '../../../pages/genAiPlayground';
import { asClusterAdminUser } from '../../../utils/mockUsers';
import { ProjectModel } from '../../../utils/models';

type InterceptedModel = { id?: string; model_id?: string };

type InterceptedRequest = {
  request: { url: string };
  response?: { body?: { data?: InterceptedModel[] } };
};

const visitAssets = (namespace: string, tab?: string) => {
  cy.visitWithLogin(genAiAssetsPath(namespace, tab));
  // Gen AI Studio registers its project route sync while the federated module mounts. Waiting for
  // rendered module content (not just the host masthead) keeps a project switch deterministic.
  cy.findByTestId('page-title').should('contain.text', 'AI asset endpoints');
  cy.findByTestId('ai-models-table').should('be.visible');
};

const visitPlayground = (namespace: string) => {
  cy.visitWithLogin(genAiPlaygroundPath(namespace));
  cy.findByTestId('page-title').should('contain.text', 'Playground');
};

describe('Gen AI Studio unified project selector', () => {
  beforeEach(() => {
    asClusterAdminUser();
    // The playground area and its vector store list are only offered while OGX is managed, and the
    // external vector store surface needs its flag.
    cy.interceptOdh('GET /api/config', mockDashboardConfig({ externalVectorStores: true }));
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
        },
      }),
    );
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([
        mockProjectK8sResource({ k8sName: genAiProjectA, displayName: genAiProjectA }),
        mockProjectK8sResource({ k8sName: genAiProjectB, displayName: genAiProjectB }),
      ]),
    );
    initGenAiIntercepts();
  });

  it('renders the page header without a page-level project selector', () => {
    visitAssets(genAiProjectA);

    // The masthead owns project selection here: GenAiCoreProjectSelector is the only consumer of
    // the project-selector test id, so its absence is what proves the in-page selector is gone.
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);
    cy.findByTestId('project-selector-toggle').should('not.exist');
  });

  it('renders the playground header without a page-level project selector', () => {
    visitPlayground(genAiProjectA);

    // The playground measures a different header than the assets page: on a valid project the
    // loader renders no header of its own (GenAiCoreLoader returns the context provider and the
    // outlet), so the header on screen comes from ChatbotHeader, which mounts the same
    // GenAiCoreHeader. Asserting the masthead label first keeps the absence assertion honest: a
    // header that failed to render would hide the selector without proving it was dropped.
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);
    cy.findByTestId('project-selector-toggle').should('not.exist');
  });

  it('marks the project picked in the masthead as the active project', () => {
    visitAssets(genAiProjectA);
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);

    appChrome.selectWorkingProject(genAiProjectB);

    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectB);
  });

  it('moves the Gen AI Studio route to the project picked in the masthead', () => {
    visitAssets(genAiProjectA);
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);

    appChrome.selectWorkingProject(genAiProjectB);

    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB));
  });

  it('keeps the selected project and route after a reload', () => {
    visitAssets(genAiProjectA);
    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB));

    cy.reload();

    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectB);
  });

  it('re-applies the project from the URL on browser back and forward', () => {
    visitAssets(genAiProjectA);
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);
    // A project switch replaces the current history entry, so the previous project never gets an
    // entry of its own. Visiting a tab route first gives back/forward somewhere to go and also
    // shows the switch preserving the route suffix.
    visitAssets(genAiProjectA, 'models');
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectA, 'models'));

    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB, 'models'));

    cy.go('back');
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectA));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);

    cy.go('forward');
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB, 'models'));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectB);
  });

  it('keeps the playground project and route after a reload', () => {
    visitPlayground(genAiProjectA);
    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));
    genAiPlayground.findMessageInput({ timeout: 30000 }).should('be.visible');

    // Cypress keeps intercepts across cy.reload(); compare against the pre-reload count so the
    // assertion only passes when the remounted playground actually requests project B's models.
    let modelRequestsBeforeReload = 0;
    cy.get<InterceptedRequest[]>('@genAiLsdModels.all').then((interceptions) => {
      modelRequestsBeforeReload = interceptions.length;
    });

    cy.reload();

    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectB);
    cy.findByTestId('page-title').should('contain.text', 'Playground');
    genAiPlayground.findMessageInput({ timeout: 30000 }).should('be.visible');
    cy.get<InterceptedRequest[]>('@genAiLsdModels.all').should((interceptions) => {
      expect(interceptions.length).to.be.greaterThan(modelRequestsBeforeReload);
      expect(genAiRequestNamespace(interceptions[interceptions.length - 1].request.url)).to.eq(
        genAiProjectB,
      );
    });
  });

  it('re-applies the playground project on browser back and forward', () => {
    visitAssets(genAiProjectA);
    // Navigate through the app instead of cy.visit so back/forward exercise the SPA's popstate
    // handling. The root playground href redirects with replace, so this adds a single history entry.
    appChrome.findNavItem({ name: 'Playground', rootSection: 'Gen AI studio' }).click();
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectA));
    cy.findByTestId('page-title').should('contain.text', 'Playground');

    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));

    cy.go('back');
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectA));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);
    cy.findByTestId('page-title').should('contain.text', 'AI asset endpoints');

    cy.go('forward');
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectB);
    cy.findByTestId('page-title').should('contain.text', 'Playground');
    genAiPlayground.findMessageInput({ timeout: 30000 }).should('be.visible');
  });

  it('resets the playground model when the project changes', () => {
    const pickedModel = genAiModelDisplayNameForProject(genAiProjectA, 2);

    visitPlayground(genAiProjectA);
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground.findModelToggleButton({ timeout: 30000 }).should('be.visible');
    // Model 2 rather than model 1: both projects report the same model ids, so a stale selection
    // of model 1 would resolve its label against the destination project's AI assets and read as
    // that project's model 1. Picking model 2 keeps a leaked selection distinguishable from the
    // reset default.
    genAiPlayground.selectModelFromDropdown(pickedModel, { timeout: 30000 });
    genAiPlayground.verifyModelIsSelected(pickedModel);

    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));

    // AC6 "selected asset" is this model selection: ChatbotConfiguration has no asset field, and
    // the model is the only per-project asset a user picks in the playground. GenAiContextProvider
    // is keyed by namespace, so the destination remounts the playground and its mount effect
    // restores DEFAULT_CONFIGURATION. From there the playground selects the first enabled model on
    // its own (ChatbotPlayground.tsx:1013-1027), so landing on project B has to show B's model 1.
    // A configuration that survived the switch would still hold model 2 and read as B's model 2.
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground
      .findModelToggleButton({ timeout: 30000 })
      .should('be.visible')
      .and('contain.text', genAiModelDisplayNameForProject(genAiProjectB, 1));

    // The playground asked for the models of the project it landed on. Reading the last request is
    // what tells a refetch for the new namespace from a cache hit on the old one.
    cy.wait('@genAiLsdModels');
    cy.get<InterceptedRequest[]>('@genAiLsdModels.all').should((interceptions) => {
      expect(genAiRequestNamespace(interceptions[interceptions.length - 1].request.url)).to.eq(
        genAiProjectB,
      );
    });
  });

  it('mounts the destination project playground with its default model when model ids are project-scoped', () => {
    const pickedModel = genAiModelDisplayNameForProject(genAiProjectA, 2);

    // The shared-id scenario above keeps the selection resolvable across projects. This one gives
    // each project its own runtime and catalog ids, so the model picked in A cannot resolve in B.
    initGenAiModelIntercepts(genAiModelIdForProject);

    visitPlayground(genAiProjectA);
    genAiPlayground.findMessageInput({ timeout: 30000 }).should('be.visible');
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground.findModelToggleButton({ timeout: 30000 }).should('be.visible');
    genAiPlayground.selectModelFromDropdown(pickedModel, { timeout: 30000 });
    genAiPlayground.verifyModelIsSelected(pickedModel);

    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));

    // The selection from A has no match in B's catalog. It must not count as a disabled model
    // that belongs to B: the playground has to mount and fall back to B's first enabled model.
    cy.findByTestId('page-title').should('contain.text', 'Playground');
    genAiPlayground.findMessageInput({ timeout: 30000 }).should('be.visible');
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground
      .findModelToggleButton({ timeout: 30000 })
      .should('be.visible')
      .and('contain.text', genAiModelDisplayNameForProject(genAiProjectB, 1))
      .and('not.contain.text', pickedModel)
      .and('not.contain.text', genAiModelIdForProject(genAiProjectA, 2));

    // Prove the project-scoped intercepts really served project B. If the shared-id intercepts
    // registered in beforeEach won, these ids would still be the shared ones and the test would
    // be a duplicate of the shared-ID scenario instead of covering RHAI-153430.
    cy.get<InterceptedRequest[]>('@genAiLsdModels.all').should((interceptions) => {
      const lastRequest = interceptions[interceptions.length - 1];
      expect(genAiRequestNamespace(lastRequest.request.url)).to.eq(genAiProjectB);

      const runtimeIds = (lastRequest.response?.body?.data ?? []).map((model) => model.id);
      expect(runtimeIds).to.include(genAiModelIdForProject(genAiProjectB, 1));
      expect(runtimeIds).not.to.include(genAiModelIdForProject(genAiProjectA, 2));
    });

    cy.get<InterceptedRequest[]>('@genAiAaModels.all').should((interceptions) => {
      const lastRequest = interceptions[interceptions.length - 1];
      expect(genAiRequestNamespace(lastRequest.request.url)).to.eq(genAiProjectB);

      const catalogIds = (lastRequest.response?.body?.data ?? []).map((model) => model.model_id);
      expect(catalogIds).to.include(genAiModelIdForProject(genAiProjectB, 1));
      expect(catalogIds).not.to.include(genAiModelIdForProject(genAiProjectA, 2));
    });
  });

  it('clears the loaded agent profile and restores the default configuration when the project changes', () => {
    initGenAiAgentProfileIntercepts();

    cy.visitWithLogin(
      `${genAiPlaygroundPath(genAiProjectA)}?agentProfileId=${genAiAgentProfileId}`,
    );
    cy.findByTestId('page-title').should('contain.text', 'Playground');
    cy.wait('@getAgentProfile');
    genAiPlayground
      .findAgentNameTitle({ timeout: 30000 })
      .should('contain.text', genAiAgentProfileDisplayName);
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground.verifyModelIsSelected(genAiModelDisplayNameForProject(genAiProjectA, 2));
    // The profile must be clean before the switch, otherwise the SafeNavigationBlocker intercepts
    // the navigation.
    genAiPlayground.findAgentUnsavedIndicator().should('not.exist');

    appChrome.selectWorkingProject(genAiProjectB);
    // The pathname assertion below is the real proof that the navigation was not blocked.
    cy.findByTestId('navigation-blocker-modal').should('not.exist');
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));
    // preserveRouteState controls location.search, not location.state. Shared model ids keep
    // RHAI-153430 from masking RHAI-153431.
    cy.location('search').should('eq', '');
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground
      .findModelToggleButton({ timeout: 30000 })
      .should('be.visible')
      .and('contain.text', genAiModelDisplayNameForProject(genAiProjectB, 1))
      .and('not.contain.text', genAiModelDisplayNameForProject(genAiProjectB, 2));
    genAiPlayground.findAgentNameTitle().should('not.exist');
  });

  it('resets the playground vector store when the project changes', () => {
    const openVectorStores = () => {
      genAiPlayground.ensureSettingsPanelOpen();
      genAiPlayground.findKnowledgeTab().should('be.visible').click();
      cy.findByTestId('knowledge-mode-external-radio').should('be.visible').click();
      cy.findByTestId('external-vector-store-toggle').should('be.visible').click();
    };

    visitPlayground(genAiProjectA);
    genAiPlayground.findModelToggleButton({ timeout: 30000 }).should('be.visible');
    openVectorStores();
    cy.findByTestId(`vector-store-option-${genAiVectorStoreId}`).should('be.visible').click();
    cy.findByTestId('external-vector-store-toggle').should('contain.text', genAiVectorStoreName);

    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiPlaygroundPath(genAiProjectB));

    // knowledgeMode and selectedVectorStoreId both come back from DEFAULT_CONFIGURATION in the same
    // store write, so the knowledge source falling back to uploaded documents is the observable
    // that proves the reset. A negative check on external-vector-store-toggle would prove nothing:
    // clicking knowledge-mode-external-radio clears selectedVectorStoreId by itself.
    genAiPlayground.ensureSettingsPanelOpen();
    genAiPlayground.findKnowledgeTab().should('be.visible').click();
    cy.findByTestId('knowledge-mode-upload-radio').should('be.checked');
  });

  it('refetches the AI asset endpoints for the new project', () => {
    visitAssets(genAiProjectA);
    // The custom endpoint model is reported only by project A, so seeing it here proves the row
    // the absence check below looks for is really part of A's list.
    cy.findByTestId('ai-models-table')
      .should('contain.text', genAiModelDisplayNameForProject(genAiProjectA))
      .and('contain.text', genAiCustomEndpointModelName);

    appChrome.selectWorkingProject(genAiProjectB);

    // A page that kept querying project A would show A's models and the custom endpoint model that
    // B never reports, so the table content identifies the namespace the page asked for.
    cy.findByTestId('ai-models-table')
      .should('contain.text', genAiModelDisplayNameForProject(genAiProjectB))
      .and('not.contain.text', genAiModelDisplayNameForProject(genAiProjectA))
      .and('not.contain.text', genAiCustomEndpointModelName);
  });

  it('lets the project in the URL win over the persisted working project', () => {
    visitAssets(genAiProjectA);
    appChrome.selectWorkingProject(genAiProjectB);
    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectB));

    // The working project survives the switch in storage, so the deep link has to override it.
    visitAssets(genAiProjectA);

    cy.location('pathname').should('eq', genAiAssetsPath(genAiProjectA));
    appChrome.findWorkingProjectSelector().should('contain.text', genAiProjectA);
  });
});
