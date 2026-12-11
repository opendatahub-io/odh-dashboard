/* eslint-disable camelcase */
import type { Namespace } from 'mod-arch-core';
import { mockModArchResponse } from 'mod-arch-core';
import { mockNamespace } from '~/__mocks__/mockNamespace';
import { mockProvider } from '~/__mocks__/mockProvider';
import { mockUserSettings } from '~/__mocks__/mockUserSettings';
import { mockEvaluationJob } from '~/__mocks__/mockEvaluationJob';
import { mockEvalHubHealth } from '~/__mocks__/mockEvalHubHealth';
import { mockBenchmark } from '~/__mocks__/mockBenchmark';
import {
  mockBenchmarkSuiteCollections,
  mockCollectionsListResponse,
  mockCuratedBenchmarkSuiteCollections,
} from '~/__mocks__/mockCollection';
import { evaluationsPage } from '~/__tests__/cypress/cypress/pages/evaluationsPage';
import { collectionBuilderPage } from '~/__tests__/cypress/cypress/pages/collectionBuilderPage';
import { manualCollectionEditorPage } from '~/__tests__/cypress/cypress/pages/manualCollectionEditorPage';
import { CLIENT_API_VERSION } from '~/__tests__/cypress/cypress/support/commands/api';
import type {
  Collection,
  CollectionGenerationResource,
  EvalHubHealthResponse,
  EvaluationJob,
  InfoResponse,
  Provider,
} from '~/app/types';

const NAMESPACE = 'test-namespace';
const API_VERSION = { apiVersion: CLIENT_API_VERSION };
// Set CYPRESS_goalCollectionBuilderEnabled=true when re-enabling the chooser and goal routes.
const goalBuilderEnabledInCypress =
  Cypress.env('goalCollectionBuilderEnabled') === true ||
  Cypress.env('goalCollectionBuilderEnabled') === 'true';
const itGoalBuilderEnabled = goalBuilderEnabledInCypress ? it : it.skip;

type InterceptOptions = {
  namespaces?: Namespace[];
  health?: EvalHubHealthResponse;
  jobs?: EvaluationJob[];
  providers?: Provider[];
  collections?: Collection[];
  collectionsTotalCount?: number;
  info?: InfoResponse;
};

const initIntercepts = ({
  namespaces = [mockNamespace({ name: NAMESPACE })],
  health = mockEvalHubHealth(),
  jobs = [],
  providers = [],
  collections = mockCuratedBenchmarkSuiteCollections(),
  collectionsTotalCount,
  info = { hardware_profiles: [] },
}: InterceptOptions = {}) => {
  cy.interceptApi(
    'GET /api/:apiVersion/user',
    { path: API_VERSION },
    mockUserSettings({ userId: 'test-user' }),
  );

  cy.interceptApi('GET /api/:apiVersion/info', { path: API_VERSION }, info);

  cy.interceptApi('GET /api/:apiVersion/namespaces', { path: API_VERSION }, namespaces);

  cy.interceptApi('GET /api/:apiVersion/evalhub/health', { path: API_VERSION }, health).as(
    'evalHubHealth',
  );

  cy.interceptApi('GET /api/:apiVersion/evaluations/jobs', { path: API_VERSION }, jobs).as(
    'evalHubJobs',
  );

  cy.interceptApi('GET /api/:apiVersion/evaluations/providers', { path: API_VERSION }, providers);

  cy.interceptApi(
    'GET /api/:apiVersion/evaluations/collections',
    { path: API_VERSION },
    mockCollectionsListResponse(collections, collectionsTotalCount),
  );

  cy.interceptApi(
    'GET /api/:apiVersion/evaluations/collection-imports/access',
    { path: API_VERSION, query: { namespace: NAMESPACE } },
    { allowed: true },
  ).as('importAccess');
};

