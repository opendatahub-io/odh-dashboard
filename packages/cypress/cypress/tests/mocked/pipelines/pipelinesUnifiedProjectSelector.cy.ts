/* eslint-disable camelcase */
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import {
  buildMockPipeline,
  buildMockExperimentKF,
  buildMockRunKF,
  buildMockRecurringRunKF,
} from '@odh-dashboard/internal/__mocks__';
import {
  mockGetArtifactsResponse,
  mockedArtifactsResponse,
} from '@odh-dashboard/internal/__mocks__/mlmd/mockGetArtifacts';
import {
  mockGetExecutions,
  mockedGetExecutions,
} from '@odh-dashboard/internal/__mocks__/mlmd/mockGetExecutions';
import { GetExecutionsByIDRequest } from '@odh-dashboard/internal/__mocks__/third_party/mlmd';
import { configIntercept, dspaIntercepts } from './intercepts';
import { initMlmdIntercepts } from './mlmdUtils';
import { ProjectModel } from '../../../utils/models';
import { appChrome } from '../../../pages/appChrome';
import { activeRunsTable, createRunPage, pipelineRunsGlobal } from '../../../pages/pipelines';
import { artifactsTable } from '../../../pages/pipelines/artifacts';
import { executionPage } from '../../../pages/pipelines/executions';
import { verifyRelativeURL } from '../../../utils/url';

const projectA = 'test-project-name';
const projectB = 'second-project-name';
const projects = [projectA, projectB];
const sections = ['definitions', 'runs', 'schedules', 'artifacts', 'executions'] as const;
type Section = (typeof sections)[number];

const route = (section: Section, namespace: string) =>
  `/develop-train/pipelines/${section === 'schedules' ? 'runs' : section}/${namespace}${
    section === 'schedules' ? '/schedules' : ''
  }`;

const expectScope = (section: Section, namespace: string) => {
  verifyRelativeURL(route(section, namespace));
  pipelineRunsGlobal.findWorkingProjectSelector().should('contain.text', namespace);
  pipelineRunsGlobal.findProjectSelect().should('not.exist');
  pipelineRunsGlobal.findContent().should('contain.text', `${namespace} ${section}`);
  pipelineRunsGlobal
    .findContent()
    .should('not.contain.text', `${namespace === projectA ? projectB : projectA} ${section}`);
};

const initIntercepts = () => {
  configIntercept();
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList(
      projects.map((namespace) =>
        mockProjectK8sResource({ k8sName: namespace, displayName: namespace }),
      ),
    ),
  );
  projects.forEach((namespace) => {
    dspaIntercepts(namespace);
    initMlmdIntercepts(namespace);
    createRunPage.mockGetExperiments(namespace, [buildMockExperimentKF()]);
    createRunPage.mockGetPipelines(namespace, [
      buildMockPipeline({
        pipeline_id: `${namespace}-pipeline`,
        display_name: `${namespace} definitions`,
      }),
    ]);
    createRunPage.mockGetPipelineVersions(namespace, [], `${namespace}-pipeline`);
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs',
      { path: { namespace, serviceName: 'dspa' } },
      {
        runs: [buildMockRunKF({ run_id: `${namespace}-run`, display_name: `${namespace} runs` })],
        total_size: 1,
      },
    );
    cy.interceptOdh(
      'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns',
      { path: { namespace, serviceName: 'dspa' } },
      {
        recurringRuns: [
          buildMockRecurringRunKF({
            recurring_run_id: `${namespace}-schedule`,
            display_name: `${namespace} schedules`,
          }),
        ],
        total_size: 1,
      },
    );
    const artifact = mockedArtifactsResponse.artifacts[0];
    artifactsTable.mockGetArtifacts(
      namespace,
      mockGetArtifactsResponse({
        artifacts: [
          {
            ...artifact,
            customProperties: {
              ...artifact.customProperties,
              display_name: { stringValue: `${namespace} artifacts` },
            },
          },
        ],
      }),
    );
    const execution = {
      ...mockedGetExecutions.executions[1],
      id: namespace === projectA ? 288 : 388,
      customProperties: { display_name: { stringValue: `${namespace} executions` } },
    };
    cy.interceptOdh(
      'POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetExecutionsByID',
      { path: { namespace, serviceName: 'dspa' } },
      mockGetExecutions({ executions: [execution] }),
    ).as(`${namespace}-execution-detail`);
    cy.interceptOdh(
      'POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetExecutions',
      { path: { namespace, serviceName: 'dspa' } },
      mockGetExecutions({ executions: [execution] }),
    );
  });
};

