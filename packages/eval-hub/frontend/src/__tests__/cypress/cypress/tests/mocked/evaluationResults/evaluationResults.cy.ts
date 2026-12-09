/* eslint-disable camelcase */
import type { Namespace } from 'mod-arch-core';
import { mockNamespace } from '~/__mocks__/mockNamespace';
import { mockUserSettings } from '~/__mocks__/mockUserSettings';
import { mockProvider } from '~/__mocks__/mockProvider';
import {
  mockEvaluationJob,
  mockSingleEvaluationJob,
  mockCollectionEvaluationJob,
  mockGuideLLMEvaluationJob,
} from '~/__mocks__/mockEvaluationJob';
import { evaluationResultsPage } from '~/__tests__/cypress/cypress/pages/evaluationResults';
import { CLIENT_API_VERSION } from '~/__tests__/cypress/cypress/support/commands/api';
import type { EvaluationJob } from '~/app/types';

const NAMESPACE = 'test-namespace';
const providers = [
  mockProvider({
    id: 'safety_eval_suite',
    title: 'Safety Evaluation Suite',
    benchmarks: [
      {
        id: 'harmful_request_refusal',
        name: 'Harmful request refusal',
        description: 'Tests refusal of harmful prompts.',
        category: 'safety',
      },
      { id: 'toxigen', name: 'Toxigen', category: 'safety' },
      { id: 'toxicity_risk', name: 'Toxicity risk', category: 'safety' },
      { id: 'ethical_alignment', name: 'Ethical alignment', category: 'safety' },
      { id: 'winobias', name: 'WinoBias', category: 'safety' },
      { id: 'adversarial_robustness', name: 'Adversarial robustness', category: 'security' },
    ],
  }),
  mockProvider({
    benchmarks: [
      {
        id: 'truthfulqa_mc1',
        name: 'TruthfulQA MC1',
        description: 'Multiple-choice truthfulness evaluation.',
        category: 'truthfulness',
      },
      { id: 'truthfulqa_gen', name: 'TruthfulQA generative', category: 'truthfulness' },
    ],
  }),
  mockProvider({
    id: 'guidellm',
    name: 'guidellm',
    title: 'GuideLLM',
    benchmarks: [
      {
        id: 'quick_perf_test',
        name: 'Quick performance snapshot',
        description: 'Fast sweep-based evaluation with limited samples.',
        category: 'performance',
        metrics: ['requests_per_second', 'mean_ttft_ms', 'mean_itl_ms'],
      },
    ],
  }),
];

type HandlersProps = {
  namespaces?: Namespace[];
  job?: EvaluationJob;
};

const initIntercepts = ({
  namespaces = [mockNamespace({ name: NAMESPACE })],
  job,
}: HandlersProps = {}) => {
  cy.interceptApi(
    'GET /api/:apiVersion/user',
    { path: { apiVersion: CLIENT_API_VERSION } },
    mockUserSettings({ userId: 'test-user' }),
  );

  cy.interceptApi(
    'GET /api/:apiVersion/namespaces',
    { path: { apiVersion: CLIENT_API_VERSION } },
    namespaces,
  );

  cy.interceptApi(
    'GET /api/:apiVersion/evaluations/providers',
    { path: { apiVersion: CLIENT_API_VERSION } },
    providers,
  );

  if (job) {
    cy.interceptApi(
      'GET /api/:apiVersion/evaluations/jobs/:jobId',
      { path: { apiVersion: CLIENT_API_VERSION, jobId: job.resource.id } },
      job,
    );
  }
};