describe('Evaluations Page - Tabs', () => {
  beforeEach(() => {
    initIntercepts({
      jobs: [mockEvaluationJob({ id: 'eval-tabs', name: 'Tabs Eval', state: 'completed' })],
    });
  });

  it('should default to the Gallery tab with curated model suite filters', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findGalleryTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findGalleryContent().should('exist');
    evaluationsPage.findBenchmarkSuitesCategoryFilter().should('exist');
    evaluationsPage
      .findBenchmarkSuitesMoreFiltersToggle()
      .should('contain.text', 'Show more filters');
    evaluationsPage.findBenchmarkSuitesIndustryFilter().should('not.exist');
    evaluationsPage.findBenchmarkSuitesTagsFilter().should('not.exist');
    evaluationsPage.findBenchmarkSuitesTaskFilter().should('not.exist');
    evaluationsPage.findBenchmarkSuitesModalityFilter().should('not.exist');
    evaluationsPage.findBenchmarkSuitesEvaluatesFilter().should('not.exist');
    evaluationsPage.findBenchmarkSuitesPagination().should('not.exist');
    evaluationsPage
      .findBenchmarkSuitesNameFilter()
      .find('input')
      .should('have.attr', 'placeholder', 'Search collections');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('curated-open-llm-leaderboard-v2').should('exist');
    evaluationsPage
      .findPageDescription()
      .should(
        'contain.text',
        'Evaluate models using curated benchmark collections. Start with a curated collection, customize it, or create your own. Add a collection to your project to use it in your evaluations.',
      );
  });

  it('should navigate from the Create collection header action to the manual suite form', () => {
    evaluationsPage.visit(NAMESPACE);

    evaluationsPage.findCreateSuiteHeaderButton().click();
    if (goalBuilderEnabledInCypress) {
      cy.url().should('include', `/evaluation/${NAMESPACE}/create-suite`);
      evaluationsPage.findTitle().should('contain.text', 'Create collection');
      cy.testA11y();
      evaluationsPage
        .findBuildSuiteFromGoalTile()
        .should('be.visible')
        .and('not.have.attr', 'aria-disabled');
      evaluationsPage.findChooseOwnBenchmarksTile().click();
    }
    cy.url().should('include', `/evaluation/${NAMESPACE}/create/collections/new`);
    evaluationsPage.findTitle().should('contain.text', 'Create collection');
    manualCollectionEditorPage.findCollectionNameInput().should('be.visible');
    cy.testA11y();
  });

  itGoalBuilderEnabled('should preserve goal form values when returning to an earlier step', () => {
    cy.intercept(
      {
        method: 'POST',
        pathname: `/eval-hub/api/${CLIENT_API_VERSION}/evaluations/collections/generation`,
      },
      { statusCode: 500, body: { error: { code: '500', message: 'Unexpected generation' } } },
    ).as('collectionBuilderGenerationApi');
    initIntercepts({ providers: [mockProvider()] });
    cy.interceptApi(
      'GET /api/:apiVersion/inferenceservices',
      { path: API_VERSION },
      { items: [{ name: 'granite-3b', url: 'https://granite.example.com/v1', ready: true }] },
    );
    evaluationsPage.visit(NAMESPACE);

    evaluationsPage.findCreateSuiteHeaderButton().click();
    evaluationsPage.findBuildSuiteFromGoalTile().click();
    cy.url().should('include', `/evaluation/${NAMESPACE}/create-suite/from-goal`);

    collectionBuilderPage
      .findCurrentStep('suite-settings')
      .should('have.attr', 'aria-current', 'step');
    collectionBuilderPage.findCurrentStep('define-goal').should('be.disabled');
    collectionBuilderPage.findNextButton().should('be.disabled');
    collectionBuilderPage.findMaxBenchmarksHelper().should('be.visible');
    collectionBuilderPage.findMaxBenchmarksSlider().should('have.attr', 'aria-valuenow', '12');
    collectionBuilderPage.findMaxBenchmarksSlider().should('have.attr', 'aria-valuemin', '1');
    collectionBuilderPage.findMaxBenchmarksSlider().should('have.attr', 'aria-valuemax', '20');
    collectionBuilderPage.findMaxBenchmarksInput().should('have.value', '12');
    cy.testA11y();
    collectionBuilderPage.findNameInput().type('   ');
    collectionBuilderPage.findNameError().should('be.visible');
    collectionBuilderPage.findNextButton().should('be.disabled');

    collectionBuilderPage.findNameInput().clear().type('Reasoning suite');
    collectionBuilderPage.findDescriptionInput().should('have.value', '');
    collectionBuilderPage.findDescriptionInput().type('Check general reasoning performance.');
    collectionBuilderPage.findRecommendationModelToggle().click();
    collectionBuilderPage.findRecommendationModelOption('granite-3b').click();
    collectionBuilderPage.findRecommendationModelToggle().should('have.text', 'granite-3b');
    collectionBuilderPage.findNextButton().should('be.enabled');
    collectionBuilderPage.findNextButton().click();

    collectionBuilderPage
      .findCurrentStep('define-goal')
      .should('have.attr', 'aria-current', 'step');
    collectionBuilderPage.findDefineGoalStep().should('be.visible');
    cy.testA11y();
    collectionBuilderPage
      .findEvaluationGoalInput()
      .should('be.visible')
      .and('have.attr', 'maxlength', '10000');
    collectionBuilderPage.findRecommendButton().should('be.disabled');
    collectionBuilderPage.findGoalExample('answer-quality').should('be.visible').click();
    collectionBuilderPage
      .findEvaluationGoalInput()
      .should('have.value', 'Assess a model’s accuracy and truthfulness across common questions.');
    collectionBuilderPage
      .findGoalExample('answer-quality')
      .should('have.attr', 'aria-pressed', 'true');
    collectionBuilderPage.findGoalExample('code-generation').should('not.exist');
    collectionBuilderPage.findViewExamplesButton().click();
    collectionBuilderPage.findGoalExample('adversarial-content').should('be.visible');
    collectionBuilderPage
      .findViewExamplesButton()
      .should('contain.text', 'View fewer examples')
      .click();
    collectionBuilderPage.findGoalExample('code-generation').should('not.exist');
    collectionBuilderPage.findEvaluationGoalInput().clear().type('A custom evaluation goal.');
    collectionBuilderPage
      .findGoalExample('answer-quality')
      .should('have.attr', 'aria-pressed', 'false');
    collectionBuilderPage.findCurrentStep('suite-settings').click();

    collectionBuilderPage
      .findCurrentStep('suite-settings')
      .should('have.attr', 'aria-current', 'step');
    collectionBuilderPage.findNameInput().should('have.value', 'Reasoning suite');
    collectionBuilderPage
      .findDescriptionInput()
      .should('have.value', 'Check general reasoning performance.');
    collectionBuilderPage.findMaxBenchmarksSlider().should('have.attr', 'aria-valuenow', '12');
    collectionBuilderPage.findMaxBenchmarksInput().should('have.value', '12');
    collectionBuilderPage.findRecommendationModelToggle().should('have.text', 'granite-3b');
    collectionBuilderPage.findCurrentStep('define-goal').click();
    collectionBuilderPage
      .findCurrentStep('define-goal')
      .should('have.attr', 'aria-current', 'step');
    collectionBuilderPage
      .findEvaluationGoalInput()
      .should('have.value', 'A custom evaluation goal.');
    evaluationsPage.findCollectionBuilderGenerationApiCalls().should('have.length', 0);
  });

  itGoalBuilderEnabled('should generate and refine benchmark recommendations', () => {
    const pendingGeneration: CollectionGenerationResource = {
      resource: {
        id: 'generation-flow',
        tenant: NAMESPACE,
        owner: 'test-user',
        created_at: '2026-11-17T12:00:00Z',
        updated_at: '2026-11-17T12:00:00Z',
      },
      request: {
        evaluation_goal: 'Assess a model’s accuracy and truthfulness across common questions.',
        model: { name: 'granite-3b', url: 'https://granite.example.com/v1' },
        max_benchmarks: 12,
        strictness: 'moderate',
        generation_effort: 'standard',
      },
      status: { state: 'pending' },
    };
    const runningGeneration: CollectionGenerationResource = {
      ...pendingGeneration,
      status: {
        state: 'running',
        progress: {
          phase: 'model_generation',
          updated_at: '2026-11-17T12:00:10Z',
          last_completed_action: {
            name: 'search_benchmarks',
            completed_at: '2026-11-17T12:00:09Z',
          },
        },
      },
    };
    const completedGeneration: CollectionGenerationResource = {
      ...pendingGeneration,
      status: { state: 'completed' },
      result: {
        collection: {
          name: 'AI recommendations',
          benchmarks: [
            {
              id: 'truthfulqa_mc1',
              provider_id: 'lm_evaluation_harness',
              primary_score: { metric: 'accuracy', lower_is_better: false },
              pass_criteria: { threshold: 0.8 },
            },
          ],
        },
        yaml: 'name: AI recommendations',
        rationale: 'TruthfulQA measures whether answers are accurate and truthful.',
        explanation: {
          selected_benchmarks: [
            {
              id: 'truthfulqa_mc1',
              provider_id: 'lm_evaluation_harness',
              reason: 'It directly measures factual accuracy.',
            },
          ],
          rejected_benchmarks: [
            {
              id: 'hellaswag',
              provider_id: 'lm_evaluation_harness',
              reason: 'It measures commonsense reasoning rather than factual accuracy.',
            },
          ],
        },
        actions: [],
      },
    };
    let generationReadCount = 0;

    initIntercepts({ providers: [mockProvider()] });
    cy.interceptApi(
      'GET /api/:apiVersion/inferenceservices',
      { path: API_VERSION },
      { items: [{ name: 'granite-3b', url: 'https://granite.example.com/v1', ready: true }] },
    );
    cy.intercept('POST', '**/evaluations/collections/generation*', (request) => {
      expect(request.query.namespace).to.equal(NAMESPACE);
      request.reply({ statusCode: 202, body: mockModArchResponse(pendingGeneration) });
    }).as('createCollectionGeneration');
    cy.intercept(
      {
        method: 'GET',
        pathname: `/eval-hub/api/${CLIENT_API_VERSION}/evaluations/collections/generation/generation-flow`,
      },
      (request) => {
        generationReadCount += 1;
        request.reply({
          body: mockModArchResponse(
            generationReadCount === 1 ? runningGeneration : completedGeneration,
          ),
        });
      },
    ).as('getCollectionGeneration');

    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findCreateSuiteHeaderButton().click();
    evaluationsPage.findBuildSuiteFromGoalTile().click();
    collectionBuilderPage.findNameInput().type('Truthfulness suite');
    collectionBuilderPage.findRecommendationModelToggle().click();
    collectionBuilderPage.findRecommendationModelOption('granite-3b').click();
    collectionBuilderPage.findNextButton().click();
    collectionBuilderPage.findGoalExample('answer-quality').click();
    collectionBuilderPage.findRecommendButton().click();

    cy.wait('@createCollectionGeneration').then(({ request }) => {
      expect(request.body).to.deep.equal({
        evaluation_goal: 'Assess a model’s accuracy and truthfulness across common questions.',
        model: { name: 'granite-3b', url: 'https://granite.example.com/v1' },
        max_benchmarks: 12,
        strictness: 'moderate',
        generation_effort: 'standard',
      });
      expect(request.body).not.to.have.property('name');
      expect(request.body).not.to.have.property('description');
      expect(request.body.model).not.to.have.property('source');
    });
    collectionBuilderPage
      .findCurrentStep('benchmark-overview')
      .should('have.attr', 'aria-current', 'step');
    collectionBuilderPage.findOverviewNextButton().should('be.disabled');
    cy.wait('@getCollectionGeneration');
    collectionBuilderPage
      .findGenerationStatusHeading()
      .should('contain.text', 'AI is comparing benchmarks with your goal');
    collectionBuilderPage
      .findGenerationProgress()
      .should('contain.text', 'Searching the benchmark catalog · Building a recommendation');
    collectionBuilderPage.findOverviewNextButton().should('be.disabled');
    cy.wait('@getCollectionGeneration');
    collectionBuilderPage
      .findSelectedBenchmarkName('truthfulqa_mc1')
      .should('contain.text', 'TruthfulQA MC1');
    collectionBuilderPage
      .findSelectedBenchmark('truthfulqa_mc1')
      .should('contain.text', 'accuracy');
    collectionBuilderPage
      .findSelectionCount()
      .should('contain.text', 'Selected benchmarks · 1 of 20');
    cy.testA11y();
    collectionBuilderPage.findReviewAlternativesButton().click();
    collectionBuilderPage
      .findAlternative('hellaswag')
      .should('contain.text', 'commonsense reasoning');
    collectionBuilderPage.findAddAlternativeButton('hellaswag').click();
    collectionBuilderPage
      .findSelectionCount()
      .should('contain.text', 'Selected benchmarks · 2 of 20');
    cy.testA11y();
    collectionBuilderPage.findCloseAlternativesButton().click();
    collectionBuilderPage.findRemoveSelectedBenchmarkButton('truthfulqa_mc1').click();
    collectionBuilderPage
      .findSelectionCount()
      .should('contain.text', 'Selected benchmarks · 1 of 20');
    collectionBuilderPage.findOverviewNextButton().should('be.enabled');
    collectionBuilderPage.findOverviewNextButton().click();
    collectionBuilderPage.findCurrentStep('review').should('have.attr', 'aria-current', 'step');
    cy.testA11y();
  });

  it('should navigate from a Gallery Customize action to the suite editor', () => {
    evaluationsPage.visitGallery(NAMESPACE);
    evaluationsPage.findBenchmarkSuiteDropdownToggle('clawbench').click();
    evaluationsPage.findBenchmarkSuiteDropdownAction('clawbench').click();

    cy.url().should('include', `/evaluation/${NAMESPACE}/create/collections/clawbench/copy`);
  });

  it('should show prerequisites and gate only judge-model suites behind customization', () => {
    const ids = ['trustworthiness-v1', 'tool-use-v1', 'multimodal-v1', 'unmapped-suite'];
    const collections = mockCuratedBenchmarkSuiteCollections()
      .slice(0, ids.length)
      .map((collection, index) => ({
        ...collection,
        resource: { ...collection.resource, id: ids[index] },
        benchmarks: collection.benchmarks?.map((benchmark, benchmarkIndex) =>
          index === 0 && benchmarkIndex === 0
            ? { ...benchmark, parameters: { ...benchmark.parameters, judge_model: '' } }
            : benchmark,
        ),
      }));
    initIntercepts({ collections, collectionsTotalCount: collections.length });

    evaluationsPage.visitGallery(NAMESPACE);

    evaluationsPage
      .findBenchmarkSuitePrerequisite('trustworthiness-v1')
      .should('contain.text', 'Requires a judge model.');
    evaluationsPage
      .findBenchmarkSuitePrerequisite('tool-use-v1')
      .should('contain.text', 'Requires a model that supports multiple tool/function calls.');
    evaluationsPage
      .findBenchmarkSuitePrerequisite('multimodal-v1')
      .should('contain.text', 'Requires a vision-language model that supports image inputs.');

    evaluationsPage
      .findBenchmarkSuitePrimaryAction('trustworthiness-v1')
      .should('contain.text', 'Customize')
      .and('have.class', 'pf-m-secondary');
    evaluationsPage
      .findBenchmarkSuiteDropdownToggleInCard('trustworthiness-v1')
      .should('not.exist');

    ['tool-use-v1', 'multimodal-v1'].forEach((collectionId) => {
      evaluationsPage.findBenchmarkSuitePrimaryAction(collectionId).should('contain.text', 'Run');
      evaluationsPage.findBenchmarkSuiteDropdownToggleInCard(collectionId).should('exist');
    });

    evaluationsPage.findBenchmarkSuitePrimaryAction('unmapped-suite').should('contain.text', 'Run');
    evaluationsPage.findBenchmarkSuiteDropdownToggleInCard('unmapped-suite').should('exist');

    evaluationsPage.findBenchmarkSuiteName('trustworthiness-v1').click();
    evaluationsPage
      .findCollectionDrawerPrerequisite()
      .should(
        'contain.text',
        'Requires a judge model in addition to the model you are evaluating.',
      );
    evaluationsPage
      .findCollectionDrawerPanel()
      .find('[data-testid="use-benchmark-suite-button"]')
      .should('not.exist');
    evaluationsPage.findCollectionDrawerCustomizeButton().should('be.visible');
    evaluationsPage.findCollectionDrawerSection('modalities').should('be.visible');
    evaluationsPage.findCollectionDrawerSection('tasks').should('be.visible');
    evaluationsPage.findCollectionDrawerSection('tags').should('be.visible');
    evaluationsPage.findCollectionDrawerSection('benchmarks').should('be.visible');
    evaluationsPage.findCollectionDrawerSectionToggle('benchmarks').click();
    evaluationsPage
      .findCollectionDrawerSectionToggle('benchmarks')
      .should('have.attr', 'aria-expanded', 'false');
    evaluationsPage.findCollectionDrawerCloseFooter().click();

    evaluationsPage.findBenchmarkSuitePrimaryAction('trustworthiness-v1').click();
    cy.url().should(
      'include',
      `/evaluation/${NAMESPACE}/create/collections/trustworthiness-v1/copy`,
    );
  });

  it('should hide the Gallery evaluation target filter', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findBenchmarkSuitesEvaluatesFilter().should('not.exist');
  });

  it('should filter Gallery suites by category, tags, task, modality, and industry', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findBenchmarkSuitesMoreFiltersToggle().click();

    evaluationsPage.findBenchmarkSuitesCategoryFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('category', 'code').click();
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('not.exist');

    evaluationsPage.findBenchmarkSuitesFilterOption('category', 'code').click();
    evaluationsPage.findBenchmarkSuitesCategoryFilter().click();
    evaluationsPage.findBenchmarkSuitesTagsFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('tags', 'code').click();
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('not.exist');

    evaluationsPage.findBenchmarkSuitesFilterOption('tags', 'code').click();
    evaluationsPage.findBenchmarkSuitesTagsFilter().click();
    evaluationsPage.findBenchmarkSuitesTaskFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('task', 'code_generation').click();
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('not.exist');

    evaluationsPage.findBenchmarkSuitesFilterOption('task', 'code_generation').click();
    evaluationsPage.findBenchmarkSuitesTaskFilter().click();
    evaluationsPage.findBenchmarkSuitesModalityFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('modality', 'code').click();
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('not.exist');

    evaluationsPage.findBenchmarkSuitesFilterOption('modality', 'code').click();
    evaluationsPage.findBenchmarkSuitesModalityFilter().click();
    evaluationsPage.findBenchmarkSuitesIndustryFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('industry', 'telco').click();
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('clawbench').should('not.exist');
  });

  it('should allow multiple selections within a Gallery filter', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findBenchmarkSuitesMoreFiltersToggle().click();
    evaluationsPage.findBenchmarkSuitesCategoryFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('category', 'code').click();
    evaluationsPage.findBenchmarkSuitesFilterOption('category', 'trustworthiness').click();

    evaluationsPage.findBenchmarkSuitesCategoryFilterBadge().should('contain.text', '2');
    evaluationsPage.findBenchmarkSuiteCard('software-engineering-agent-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('curated-agent-safety-suite').should('exist');
  });

  it('should render the individual benchmarks tab with the benchmark catalog', () => {
    initIntercepts({
      providers: [
        mockProvider({
          id: 'test-provider',
          name: 'test-provider',
          title: 'Test Provider',
          benchmarks: [mockBenchmark({ id: 'bench-alpha', name: 'Alpha Bench' })],
        }),
      ],
    });

    evaluationsPage.visitEvaluate(NAMESPACE);
    evaluationsPage.findEvaluateTab().should('contain.text', 'Custom collections');
    evaluationsPage.findIndividualBenchmarksTab().click();

    evaluationsPage.findIndividualBenchmarksTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findIndividualBenchmarksContent().should('exist');
    evaluationsPage
      .findIndividualBenchmarksDescription()
      .should('contain.text', 'Select a benchmark to run on your model, agent, or dataset.');
    evaluationsPage.findBenchmarksFilterToolbar().should('exist');
    evaluationsPage.findIndividualBenchmarkCard('test-provider', 'bench-alpha').should('exist');
    cy.url().should('include', `?tab=individual-benchmarks`);
  });

  it('should render the benchmark catalog toolbar in design order with all-labels and sort options', () => {
    initIntercepts({
      providers: [
        mockProvider({
          id: 'test-provider',
          name: 'test-provider',
          title: 'Test Provider',
          benchmarks: [
            mockBenchmark({ id: 'bench-alpha', name: 'Alpha Bench' }),
            mockBenchmark({ id: 'bench-beta', name: 'Beta Bench' }),
          ],
        }),
      ],
    });

    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findIndividualBenchmarksTab().click();

    evaluationsPage.findBenchmarkSearchInput().should('be.visible');
    evaluationsPage.findBenchmarkCategoryFilter().should('contain.text', 'All categories');
    evaluationsPage.findBenchmarkFrameworkFilter().should('contain.text', 'All frameworks');
    evaluationsPage.findBenchmarkMetricsFilter().should('contain.text', 'All metrics');
    evaluationsPage.findBenchmarkSortToggle().should('contain.text', 'Name (A–Z)');
    evaluationsPage.findBenchmarkCategoryFilter().should(($toggle) => {
      // Match the design's standard PF control radius rather than the host theme's pill.
      expect(getComputedStyle($toggle[0]).borderTopLeftRadius).to.eq('6px');
    });
    // Pagination wraps only when the toolbar row runs out of space.
    evaluationsPage.findBenchmarksPagination().should('exist');
    evaluationsPage
      .findBenchmarkCards()
      .first()
      .should('have.attr', 'data-testid', 'benchmark-card-test-provider-bench-alpha');

    evaluationsPage.findBenchmarkSortToggle().click();
    evaluationsPage.findBenchmarkSortOption('name_desc').should('contain.text', 'Name (Z–A)');
    evaluationsPage
      .findBenchmarkSortOption('category_asc')
      .should('contain.text', 'Category (A–Z)');
    evaluationsPage
      .findBenchmarkSortOption('category_desc')
      .should('contain.text', 'Category (Z–A)');
    evaluationsPage.findBenchmarkSortOption('name_desc').click();
    evaluationsPage.findBenchmarkSortToggle().should('contain.text', 'Name (Z–A)');
    evaluationsPage
      .findBenchmarkCards()
      .first()
      .should('have.attr', 'data-testid', 'benchmark-card-test-provider-bench-beta');

    evaluationsPage.findBenchmarkCategoryFilter().click();
    evaluationsPage.findBenchmarkCategoryFilterOption('Truthfulness').click();
    evaluationsPage.findBenchmarkCategoryFilter().should('contain.text', 'Category');
    evaluationsPage.findBenchmarkCategoryFilter().should('not.contain.text', 'All categories');
    evaluationsPage.findBenchmarkCategoryFilterBadge().should('have.text', '1');
  });

  it('should open the benchmark details in the page-level drawer', () => {
    initIntercepts({
      providers: [
        mockProvider({
          id: 'test-provider',
          name: 'test-provider',
          title: 'Test Provider',
          benchmarks: [mockBenchmark({ id: 'bench-alpha', name: 'Alpha Bench' })],
        }),
      ],
    });

    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findIndividualBenchmarksTab().click();
    evaluationsPage.findIndividualBenchmarkCardTitleRegion('test-provider', 'bench-alpha').click();

    evaluationsPage
      .findBenchmarkDrawerPanel()
      .should('be.visible')
      .and('contain.text', 'Alpha Bench');
    // The panel belongs to the page-level drawer, not the tab body.
    evaluationsPage
      .findIndividualBenchmarksContent()
      .find('[data-testid="benchmark-drawer-panel"]')
      .should('not.exist');

    evaluationsPage.findBenchmarkDrawerClose().click();
    evaluationsPage.findBenchmarkDrawerPanel().should('not.exist');
  });

  it('should close the benchmark drawer when leaving the individual benchmarks tab', () => {
    initIntercepts({
      providers: [
        mockProvider({
          id: 'test-provider',
          name: 'test-provider',
          title: 'Test Provider',
          benchmarks: [mockBenchmark({ id: 'bench-alpha', name: 'Alpha Bench' })],
        }),
      ],
    });

    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findIndividualBenchmarksTab().click();
    evaluationsPage.findIndividualBenchmarkCardTitleRegion('test-provider', 'bench-alpha').click();
    evaluationsPage.findBenchmarkDrawerPanel().should('be.visible');

    evaluationsPage.findGalleryTab().click();
    evaluationsPage.findBenchmarkDrawerPanel().should('not.exist');
  });

  it('should navigate to the run form from the benchmark drawer', () => {
    initIntercepts({
      providers: [
        mockProvider({
          id: 'test-provider',
          name: 'test-provider',
          title: 'Test Provider',
          benchmarks: [mockBenchmark({ id: 'bench-alpha', name: 'Alpha Bench' })],
        }),
      ],
    });

    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findIndividualBenchmarksTab().click();
    evaluationsPage.findIndividualBenchmarkCardTitleRegion('test-provider', 'bench-alpha').click();
    evaluationsPage.findBenchmarkDrawerPrimaryAction().click();

    cy.url().should('include', `/evaluation/${NAMESPACE}/create/start`);
    cy.url().should('include', 'type=benchmark');
    cy.url().should('include', 'providerId=test-provider');
    cy.url().should('include', 'benchmarkId=bench-alpha');
  });

  it('should switch to Runs and render its content description', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findRunsTab().click();
    evaluationsPage.findRunsTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findRunsContent().should('exist');
    evaluationsPage.findEvaluationsTable().should('exist');
    evaluationsPage
      .findPageDescription()
      .should(
        'contain.text',
        'Evaluate models using curated benchmark collections. Start with a curated collection, customize it, or create your own. Add a collection to your project to use it in your evaluations.',
      );
    evaluationsPage
      .findRunsDescription()
      .should('contain.text', 'Start and manage evaluation runs for models, agents, and datasets.');
    cy.url().should('include', '?tab=runs');
  });

  it('should render descriptions on the Gallery and Custom collections tabs', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage
      .findGalleryDescription()
      .should(
        'contain.text',
        'Browse and run benchmark collections curated by Red Hat. Collections that you run are saved to the Custom collections tab for easy access.',
      );

    evaluationsPage.findEvaluateTab().click();
    evaluationsPage
      .findEvaluateDescription()
      .should(
        'contain.text',
        'Create, import, and manage your own benchmark collections. Collections that you create, import, or run from the Gallery are saved here for easy access.',
      );
  });

  it('should show the create and import collection actions in the page header', () => {
    evaluationsPage.visitEvaluate(NAMESPACE);

    evaluationsPage.findImportCollectionButton().should('be.visible');
    evaluationsPage.findCreateSuiteHeaderButton().should('have.text', 'Create collection');
  });

  it('should redirect the legacy collections route to the Custom collections tab', () => {
    initIntercepts({ collections: mockBenchmarkSuiteCollections() });

    evaluationsPage.visitLegacyBenchmarkSuites(NAMESPACE);

    cy.url().should('include', `/evaluation/${NAMESPACE}?tab=evaluate`);
    evaluationsPage.findEvaluateTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findEvaluateContent().should('exist');
  });

  it('should restore the Gallery tab when navigating back', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findRunsTab().click();
    cy.go('back');
    evaluationsPage.findGalleryTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findGalleryContent().should('exist');
  });

  it('should render tenant benchmark suites in the gallery', () => {
    initIntercepts({
      collections: mockBenchmarkSuiteCollections(),
      collectionsTotalCount: 8,
    });

    evaluationsPage.visitEvaluate(NAMESPACE);

    evaluationsPage.findBenchmarkSuiteCard('agent-safety-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('code-quality-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('finance-evaluation-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('guardrails-compliance-suite').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('model-suite-2').should('contain.text', 'Model suite 2');
    evaluationsPage.findBenchmarkSuitesFilterToolbar().should('exist');
    evaluationsPage.findBenchmarkSuitesPagination().should('exist');
    evaluationsPage.findBenchmarkSuitesViewAll().should('not.exist');
  });

  it('should sort benchmark suites by date created, name ascending, and name descending', () => {
    const collections = mockBenchmarkSuiteCollections().map((collection, index) => ({
      ...collection,
      resource: {
        ...collection.resource,
        // Oldest first in the API response so the default sort has to reverse it.
        created_at: `2026-01-0${index + 1}T00:00:00Z`,
      },
    }));
    initIntercepts({ collections, collectionsTotalCount: collections.length });

    evaluationsPage.visitEvaluate(NAMESPACE);

    evaluationsPage
      .findBenchmarkSuitesSortToggle()
      .should('contain.text', 'Date created (newest first)');
    evaluationsPage
      .findBenchmarkSuiteCardNames()
      .first()
      .should('have.attr', 'data-testid', 'benchmark-suite-card-name-open-llm-leaderboard-v2');

    evaluationsPage.findBenchmarkSuitesSortToggle().click();
    evaluationsPage.findBenchmarkSuitesSortOption('name_asc').click();

    evaluationsPage.findBenchmarkSuitesSortToggle().should('contain.text', 'Name (A–Z)');
    evaluationsPage
      .findBenchmarkSuiteCardNames()
      .first()
      .should('have.attr', 'data-testid', 'benchmark-suite-card-name-agent-safety-suite');

    evaluationsPage.findBenchmarkSuitesSortToggle().click();
    evaluationsPage.findBenchmarkSuitesSortOption('name_desc').click();

    evaluationsPage.findBenchmarkSuitesSortToggle().should('contain.text', 'Name (Z–A)');
    evaluationsPage
      .findBenchmarkSuiteCardNames()
      .first()
      .should('have.attr', 'data-testid', 'benchmark-suite-card-name-trace-evaluation-suite');
  });

  it('should filter benchmark suites by industry client-side and clear the filter', () => {
    const collections = mockBenchmarkSuiteCollections();
    initIntercepts({ collections, collectionsTotalCount: collections.length });

    evaluationsPage.visitBenchmarkSuites(NAMESPACE);
    evaluationsPage.findBenchmarkSuitesMoreFiltersToggle().click();
    evaluationsPage.findBenchmarkSuitesIndustryFilter().click();
    evaluationsPage.findBenchmarkSuitesFilterOption('industry', 'health').click();

    evaluationsPage.findBenchmarkSuiteCard('model-suite-2').should('exist');
    evaluationsPage.findBenchmarkSuiteCard('model-suite-7').should('not.exist');

    evaluationsPage.findBenchmarkSuitesFilterOption('industry', 'health').click();
    evaluationsPage.findBenchmarkSuitesIndustryFilter().click();
    evaluationsPage.findBenchmarkSuiteCard('model-suite-7').should('exist');
  });

  it('should open the suite details drawer when selecting a suite name', () => {
    initIntercepts({ collections: mockBenchmarkSuiteCollections() });

    evaluationsPage.visitEvaluate(NAMESPACE);
    evaluationsPage.findBenchmarkSuiteName('model-suite-2').click();

    evaluationsPage.findCollectionDrawerPanel().should('be.visible');
    evaluationsPage.findCollectionDrawerPanel().should('contain.text', 'Model suite 2');
    evaluationsPage.findCollectionDrawerPanel().should('contain.text', 'Run');
  });

  it('should open the suite details drawer when clicking the card title or body', () => {
    initIntercepts({ collections: mockBenchmarkSuiteCollections() });

    evaluationsPage.visitEvaluate(NAMESPACE);

    evaluationsPage.findBenchmarkSuiteCardTitleRegion('model-suite-2').click();
    evaluationsPage.findCollectionDrawerPanel().should('be.visible');
    evaluationsPage.findCollectionDrawerCloseFooter().click();
    evaluationsPage.findCollectionDrawerPanel().should('not.exist');

    evaluationsPage.findBenchmarkSuiteCardBodyRegion('model-suite-2').click();
    evaluationsPage.findCollectionDrawerPanel().should('be.visible');
    evaluationsPage.findCollectionDrawerPanel().should('contain.text', 'Model suite 2');
  });

  it('should hide Red Hat validated collections until more evaluation targets are available', () => {
    initIntercepts({ collections: mockBenchmarkSuiteCollections() });

    evaluationsPage.visitEvaluate(NAMESPACE);

    evaluationsPage.findCuratedSuiteCategories().should('not.exist');
    evaluationsPage.findIndividualBenchmarksTab().should('exist');
  });

  it('should show suite contextual actions and the delete confirmation modal', () => {
    initIntercepts({ collections: mockBenchmarkSuiteCollections() });

    evaluationsPage.visitEvaluate(NAMESPACE);
    evaluationsPage.findBenchmarkSuiteMenu('model-suite-2').click();

    evaluationsPage.findBenchmarkSuiteAction('edit', 'model-suite-2').should('not.be.disabled');
    evaluationsPage.findBenchmarkSuiteAction('duplicate', 'model-suite-2').should('be.visible');
    evaluationsPage.findBenchmarkSuiteAction('delete', 'model-suite-2').click();

    evaluationsPage.findBenchmarkSuiteDeleteModal().should('be.visible');
    evaluationsPage
      .findBenchmarkSuiteDeleteModal()
      .should('contain.text', 'The Model suite 2 collection will be permanently deleted.');
    evaluationsPage.findBenchmarkSuiteDeleteCancel().click();
    evaluationsPage.findBenchmarkSuiteDeleteModal().should('not.exist');
  });

  it('should disable editing a benchmark suite after it has been run', () => {
    const collections = mockBenchmarkSuiteCollections().map((collection) =>
      collection.resource.id === 'model-suite-2'
        ? { ...collection, status: { run_count: 1 } }
        : collection,
    );
    initIntercepts({ collections });

    evaluationsPage.visitEvaluate(NAMESPACE);
    evaluationsPage.findBenchmarkSuiteMenu('model-suite-2').click();

    evaluationsPage.findBenchmarkSuiteAction('edit', 'model-suite-2').should('be.disabled');
  });
});

