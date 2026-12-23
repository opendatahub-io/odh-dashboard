/* eslint-disable camelcase */
import { buildMockRunKF } from '@odh-dashboard/internal/__mocks__/mockRunKF';
import { RuntimeStateKF } from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import type { PipelineRunKF } from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { ProjectModel } from '../../../utils/models';

export const projectName = 'autorag-project';
export const otherProjectName = 'retrieval-project';
export const projectDisplayName = 'AutoRAG project';
export const otherProjectDisplayName = 'Other AutoRAG project';
export const autoragPath = '/gen-ai-studio/autorag';

const mockStorageSecret = (namespace: string) => ({
  uuid: `${namespace}-storage`,
  name: `${namespace}-storage`,
  type: 's3',
  data: {
    AWS_ACCESS_KEY_ID: 'test-access-key',
    AWS_SECRET_ACCESS_KEY: 'test-secret-key',
    AWS_DEFAULT_REGION: 'us-east-1',
    AWS_S3_ENDPOINT: 'https://s3.example.com',
    AWS_S3_BUCKET: 'documents',
  },
});

export const mockAutoragRun = (namespace: string): PipelineRunKF =>
  buildMockRunKF({
    run_id: `${namespace}-run`,
    display_name: `${namespace} optimization`,
    description: `${namespace} description`,
    state: RuntimeStateKF.RUNNING,
    run_details: { task_details: [] },
    runtime_config: {
      parameters: {
        description: `${namespace} description`,
        maas_secret_name: `${namespace}-maas`,
        db_secret_name: `${namespace}-database`,
        input_data_secret_name: `${namespace}-storage`,
        input_data_bucket_name: 'documents',
        input_data_keys: ['knowledge.txt'],
        generation_models: ['generation-model'],
        embedding_models: ['embedding-model'],
      },
    },
  });

export const mockProjects = (names = [projectName, otherProjectName]): void => {
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList(
      names.map((name) =>
        mockProjectK8sResource({
          k8sName: name,
          displayName: name === projectName ? projectDisplayName : otherProjectDisplayName,
        }),
      ),
    ),
  );
};

export const initIntercepts = (): void => {
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({ autorag: true, genAiStudio: true, disablePipelines: false }),
  );
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: { [DataScienceStackComponent.DS_PIPELINES]: { managementState: 'Managed' } },
    }),
  );
  mockProjects();

  [projectName, otherProjectName].forEach((namespace) => {
    const run = mockAutoragRun(namespace);
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/pipeline-runs', query: { namespace } },
      { data: { runs: [run], total_size: 1, next_page_token: '' } },
    ).as(`${namespace}-runs`);
    cy.intercept(
      {
        method: 'GET',
        pathname: `/autorag/api/v1/pipeline-runs/${run.run_id}`,
        query: { namespace },
      },
      { data: run },
    ).as(`${namespace}-run`);
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/pipeline-server/status', query: { namespace } },
      { data: { status: 'ready' } },
    );
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/managed-pipelines', query: { namespace } },
      { data: { pipelines: [] } },
    );
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/secrets', query: { namespace } },
      { data: [mockStorageSecret(namespace)] },
    ).as(`${namespace}-secrets`);
    cy.intercept(
      { method: 'GET', pathname: '/autorag/api/v1/maas/subscriptions', query: { namespace } },
      { data: { subscriptions: [] } },
    );
  });
  cy.intercept('GET', '/autorag/api/v1/s3/files*', {
    data: {
      common_prefixes: [],
      contents: [],
      is_truncated: false,
      key_count: 0,
      max_keys: 1000,
    },
  });
  // Namespace discovery is not a competing project source in the hosted flow.
  cy.intercept('GET', '/autorag/api/v1/namespaces', { statusCode: 500 }).as('legacyNamespaces');
  cy.intercept('POST', '/autorag/api/v1/pipeline-runs*', { statusCode: 500 }).as('createRun');
};
