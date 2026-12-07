/* eslint-disable camelcase */
import { buildMockPipeline, buildMockPipelineVersion } from '@odh-dashboard/internal/__mocks__';
import { asProductAdminUser } from '../../../../utils/mockUsers';
import { createRunPage, pipelineRunsGlobal } from '../../../../pages/pipelines';
import { configIntercept, dspaIntercepts, projectsIntercept } from '../intercepts';

const RUN_FORM_SCROLL_CONTAINER = '#pipeline-run-form-content';

describe('Run form overlays at a short viewport', () => {
  it('portals the pipeline selector menu outside the run form scroll region', () => {
    cy.viewport(1280, 600);
    asProductAdminUser();

    const projectName = 'test-project-name';
    const mockPipelines = [0, 1, 2, 3, 4].map((i) =>
      buildMockPipeline({ display_name: `Test pipeline ${i}`, pipeline_id: `pipeline-${i}` }),
    );
    const mockPipelineVersion = buildMockPipelineVersion({
      pipeline_id: mockPipelines[0].pipeline_id,
    });

    configIntercept();
    dspaIntercepts(projectName);
    projectsIntercept([{ k8sName: projectName, displayName: 'Test project' }]);
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
      { path: { namespace: projectName, serviceName: 'dspa' } },
      { runs: [], total_size: 0 },
    );
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns',
      { path: { namespace: projectName, serviceName: 'dspa' } },
      { recurringRuns: [], total_size: 0 },
    );

    pipelineRunsGlobal.visit(projectName);

    createRunPage.mockGetExperiments(projectName, []);
    createRunPage.mockGetPipelines(projectName, mockPipelines);
    createRunPage.mockGetPipelineVersions(
      projectName,
      [mockPipelineVersion],
      mockPipelines[0].pipeline_id,
    );

    pipelineRunsGlobal.findCreateRunButton().click();
    createRunPage.find();

    // Pin the pipeline selector toggle near the bottom of the form scroll region so its
    // menu has to open downward across the overflow boundary.
    cy.get(RUN_FORM_SCROLL_CONTAINER).then(($scroll) => {
      cy.findByTestId('pipeline-selector-toggle').then(($toggle) => {
        const scroll = $scroll[0];
        scroll.scrollTop = 0;
        const regionBottom = scroll.getBoundingClientRect().bottom;
        const toggleBottomAtTop = $toggle[0].getBoundingClientRect().bottom;
        scroll.scrollTop = Math.max(0, toggleBottomAtTop - (regionBottom - 40));
      });
    });
    createRunPage.pipelineSelect.findToggleButton().click({ scrollBehavior: false });

    createRunPage.pipelineSelect.findSearchInput().should('be.visible');
    createRunPage.pipelineSelect
      .findResultTableList()
      .contains('Test pipeline 4')
      .should('be.visible')
      .and(($el) => {
        expect($el.closest(RUN_FORM_SCROLL_CONTAINER)).to.have.length(
          0,
          'pipeline menu is portaled outside the run form scroll region',
        );
      })
      .click();
    createRunPage.pipelineSelect.findToggleButton().should('contain.text', 'Test pipeline 4');
  });
});