describe('Evaluations Page - Table', () => {
  const completedJob = mockEvaluationJob({
    id: 'eval-001',
    name: 'GPT4_Accuracy_Eval',
    state: 'completed',
    modelName: 'gpt-4',
    createdAt: '2026-03-15T09:00:00Z',
    benchmarkIds: ['truthfulqa_mc1'],
    providerId: 'lm_evaluation_harness',
    score: 0.85,
    scorePass: true,
    threshold: 0.7,
    benchmarkResults: [
      {
        id: 'truthfulqa_mc1',
        provider_id: 'lm_evaluation_harness',
        metrics: { accuracy: 0.85 },
        test: { primary_score: 0.85, threshold: 0.7, pass: true },
      },
    ],
  });

  const runningJob = mockEvaluationJob({
    id: 'eval-002',
    name: 'Claude_Safety_Eval',
    state: 'running',
    modelName: 'claude-3-opus',
    createdAt: '2026-03-16T14:30:00Z',
    benchmarkIds: ['harmful_request_refusal'],
    providerId: 'safety_eval_suite',
  });

  const failedJob = mockEvaluationJob({
    id: 'eval-003',
    name: 'Llama_Benchmark_Eval',
    state: 'failed',
    modelName: 'llama-3',
    createdAt: '2026-03-14T08:00:00Z',
    benchmarkIds: ['hellaswag'],
    providerId: 'lm_evaluation_harness',
  });

  beforeEach(() => {
    initIntercepts({ jobs: [completedJob, runningJob, failedJob] });
  });

  it('should display the evaluations table with correct rows', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEvaluationsTable().should('exist');
    evaluationsPage.findEvaluationRow(0).should('exist');
    evaluationsPage.findEvaluationRow(1).should('exist');
    evaluationsPage.findEvaluationRow(2).should('exist');
  });

  it('should show a queue-assigned pending evaluation as Queued and filter it', () => {
    const queuedJob = mockEvaluationJob({
      id: 'eval-004',
      name: 'Queued_Eval',
      state: 'pending',
      modelName: 'llama-3',
      createdAt: '2026-03-17T08:00:00Z',
      benchmarkIds: ['hellaswag'],
      providerId: 'lm_evaluation_harness',
    });
    queuedJob.hardware_config = { queue: { name: 'gpu-default' } };
    initIntercepts({ jobs: [queuedJob, runningJob] });

    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findStatusLabel(0).should('contain.text', 'Queued');

    evaluationsPage.findFilterTypeToggle().click();
    evaluationsPage.findFilterTypeOption('status').click();
    evaluationsPage.findStatusFilterToggle().click();
    evaluationsPage.findStatusFilterOption('queued').click();
    evaluationsPage.findEvaluationRow(0).should('contain.text', 'Queued_Eval');
    evaluationsPage.findEvaluationRow(1).should('not.exist');
  });

  it('should show a pending profile-mode evaluation as Queued when its hardware profile is queue-backed', () => {
    const profileModeJob = mockEvaluationJob({
      id: 'eval-profile-queued',
      name: 'Profile_Queued_Eval',
      state: 'pending',
      modelName: 'llama-3',
      createdAt: '2026-03-17T08:00:00Z',
      benchmarkIds: ['hellaswag'],
      providerId: 'lm_evaluation_harness',
    });
    profileModeJob.hardware_config = { hardware_profile_name: 'gpu-profile' };
    initIntercepts({
      jobs: [profileModeJob, runningJob],
      info: {
        hardware_profiles: [
          {
            name: 'gpu-profile',
            scheduling_type: 'queue',
            queue_name: 'gpu-profile-queue',
            identifiers: [],
          },
        ],
      },
    });

    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findStatusLabel(0).should('contain.text', 'Queued');

    evaluationsPage.findFilterTypeToggle().click();
    evaluationsPage.findFilterTypeOption('status').click();
    evaluationsPage.findStatusFilterToggle().click();
    evaluationsPage.findStatusFilterOption('queued').click();
    evaluationsPage.findEvaluationRow(0).should('contain.text', 'Profile_Queued_Eval');
    evaluationsPage.findEvaluationRow(1).should('not.exist');
  });

  it('should show a link to results on completed evaluations', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    // Table sorts by date desc: row 0 = running (Mar 16), row 1 = completed (Mar 15)
    evaluationsPage.findEvaluationLink(1).should('exist');
    evaluationsPage.findEvaluationLink(1).click();
    cy.url().should('include', `/results/${completedJob.resource.id}`);
  });

  it('should display the toolbar with filters and compare button', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEvaluationsTableToolbar().should('exist');
    evaluationsPage.findFilterTypeToggle().should('exist');
    evaluationsPage.findFilterTextField().should('exist');
    evaluationsPage.findCompareButton().should('exist');
    evaluationsPage.findEmptyStatePrimaryAction().should('not.exist');
  });
});