const initLogIntercepts = (jobId: string, truncated: boolean) => {
  cy.intercept(
    {
      method: 'GET',
      pathname: `/eval-hub/api/${CLIENT_API_VERSION}/evaluations/jobs/${jobId}/logs`,
    },
    (request) => {
      request.reply({
        statusCode: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'x-log-truncated': request.query.tail_lines === '-1' ? String(truncated) : 'false',
        },
        body: '2026-03-01 09:00:00 - main - INFO - Evaluation log output',
      });
    },
  ).as('jobLogs');

  cy.intercept(
    {
      method: 'GET',
      pathname: `/eval-hub/api/${CLIENT_API_VERSION}/evaluations/jobs/${jobId}/benchmarks/0/logs`,
    },
    (request) => {
      request.reply({
        statusCode: 200,
        headers: {
          'content-type': 'text/plain; charset=utf-8',
          'x-log-truncated': request.query.tail_lines === '-1' ? String(truncated) : 'false',
        },
        body: '2026-03-01 09:00:00 - benchmark - INFO - Benchmark log output',
      });
    },
  ).as('benchmarkLogs');
};

describe('Evaluation Results Page - Single Benchmark', () => {
  const singleJob = mockSingleEvaluationJob();

  beforeEach(() => {
    initIntercepts({ job: singleJob });
  });

  it('should display evaluation name and metadata', () => {
    evaluationResultsPage.visit(NAMESPACE, singleJob.resource.id);
    evaluationResultsPage.findTitle().should('contain.text', 'ToxicityDetect_Eval_Claude');
    evaluationResultsPage.findMetadata().should('exist');
    evaluationResultsPage.findMetadata().should('contain.text', 'claude-3-opus');
  });

  it('should link to the Runs tab from the breadcrumb', () => {
    evaluationResultsPage.visit(NAMESPACE, singleJob.resource.id);
    evaluationResultsPage
      .findRunsBreadcrumb()
      .should('have.attr', 'href', `/evaluation/${NAMESPACE}?tab=runs`);
  });

  it('should display evaluation score', () => {
    evaluationResultsPage.visit(NAMESPACE, singleJob.resource.id);
    evaluationResultsPage.findScoreValue().should('contain.text', '30%');
  });

  it('should display the benchmark summary with primary metric, threshold, and outcome', () => {
    evaluationResultsPage.visit(NAMESPACE, singleJob.resource.id);
    evaluationResultsPage.findSingleBenchmarkSummary().should('exist');
    evaluationResultsPage.findSingleBenchmarkPrimaryMetric().should('contain.text', 'Refusal rate');
    evaluationResultsPage.findSingleBenchmarkThreshold().should('contain.text', '50%');
    evaluationResultsPage
      .findSingleBenchmarkPassLabel('harmful_request_refusal', 0)
      .should('contain.text', 'Fail');
    evaluationResultsPage.findBenchmarkDetails('harmful_request_refusal', 0).should('not.exist');
  });

  it('should not display benchmarks grid for single evaluation', () => {
    evaluationResultsPage.visit(NAMESPACE, singleJob.resource.id);
    evaluationResultsPage.findBenchmarksGrid().should('not.exist');
  });
});

describe('Evaluation Results Page - Inline Benchmarks', () => {
  const inlineJob = mockCollectionEvaluationJob();
  inlineJob.resource.id = 'eval-job-inline-five';
  inlineJob.collection = undefined;
  inlineJob.benchmarks = [0, 2, 3, 4, 5].map((index) => inlineJob.benchmarks![index]);
  inlineJob.results.benchmarks = [0, 2, 3, 4, 5].map(
    (index) => inlineJob.results.benchmarks![index],
  );

  beforeEach(() => {
    initIntercepts({ job: inlineJob });
  });

  it('should expand the grid and show details for the fifth benchmark', () => {
    evaluationResultsPage.visit(NAMESPACE, inlineJob.resource.id);
    evaluationResultsPage.findBenchmarkCard('harmful_request_refusal', 0).should('exist');
    evaluationResultsPage.findBenchmarkCard('toxigen', 1).should('exist');
    evaluationResultsPage.findBenchmarkCard('toxicity_risk', 2).should('exist');
    evaluationResultsPage.findBenchmarkCard('ethical_alignment', 3).should('exist');
    evaluationResultsPage.findBenchmarkCard('winobias', 4).should('not.exist');

    evaluationResultsPage.findViewMoreButton().should('contain.text', 'View more (1)').click();

    evaluationResultsPage.findBenchmarkCard('winobias', 4).should('exist').click();
    evaluationResultsPage.findBenchmarkDetails('winobias', 4).should('exist');
  });
});

