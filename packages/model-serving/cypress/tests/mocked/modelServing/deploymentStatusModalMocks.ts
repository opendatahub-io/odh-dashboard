import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  InferenceServiceModel,
  LLMInferenceServiceModel,
  ProjectModel,
  ServingRuntimeModel,
} from '@odh-dashboard/cypress/cypress/utils/models';
import { asProductAdminUser } from '@odh-dashboard/cypress/cypress/utils/mockUsers';

export const mockKServeStatusModal = (): {
  namespace: string;
  modelName: string;
  modelUid: string;
} => {
  const namespace = 'test-project';
  const modelName = 'test-serving-model';
  const modelUid = 'test-serving-model-uid';
  asProductAdminUser();
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: { [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' } },
    }),
  );
  cy.interceptOdh('GET /api/config', mockDashboardConfig({ disableKServe: false }));
  cy.interceptOdh('GET /api/components', null, []);
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([mockProjectK8sResource({ k8sName: namespace, enableKServe: true })]),
  );
  const model = mockInferenceServiceK8sResource({
    name: modelName,
    displayName: modelName,
    namespace,
  });
  cy.interceptK8sList(
    InferenceServiceModel,
    mockK8sResourceList([{ ...model, metadata: { ...model.metadata, uid: modelUid } }]),
  );
  cy.interceptK8sList(LLMInferenceServiceModel, mockK8sResourceList([]));
  cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));
  cy.intercept(
    { method: 'GET', pathname: `/api/k8s/api/v1/namespaces/${namespace}/pods` },
    {
      body: mockK8sResourceList([]),
    },
  );
  return { namespace, modelName, modelUid };
};