describe('Evaluations Page - Empty state', () => {
  beforeEach(() => {
    initIntercepts({ jobs: [] });
  });

  it('should display the empty state when no evaluations exist', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEmptyState().should('exist');
    evaluationsPage
      .findEmptyStateBody()
      .should(
        'contain.text',
        'No evaluation runs exist in this project. To get started, run a curated evaluation from the Gallery tab.',
      );
    evaluationsPage.findEmptyStatePrimaryAction().should('have.text', 'View gallery');
    evaluationsPage.findEmptyStateCreateCollectionButton().should('have.text', 'Create collection');
    evaluationsPage.findEmptyStateImportCollectionButton().should('have.text', 'Import collection');
  });

  it('should navigate to the Gallery tab when clicking the empty state action', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEmptyStatePrimaryAction().click();
    evaluationsPage.findGalleryTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findGalleryContent().should('exist');
    cy.url().should('include', `/evaluation/${NAMESPACE}?tab=gallery`);
  });

  it('should create a collection from the empty state', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEmptyStateCreateCollectionButton().click();
    cy.url().should('include', `/evaluation/${NAMESPACE}/create/collections/new`);
  });

  it('should open import from the empty state', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findEmptyStateImportCollectionButton().should('be.enabled').click();
    evaluationsPage.findImportCollectionModal().should('be.visible');
  });
});