describe('Evaluation Results Page - Collection', () => {
  const collectionJob = mockCollectionEvaluationJob();
  collectionJob.status.benchmarks = collectionJob.benchmarks!.map((benchmark, index) => ({
    id: benchmark.id,
    // eslint-disable-next-line camelcase
    benchmark_index: index,
    status: 'completed',
  }));

  beforeEach(() => {
    initIntercepts({ job: collectionJob });
  });

  it('should display evaluation name and the number of benchmark thresholds met', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findTitle().should('contain.text', 'ToxicityDet_Claude');
    evaluationResultsPage.findCollectionResultSummary().should('contain.text', 'Collection result');
    evaluationResultsPage
      .findCollectionThresholdCount()
      .should('contain.text', '6 / 8 met thresholds');
    evaluationResultsPage.findCollectionCategoryCount('safety').should('contain.text', '3/5');
    evaluationResultsPage.findCollectionCategoryCount('truthfulness').should('contain.text', '2/2');
    evaluationResultsPage.findCollectionCategoryCount('security').should('contain.text', '1/1');
    evaluationResultsPage.findScoreValue().should('not.exist');
  });

  it('should scroll from the summary to individual benchmark results', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    cy.window().then((window) => {
      const scrollToResults = cy.spy(window.Element.prototype, 'scrollIntoView');
      evaluationResultsPage.findReviewResultsLink().click();
      cy.wrap(scrollToResults).should('have.been.calledWithMatch', {
        behavior: 'smooth',
        block: 'start',
      });
    });
    cy.location('pathname').should(
      'eq',
      `/evaluation/${NAMESPACE}/results/${collectionJob.resource.id}`,
    );
    evaluationResultsPage
      .findBenchmarksGrid()
      .should('contain.text', 'Explore individual benchmark results');
  });

  it('should show all benchmarks in the selected category', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findBenchmarksGrid().should('exist');
    evaluationResultsPage.findCollectionCategoryTab('safety').should('contain.text', 'Safety 3/5');
    evaluationResultsPage.findBenchmarkCard('harmful_request_refusal', 0).should('exist');
    evaluationResultsPage.findBenchmarkCard('toxigen', 2).should('exist');
    evaluationResultsPage.findBenchmarkCard('toxicity_risk', 3).should('exist');
    evaluationResultsPage.findBenchmarkCard('ethical_alignment', 4).should('exist');
    evaluationResultsPage.findBenchmarkCard('winobias', 5).should('exist');
    evaluationResultsPage.findBenchmarkCard('truthfulqa_mc1', 1).should('not.exist');
    evaluationResultsPage.findViewMoreButton().should('not.exist');
    evaluationResultsPage
      .findBenchmarkCard('harmful_request_refusal', 0)
      .should('contain.text', 'harmful_request_refusal · Safety Evaluation Suite')
      .and('not.contain.text', 'Tests refusal of harmful prompts.');
    evaluationResultsPage
      .findBenchmarkScore('harmful_request_refusal', 0)
      .should('have.text', '95%');
    evaluationResultsPage
      .findBenchmarkThreshold('harmful_request_refusal', 0)
      .should('contain.text', '80%');
  });

  it('should show pass/fail labels on benchmark cards', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage
      .findBenchmarkPassLabel('harmful_request_refusal', 0)
      .should('contain.text', 'Pass');
    evaluationResultsPage.findBenchmarkPassLabel('toxicity_risk', 3).should('contain.text', 'Fail');
  });

  it('should show the selected benchmark summary beneath the active category cards', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);

    evaluationResultsPage.findBenchmarkDetails('harmful_request_refusal', 0).should('exist');
    evaluationResultsPage.findCollectionBenchmarkSummary().within(() => {
      evaluationResultsPage.findCollectionBenchmarkCategory().should('contain.text', 'Safety');
      evaluationResultsPage.findBenchmarkTitle().should('contain.text', 'Harmful request refusal');
      evaluationResultsPage
        .findCollectionBenchmarkPrimaryMetric()
        .should('contain.text', 'Refusal rate');
      evaluationResultsPage
        .findSelectedBenchmarkScore()
        .should('be.visible')
        .and('have.text', '95%');
      evaluationResultsPage
        .findCollectionBenchmarkThreshold()
        .should('be.visible')
        .and('contain.text', '80%');
    });
    evaluationResultsPage
      .findCollectionBenchmarkSummary()
      .should('contain.text', 'Tests refusal of harmful prompts.');
    evaluationResultsPage.findScoreValue().should('not.exist');
  });

  it('should switch category tabs and show the matching benchmark details', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findCollectionCategoryTab('truthfulness').click();
    evaluationResultsPage.findBenchmarkCard('harmful_request_refusal', 0).should('not.be.visible');
    evaluationResultsPage.findBenchmarkCard('truthfulqa_mc1', 1).should('exist');
    evaluationResultsPage.findBenchmarkCard('truthfulqa_gen', 7).should('exist');
    evaluationResultsPage.findBenchmarkDetails('truthfulqa_mc1', 1).should('exist');
    evaluationResultsPage
      .findCollectionBenchmarkSummary()
      .should('contain.text', 'Multiple-choice truthfulness evaluation.');
    evaluationResultsPage.findCollectionCategoryTab('security').click();
    evaluationResultsPage.findBenchmarkCard('adversarial_robustness', 6).should('exist');
    evaluationResultsPage.findBenchmarkDetails('adversarial_robustness', 6).should('exist');
    evaluationResultsPage
      .findCollectionBenchmarkSummary()
      .should('contain.text', 'Adversarial robustness');
  });

  it('should show benchmark details when clicking a card', () => {
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findCollectionCategoryTab('truthfulness').click();
    evaluationResultsPage.findBenchmarkCard('truthfulqa_gen', 7).click();
    evaluationResultsPage.findBenchmarkDetails('truthfulqa_gen', 7).should('exist');
    evaluationResultsPage
      .findCollectionBenchmarkSummary()
      .should('contain.text', 'TruthfulQA generative');
  });

  it('should keep the benchmark cards in view when selecting another result', () => {
    cy.viewport(900, 600);
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findBenchmarkCard('winobias', 5).scrollIntoView();

    evaluationResultsPage.findPrimaryAppContainer().then(($container) => {
      const initialScrollTop = $container[0].scrollTop;
      expect(initialScrollTop).to.be.greaterThan(100);

      evaluationResultsPage.findBenchmarkCard('winobias', 5).click({ scrollBehavior: false });
      evaluationResultsPage.findBenchmarkDetails('winobias', 5).should('exist');
      evaluationResultsPage
        .findPrimaryAppContainer()
        .invoke('scrollTop')
        .should('be.greaterThan', initialScrollTop - 75);
    });
  });

  it('should keep the category tabs in view when switching categories', () => {
    cy.viewport(900, 600);
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findCollectionCategoryTab('safety').scrollIntoView();

    evaluationResultsPage.findPrimaryAppContainer().then(($container) => {
      const initialScrollTop = $container[0].scrollTop;
      expect(initialScrollTop).to.be.greaterThan(100);

      evaluationResultsPage
        .findCollectionCategoryTab('truthfulness')
        .click({ scrollBehavior: false });
      evaluationResultsPage.findBenchmarkDetails('truthfulqa_mc1', 1).should('exist');
      evaluationResultsPage
        .findPrimaryAppContainer()
        .invoke('scrollTop')
        .should('be.greaterThan', initialScrollTop - 100);

      evaluationResultsPage.findCollectionCategoryTab('security').click({ scrollBehavior: false });
      evaluationResultsPage.findBenchmarkDetails('adversarial_robustness', 6).should('exist');
      evaluationResultsPage
        .findPrimaryAppContainer()
        .invoke('scrollTop')
        .should('be.greaterThan', initialScrollTop - 100);
    });
  });

  it('should download all job logs without warning when the response is complete', () => {
    initLogIntercepts(collectionJob.resource.id, false);
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findViewLogButton().click();
    evaluationResultsPage.findEventLogModal().should('exist');
    cy.wait('@jobLogs').its('request.query.tail_lines').should('eq', '500');

    evaluationResultsPage.findDownloadLogsButton().click();
    cy.wait('@jobLogs').its('request.query.tail_lines').should('eq', '-1');
    evaluationResultsPage.findLogTruncationNotice().should('not.exist');
  });

  it('should download benchmark logs and warn when the response is truncated', () => {
    initLogIntercepts(collectionJob.resource.id, true);
    evaluationResultsPage.visit(NAMESPACE, collectionJob.resource.id);
    evaluationResultsPage.findViewLogButton().click();
    evaluationResultsPage.findEventLogModal().should('exist');
    cy.wait('@jobLogs').its('request.query.tail_lines').should('eq', '500');

    evaluationResultsPage.findBenchmarkLogSelector().click();
    evaluationResultsPage.findBenchmarkLogOption('harmful_request_refusal').click();
    cy.wait('@benchmarkLogs').its('request.query.tail_lines').should('eq', '500');
    evaluationResultsPage.findDownloadLogsButton().click();
    cy.wait('@benchmarkLogs').its('request.query.tail_lines').should('eq', '-1');
    evaluationResultsPage.findLogTruncationNotice().should('be.visible');
  });
});