describe('Pipelines unified project selection', () => {
  beforeEach(initIntercepts);

  sections.forEach((section) => {
    it(`scopes ${section} to the masthead project and retains it on reload`, () => {
      cy.visitWithLogin(route(section, projectA));
      expectScope(section, projectA);
      cy.testA11y();
      if (section === 'runs') {
        activeRunsTable.getRowByName(`${projectA} runs`).findCheckbox().check();
      }

      pipelineRunsGlobal.selectWorkingProject(projectB);
      if (section === 'schedules') {
        verifyRelativeURL(route('runs', projectB));
        pipelineRunsGlobal.findSchedulesTab().click();
      }
      expectScope(section, projectB);
      if (section === 'runs') {
        activeRunsTable.getRowByName(`${projectB} runs`).findCheckbox().should('not.be.checked');
        pipelineRunsGlobal.findCompareRunsButton().should('have.attr', 'aria-disabled', 'true');
      }

      cy.reload();
      expectScope(section, projectB);
    });

    it(`does not fall back to accessible resources for an unavailable ${section} project`, () => {
      cy.visitWithLogin(route(section, projectA));
      expectScope(section, projectA);

      cy.visitWithLogin(route(section, 'unavailable-project'));
      pipelineRunsGlobal.findContent().should('contain.text', 'Project not found');
      verifyRelativeURL(route(section, 'unavailable-project'));
      projects.forEach((namespace) => {
        pipelineRunsGlobal.findContent().should('not.contain.text', `${namespace} ${section}`);
      });
      cy.testA11y();
    });
  });

  it('honors a project deep link over the saved project', () => {
    cy.visitWithLogin(route('definitions', projectA));
    expectScope('definitions', projectA);
    pipelineRunsGlobal.selectWorkingProject(projectB);
    expectScope('definitions', projectB);
    cy.visitWithLogin(route('definitions', projectA));
    expectScope('definitions', projectA);
  });

  it('drops an execution detail id when the masthead project changes', () => {
    cy.visitWithLogin(route('executions', projectA));
    expectScope('executions', projectA);
    executionPage.findEntryByLink(`${projectA} executions`).click();
    verifyRelativeURL(`${route('executions', projectA)}/288`);
    cy.wait(`@${projectA}-execution-detail`).then(({ request }) => {
      expect(request.url).to.contain(`/${projectA}/dspa/`);
      expect(
        GetExecutionsByIDRequest.decode(new Uint8Array(request.body).slice(5)).executionIds,
      ).to.deep.equal([288]);
    });
    pipelineRunsGlobal.findContent().should('contain.text', `${projectA} executions`);

    pipelineRunsGlobal.selectWorkingProject(projectB);
    expectScope('executions', projectB);
    pipelineRunsGlobal.findContent().should('not.contain.text', 'Custom properties');
    executionPage.findEntryByLink(`${projectB} executions`).click();
    verifyRelativeURL(`${route('executions', projectB)}/388`);
    cy.wait(`@${projectB}-execution-detail`).then(({ request }) => {
      expect(request.url).to.contain(`/${projectB}/dspa/`);
      expect(
        GetExecutionsByIDRequest.decode(new Uint8Array(request.body).slice(5)).executionIds,
      ).to.deep.equal([388]);
    });
    pipelineRunsGlobal
      .findContent()
      .should('contain.text', `${projectB} executions`)
      .and('not.contain.text', `${projectA} executions`);
  });

  it('keeps project scope across Pipelines navigation and Back/Forward', () => {
    cy.visitWithLogin(route('definitions', projectA));
    expectScope('definitions', projectA);
    pipelineRunsGlobal.selectWorkingProject(projectB);
    expectScope('definitions', projectB);

    pipelineRunsGlobal.navigate();
    activeRunsTable
      .getRowByName(`${projectB} runs`)
      .findColumnName(`${projectB} runs`)
      .should('be.visible');
    pipelineRunsGlobal.findWorkingProjectSelector().should('contain.text', projectB);
    verifyRelativeURL(route('runs', projectB));

    appChrome
      .findNavItem({ name: 'Artifacts', rootSection: 'Develop & train', subSection: 'Pipelines' })
      .click();
    expectScope('artifacts', projectB);
    appChrome
      .findNavItem({ name: 'Executions', rootSection: 'Develop & train', subSection: 'Pipelines' })
      .click();
    expectScope('executions', projectB);

    pipelineRunsGlobal.selectWorkingProject(projectA);
    expectScope('executions', projectA);
    cy.go('back');
    expectScope('artifacts', projectB);
    cy.go('forward');
    expectScope('executions', projectA);
  });
});