describe('Evaluations Page - Collections empty state', () => {
  beforeEach(() => {
    initIntercepts({ jobs: [], collections: [] });
  });

  it('should render the collections empty state with the design copy and actions', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findEvaluateTab().click();

    evaluationsPage.findCollectionsEmptyState().should('exist');
    evaluationsPage
      .findCollectionsEmptyStateBody()
      .should(
        'contain.text',
        'Create a benchmark collection to group benchmarks and pass criteria, or start with a curated collection in the gallery.',
      );
    evaluationsPage.findCollectionsEmptyStatePrimaryAction().should('have.text', 'View gallery');
    evaluationsPage
      .findCollectionsEmptyStateCreateButton()
      .should('have.text', 'Create collection');
    evaluationsPage
      .findCollectionsEmptyStateImportButton()
      .should('have.text', 'Import collection')
      .and('be.enabled');
    // Filter-empty messaging keeps its existing copy.
    evaluationsPage.findCollectionsEmptyState().should('not.contain.text', 'No collections found');
    // The filter/sort toolbar is hidden when there are no collections at all.
    evaluationsPage.findBenchmarkSuitesFilterToolbar().should('not.exist');
  });

  it('should navigate to the Gallery from the collections empty state', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findEvaluateTab().click();
    evaluationsPage.findCollectionsEmptyStatePrimaryAction().click();

    evaluationsPage.findGalleryTab().should('have.attr', 'aria-selected', 'true');
    evaluationsPage.findGalleryContent().should('exist');
    cy.url().should('include', `/evaluation/${NAMESPACE}?tab=gallery`);
  });

  it('should open import from the collections empty state', () => {
    evaluationsPage.visit(NAMESPACE);
    evaluationsPage.findEvaluateTab().click();
    evaluationsPage.findCollectionsEmptyStateImportButton().click();
    evaluationsPage.findImportCollectionModal().should('be.visible');
  });
});