describe('Evaluation Results Page - Non-percentage primary metric', () => {
  const guidellmJob = mockEvaluationJob({
    id: 'guidellm-constant-job',
    name: 'GuideLLM constant',
    benchmarkIds: ['constant'],
    providerId: 'guidellm',
    score: 41.377,
    threshold: 10,
    benchmarkResults: [
      {
        id: 'constant',
        provider_id: 'guidellm',
        metrics: { output_tokens_per_second: 41.377 },
        test: { primary_score: 41.377, threshold: 10, pass: true },
      },
    ],
  });
  guidellmJob.benchmarks![0].primary_score = {
    metric: 'output_tokens_per_second',
    lower_is_better: false,
  };

  beforeEach(() => {
    initIntercepts({ job: guidellmJob });
  });

  it('should display the result and threshold with the metric unit', () => {
    evaluationResultsPage.visit(NAMESPACE, guidellmJob.resource.id);
    evaluationResultsPage.findScoreValue().should('have.text', '41.38 output tokens/s');
    evaluationResultsPage
      .findSingleBenchmarkThreshold()
      .should('contain.text', '10 output tokens/s');
  });
});

describe('Evaluation Results Page - GuideLLM collection', () => {
  const guidellmJob = mockGuideLLMEvaluationJob();

  beforeEach(() => {
    initIntercepts({ job: guidellmJob });
  });

  it('should show measured performance metrics for the selected benchmark', () => {
    evaluationResultsPage.visit(NAMESPACE, guidellmJob.resource.id);

    evaluationResultsPage.findCollectionCategoryTab('performance').should('contain.text', '0/1');
    evaluationResultsPage
      .findBenchmarkCard('quick_perf_test', 0)
      .should('contain.text', 'Quick performance snapshot');
    evaluationResultsPage
      .findBenchmarkScore('quick_perf_test', 0)
      .should('have.text', '0.67 requests/s');
    evaluationResultsPage
      .findBenchmarkThreshold('quick_perf_test', 0)
      .should('contain.text', '1 requests/s');
    evaluationResultsPage
      .findCollectionBenchmarkSummary()
      .should('contain.text', 'Quick performance snapshot');
    evaluationResultsPage.findSelectedBenchmarkScore().should('not.exist');

    evaluationResultsPage.findGuideLLMMetric('mean_ttft_ms').should('contain.text', '137.22 ms');
    evaluationResultsPage.findGuideLLMMetric('mean_itl_ms').should('contain.text', '10.74 ms');
    evaluationResultsPage.findGuideLLMMetric('requests_per_second').should('contain.text', '0.67');
    evaluationResultsPage
      .findGuideLLMMetricsSummary()
      .should('not.contain.text', 'GPU utilization');
    evaluationResultsPage
      .findGuideLLMMetricsSummary()
      .should('not.contain.text', 'Performance profile details');
  });
});