describe('Evaluations Page - Unavailable (unhealthy)', () => {
  beforeEach(() => {
    initIntercepts({ health: mockEvalHubHealth({ available: false }) });
  });

  it('should display the evaluations unavailable state', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findUnavailableEmptyState().should('exist');
    evaluationsPage.findUnavailableEmptyState().should('contain.text', 'Evaluations unavailable');
    evaluationsPage.findEvaluationsTable().should('not.exist');
  });
});

describe('Evaluations Page - Invalid project', () => {
  beforeEach(() => {
    initIntercepts();
  });

  it('should display the invalid project state for an unknown namespace', () => {
    evaluationsPage.visitInvalidProject('nonexistent-project');
    evaluationsPage.findInvalidProjectState().should('exist');
    evaluationsPage.findInvalidProjectState().should('contain.text', 'nonexistent-project');
  });
});

describe('Evaluations Page - No projects', () => {
  beforeEach(() => {
    initIntercepts({ namespaces: [] });
  });

  it('should display the no projects state', () => {
    evaluationsPage.visitNoProjects();
    evaluationsPage.findNoProjectsState().should('exist');
    evaluationsPage.findNoProjectsState().should('contain.text', 'No projects');
    evaluationsPage
      .findNoProjectsState()
      .should('contain.text', 'To create an evaluation, first create a project.');
  });
});

describe('Evaluations Page - Redirect behavior', () => {
  beforeEach(() => {
    initIntercepts();
  });

  it('should redirect from root to the preferred namespace', () => {
    evaluationsPage.visitRoot();
    cy.url().should('include', `/evaluation/${NAMESPACE}`);
  });
});

describe('Evaluations Page - Status labels', () => {
  const preStartFailedJob = mockEvaluationJob({
    id: 'eval-pre-start',
    name: 'PreStart_Failure_Eval',
    state: 'failed',
    modelName: 'test-model',
    createdAt: '2026-03-14T08:00:00Z',
    benchmarkIds: ['mmlu'],
    providerId: 'lm_evaluation_harness',
    // No started_at on any benchmark — failure occurred before evaluation began
    benchmarkStatuses: [{ id: 'mmlu', benchmark_index: 0, status: 'failed' }],
    statusMessage: 'Admission error: insufficient resources',
    statusMessageCode: 'admission_error',
    statusMessageOrigin: 'server',
  });

  const runtimeFailedJob = mockEvaluationJob({
    id: 'eval-runtime-fail',
    name: 'Runtime_Failure_Eval',
    state: 'failed',
    modelName: 'test-model',
    createdAt: '2026-03-13T08:00:00Z',
    benchmarkIds: ['hellaswag'],
    providerId: 'lm_evaluation_harness',
    // started_at is set — failure occurred during benchmark execution
    benchmarkStatuses: [
      { id: 'hellaswag', benchmark_index: 0, status: 'failed', started_at: '2026-03-13T08:05:00Z' },
    ],
    statusMessage: 'Benchmark execution failed',
  });

  const partiallyFailedJob = mockEvaluationJob({
    id: 'eval-partial',
    name: 'Partial_Failure_Eval',
    state: 'partially_failed',
    modelName: 'test-model',
    createdAt: '2026-03-12T08:00:00Z',
    benchmarkIds: ['mmlu', 'hellaswag'],
    providerId: 'lm_evaluation_harness',
    benchmarkStatuses: [
      { id: 'mmlu', benchmark_index: 0, status: 'completed', started_at: '2026-03-12T08:05:00Z' },
      { id: 'hellaswag', benchmark_index: 1, status: 'failed', started_at: '2026-03-12T08:10:00Z' },
    ],
  });

  beforeEach(() => {
    initIntercepts({ jobs: [preStartFailedJob, runtimeFailedJob, partiallyFailedJob] });
  });

  it('should show "Not started" badge for a pre-start failure with no benchmark started_at', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    // Table sorts by date desc: row 0 = preStart (Mar 14), row 1 = runtime (Mar 13), row 2 = partial (Mar 12)
    evaluationsPage.findStatusLabel(0).should('have.text', 'Not started');
  });

  it('should show "Failed" badge for a runtime failure where benchmarks started', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findStatusLabel(1).should('have.text', 'Failed');
  });

  it('should show "Failed" badge for a partially_failed job', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.findStatusLabel(2).should('have.text', 'Failed');
  });
});

describe('Evaluations Page - Status modal', () => {
  const preStartFailedJob = mockEvaluationJob({
    id: 'eval-pre-start',
    name: 'PreStart_Failure_Eval',
    state: 'failed',
    modelName: 'test-model',
    createdAt: '2026-03-14T08:00:00Z',
    benchmarkIds: ['mmlu'],
    providerId: 'lm_evaluation_harness',
    benchmarkStatuses: [{ id: 'mmlu', benchmark_index: 0, status: 'failed' }],
    statusMessage: 'Admission error: insufficient resources',
    statusMessageOrigin: 'server',
  });

  const runtimeFailedJob = mockEvaluationJob({
    id: 'eval-runtime-fail',
    name: 'Runtime_Failure_Eval',
    state: 'failed',
    modelName: 'test-model',
    createdAt: '2026-03-13T08:00:00Z',
    benchmarkIds: ['hellaswag'],
    providerId: 'lm_evaluation_harness',
    benchmarkStatuses: [
      { id: 'hellaswag', benchmark_index: 0, status: 'failed', started_at: '2026-03-13T08:05:00Z' },
    ],
    statusMessage: 'Benchmark execution failed',
  });

  beforeEach(() => {
    initIntercepts({ jobs: [preStartFailedJob, runtimeFailedJob] });
  });

  it('should open the status modal when clicking the status badge', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.clickStatusBadge(0);
    evaluationsPage.findStatusModal().should('exist');
  });

  it('should show "Not started" badge in modal for a pre-start failure', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    // row 0 = pre-start (Mar 14)
    evaluationsPage.clickStatusBadge(0);
    evaluationsPage.findStatusModalBadge('failed').should('have.text', 'Not started');
  });

  it('should show "Failed" badge in modal for a runtime failure', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    // row 1 = runtime failure (Mar 13)
    evaluationsPage.clickStatusBadge(1);
    evaluationsPage.findStatusModalBadge('failed').should('have.text', 'Failed');
  });

  it('should show the queued presentation in the modal for a queue-assigned pending evaluation', () => {
    const queuedJob = mockEvaluationJob({
      id: 'eval-queued-modal',
      name: 'Queued_Modal_Eval',
      state: 'pending',
      modelName: 'llama-3',
      createdAt: '2026-03-17T08:00:00Z',
      benchmarkIds: ['hellaswag'],
      providerId: 'lm_evaluation_harness',
    });
    queuedJob.hardware_config = { queue: { name: 'gpu-default' } };
    initIntercepts({ jobs: [queuedJob] });

    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.clickStatusBadge(0);
    evaluationsPage.findStatusModal().should('exist');
    // The label testid carries the raw state ('pending'); the derived display state is Queued.
    evaluationsPage.findStatusModalBadge('pending').should('have.text', 'Queued');
    evaluationsPage
      .findStatusModalBenchmarkNameHeader()
      .should('contain.text', 'Waiting for quota in gpu-default');
    evaluationsPage
      .findStatusModalDescription()
      .should('contain.text', 'Waiting for resources to become available');
  });
});

describe('Evaluations Page - Failure summary scroll', () => {
  // Long enough to overflow both the 3-line clamp and the 10lh expanded cap.
  const LONG_FAILURE_MESSAGE = Array.from(
    { length: 40 },
    (_, i) =>
      `${
        i + 1
      }. Benchmark execution failed because the eval harness timed out waiting for the model server to accept connections.`,
  ).join(' ');

  const longFailedJob = mockEvaluationJob({
    id: 'eval-long-failure',
    name: 'Long_Failure_Eval',
    state: 'failed',
    modelName: 'test-model',
    createdAt: '2026-03-14T08:00:00Z',
    benchmarkIds: ['mmlu'],
    providerId: 'lm_evaluation_harness',
    benchmarkStatuses: [{ id: 'mmlu', benchmark_index: 0, status: 'failed' }],
    statusMessage: LONG_FAILURE_MESSAGE,
  });

  beforeEach(() => {
    initIntercepts({ jobs: [longFailedJob] });
  });

  it('should clamp the collapsed failure summary and scroll the expanded summary inside the modal', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.clickStatusBadge(0);
    evaluationsPage.findStatusModal().should('exist');

    // Collapsed: clamped, and the toggle only renders when the component's
    // real-browser truncation check (scrollHeight > clientHeight) fires.
    evaluationsPage.findFailureSummaryText().should('have.class', 'm-clamped');
    evaluationsPage.findFailureSummaryToggle().should('have.text', 'Show more');

    evaluationsPage.findFailureSummaryToggle().click();

    // Expanded: capped at 10lh, content overflows the cap, and the region
    // actually scrolls (RHAI-10244). Re-query after the click — saved chains
    // do not re-run their queries once other commands have been enqueued.
    evaluationsPage.findFailureSummaryText().should('have.class', 'm-expanded');
    evaluationsPage.findFailureSummaryText().should('have.attr', 'role', 'region');
    evaluationsPage.findFailureSummaryText().should('have.attr', 'tabindex', '0');
    evaluationsPage.findFailureSummaryText().then(($el) => {
      const el = $el[0];
      expect(getComputedStyle(el).maxHeight, 'expanded summary is height-capped').to.not.equal(
        'none',
      );
      expect(el.scrollHeight, 'content overflows the expanded cap').to.be.greaterThan(
        el.clientHeight,
      );
      el.scrollTop = 50;
      expect(el.scrollTop, 'expanded summary scrolls').to.be.greaterThan(0);
    });
    evaluationsPage.findFailureSummaryToggle().should('have.text', 'Show less');
  });

  it('should scroll the modal body when the viewport is too short to fit the modal', () => {
    evaluationsPage.visitRuns(NAMESPACE);
    evaluationsPage.clickStatusBadge(0);
    evaluationsPage.findStatusModal().should('exist');
    evaluationsPage.findFailureSummaryToggle().click();
    evaluationsPage.findFailureSummaryText().should('have.class', 'm-expanded');

    // Shrink the viewport after the modal is open so the a11y check in visit()
    // still runs at the default size.
    cy.viewport(1000, 480);

    // The header stack (flex-shrink: 0) plus the floored tab content now exceed
    // the modal body, so the body must overflow and scroll — the content below
    // the header stack stays reachable instead of being clipped (RHAI-10244).
    evaluationsPage.findStatusModalBody().then(($el) => {
      const el = $el[0];
      expect(el.scrollHeight, 'modal body overflows on a short viewport').to.be.greaterThan(
        el.clientHeight,
      );
      el.scrollTop = 40;
      expect(el.scrollTop, 'modal body scrolls').to.be.greaterThan(0);
    });

    // The tab content holds its min-height floor rather than collapsing to zero.
    // Assert geometry — Cypress's covered-by visibility heuristic is unreliable
    // inside the nested scrolled modal.
    evaluationsPage.findStatusModalTabContent().then(($el) => {
      expect(
        $el[0].getBoundingClientRect().height,
        'tab content is not collapsed',
      ).to.be.greaterThan(0);
    });
  });
});
/* eslint-enable camelcase */
