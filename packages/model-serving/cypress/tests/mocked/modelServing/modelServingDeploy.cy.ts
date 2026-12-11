import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import { mock404Error } from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockServingRuntimeK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeK8sResource';
import {
  mockServingRuntimeTemplateK8sResource,
  mockStandardModelServingTemplateK8sResources,
} from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import {
  IdentifierResourceType,
  KnownLabels,
  isGeneratedSecretName,
} from '@odh-dashboard/k8s-core';
import { ServingRuntimeModelType } from '@odh-dashboard/model-serving/shared/types';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import {
  mockGlobalScopedHardwareProfiles,
  mockHardwareProfile,
} from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import {
  mockConnectionTypeConfigMap,
  mockModelServingFields,
  mockOciConnectionTypeConfigMap,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  mockCustomSecretK8sResource,
  mockURISecretK8sResource,
  mockSecretK8sResource,
} from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockPVCK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPVCK8sResource';
import { mockResourceClaimTemplate } from '@odh-dashboard/k8s-core/__mocks__/mockResourceClaimTemplate';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import {
  initMockConnectionSecretIntercepts,
  initMockModelAuthIntercepts,
} from '@odh-dashboard/cypress/cypress/utils/modelServingUtils';
import {
  ResourceClaimTemplateModel,
  RoleBindingModel,
  RoleModel,
  SecretModel,
  ServiceAccountModel,
} from '@odh-dashboard/k8s-core/api/models';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  LLMInferenceServiceModel,
  ProjectModel,
  PVCModel,
  SelfSubjectAccessReviewModel,
  ServingRuntimeModel,
  TemplateModel,
} from '@odh-dashboard/cypress/cypress/utils/models';
import {
  modelServingGlobal,
  modelServingSection,
  modelServingWizard,
  modelServingWizardEdit,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { hardwareProfileSection } from '@odh-dashboard/cypress/cypress/pages/components/HardwareProfileSection';
import {
  ModelLocationSelectOption,
  ModelTypeLabel,
} from '@odh-dashboard/cypress/cypress/utils/modelServingConstants';

const initIntercepts = ({
  modelType,
  rejectAddSupportServingPlatformProject = false,
  vLLMDeploymentOnMaaS = false,
  hardwareProfileDRA = false,
  disableKServe = false,
}: {
  modelType?: ServingRuntimeModelType;
  rejectAddSupportServingPlatformProject?: boolean;
  vLLMDeploymentOnMaaS?: boolean;
  hardwareProfileDRA?: boolean;
  disableKServe?: boolean;
}) => {
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
        // Gen AI plugin registers PLUGIN_GEN_AI with this required component; without it the
        // save-as-ai-asset UI stays hidden while genAiStudio is still true in dashboard config.
        [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
      },
    }),
  );
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({
      disableNIMModelServing: true,
      disableKServe,
      disableLLMd: false,
      deploymentWizardYAMLViewer: true,
      vLLMDeploymentOnMaaS,
      genAiStudio: true,
      hardwareProfileDRA,
    }),
  );
  // used by addSupportServingPlatformProject
  cy.interceptOdh(
    'GET /api/namespaces/:namespace/:context',
    { path: { namespace: 'test-project', context: '*' } },
    rejectAddSupportServingPlatformProject ? { statusCode: 401 } : { applied: true },
  );

  cy.interceptOdh('GET /api/components', null, []);
  cy.interceptOdh('GET /api/connection-types', [
    mockConnectionTypeConfigMap({
      displayName: 'URI - v1',
      name: 'uri-v1',
      category: ['existing-category'],
      fields: [
        {
          type: 'uri',
          name: 'URI',
          envVar: 'URI',
          required: true,
          properties: {},
        },
      ],
    }),
    mockConnectionTypeConfigMap({
      displayName: 'S3',
      name: 's3',
      category: ['existing-category'],
      fields: mockModelServingFields,
    }),
    mockOciConnectionTypeConfigMap(),
  ]).as('getConnectionTypes');

  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'opendatahub' },
    mockK8sResourceList([
      mockGlobalScopedHardwareProfiles[0], // Small Profile
      mockGlobalScopedHardwareProfiles[1], // Large Profile
      mockHardwareProfile({
        name: 'nvidia-profile',
        displayName: 'NVIDIA GPU Profile',
        identifiers: [
          {
            displayName: 'CPU',
            identifier: 'cpu',
            minCount: '4',
            maxCount: '8',
            defaultCount: '4',
            resourceType: IdentifierResourceType.CPU,
          },
          {
            displayName: 'Memory',
            identifier: 'memory',
            minCount: '8Gi',
            maxCount: '16Gi',
            defaultCount: '8Gi',
            resourceType: IdentifierResourceType.MEMORY,
          },
          {
            displayName: 'GPU',
            identifier: 'nvidia.com/gpu',
            minCount: 1,
            maxCount: 4,
            defaultCount: 1,
            resourceType: IdentifierResourceType.ACCELERATOR,
          },
        ],
      }),
    ]),
  );

  cy.interceptK8sList(
    { model: SecretModel, ns: 'test-project' },
    mockK8sResourceList([
      mockURISecretK8sResource({ namespace: 'test-project' }),
      mockURISecretK8sResource({
        namespace: 'test-project',
        name: 'test-uri-secret-2',
        displayName: 'Test URI Secret 2',
      }),
    ]),
  );

  cy.interceptK8sList(
    TemplateModel,
    mockK8sResourceList(mockStandardModelServingTemplateK8sResources(), {
      namespace: 'opendatahub',
    }),
  );

  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([
      mockProjectK8sResource({
        enableKServe: !disableKServe,
      }),
    ]),
  );

  cy.interceptK8sList(PVCModel, mockK8sResourceList([mockPVCK8sResource({})]));

  cy.interceptK8s(
    'POST',
    {
      model: InferenceServiceModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: mockInferenceServiceK8sResource({
        name: 'test-model',
        modelType,
      }),
    },
  ).as('createInferenceService');

  cy.interceptK8s(
    'POST',
    {
      model: ServingRuntimeModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: mockServingRuntimeK8sResource({}),
    },
  ).as('createServingRuntime');

  cy.interceptK8s(
    'POST',
    {
      model: ServiceAccountModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: {
        apiVersion: 'v1',
        kind: 'ServiceAccount',
        metadata: { name: 'test-model-sa', namespace: 'test-project' },
      },
    },
  ).as('createServiceAccount');

  cy.interceptK8s(
    'POST',
    {
      model: RoleModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'Role',
        metadata: { name: 'test-model-view-role', namespace: 'test-project' },
      },
    },
  ).as('createRole');

  cy.interceptK8s(
    'POST',
    {
      model: RoleBindingModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: {
        apiVersion: 'rbac.authorization.k8s.io/v1',
        kind: 'RoleBinding',
        metadata: { name: 'test-model-view', namespace: 'test-project' },
      },
    },
  ).as('createRoleBinding');

  cy.interceptK8s(
    'POST',
    {
      model: SecretModel,
      ns: 'test-project',
    },
    {
      statusCode: 200,
      body: {
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: { name: 'test-model-token', namespace: 'test-project' },
      },
    },
  ).as('createSecret');

  cy.interceptK8s(
    'GET',
    {
      model: ServiceAccountModel,
      ns: 'test-project',
      name: 'test-model-sa',
    },
    {
      statusCode: 404,
      body: mock404Error({}),
    },
  ).as('getServiceAccount');

  cy.interceptK8s(
    'GET',
    {
      model: RoleModel,
      ns: 'test-project',
      name: 'test-model-view-role',
    },
    {
      statusCode: 404,
      body: mock404Error({}),
    },
  ).as('getRole');

  cy.interceptK8s(
    'GET',
    {
      model: RoleBindingModel,
      ns: 'test-project',
      name: 'test-model-view',
    },
    {
      statusCode: 404,
      body: mock404Error({}),
    },
  ).as('getRoleBinding');
};

describe('Model Serving Deploy Wizard', () => {
  it('Navigate into and out of the wizard', () => {
    initIntercepts({});
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    cy.url().should('include', 'ai-hub/models/deployments/deploy');
    cy.findByRole('heading', { name: 'Deploy a model' }).should('exist');
    cy.findByRole('button', { name: 'Cancel' }).click();
    modelServingWizard.findCancelButton().click();
    cy.url().should('include', 'ai-hub/models/deployments/deploy');
    cy.findByRole('button', { name: 'Cancel' }).click();
    modelServingWizard.findDiscardButton().click();
    cy.url().should(
      'eq',
      `${Cypress.config().baseUrl ?? ''}/ai-hub/models/deployments/test-project`,
    );

    modelServingSection.visit('test-project');
    modelServingSection.findDeployModelButton().click();
    cy.findByRole('heading', { name: 'Deploy a model' }).should('exist');
    cy.findByRole('button', { name: 'Cancel' }).click();
    modelServingWizard.findCancelButton().click();
    cy.url().should('not.include', 'projects/test-project?section=model-server');
    cy.findByRole('button', { name: 'Cancel' }).click();
    modelServingWizard.findDiscardButton().click();
    cy.url().should('include', 'projects/test-project?section=model-server');
  });

  it('Hides Predictive model type when KServe is disabled', () => {
    initIntercepts({ disableKServe: true });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.selectSingleServingModelButtonIfExists();
    modelServingGlobal.findDeployModelButton().click();

    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelTypeSelect().contains(ModelTypeLabel.GENERATIVE).should('exist');
    modelServingWizard
      .findModelTypeSelect()
      .contains(ModelTypeLabel.PREDICTIVE)
      .should('not.exist');
  });

  it('Create a new legacy generative deployment and submit', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.GENERATIVE, vLLMDeploymentOnMaaS: true });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).should('exist').click();
    modelServingWizard.findModelLocationSelect().should('exist');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
      .should('exist')
      .click();
    modelServingWizard.findExistingConnectionSelect().should('exist').click();
    modelServingWizard
      .findExistingConnectionSelectOption('Test URI Secret')
      .should('exist')
      .click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.exist');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    modelServingWizard.findAdvancedOptionsStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findModelDeploymentDescriptionInput().type('test-description');
    modelServingWizard.selectDeploymentMethodByKey('legacy');
    hardwareProfileSection.findSelect().should('contain.text', 'Small');

    // Generative has no model format select (they are all vLLM)
    modelServingWizard.findModelFormatSelect().should('not.exist');
    // verify next is disabled when no server selection has been made
    modelServingWizard.findModelServerAutoSelectRadio().should('not.be.checked');
    modelServingWizard
      .findServingRuntimeTemplateSearchSelector()
      .should('contain.text', 'Select a serving runtime template');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();

    modelServingWizard.selectGlobalScopedTemplateOption('vLLM NVIDIA');
    modelServingWizard.findNextButton().should('be.enabled');

    modelServingWizard.findNumReplicasInput().should('exist');
    modelServingWizard.findNumReplicasInputField().should('have.value', '1');
    modelServingWizard.findNumReplicasMinusButton().should('be.disabled');
    modelServingWizard.findNumReplicasPlusButton().click();
    modelServingWizard.findNumReplicasInputField().should('have.value', '2');
    modelServingWizard.findNumReplicasMinusButton().should('be.enabled');
    modelServingWizard.findNumReplicasInputField().clear().type('99');
    modelServingWizard.findNumReplicasInputField().should('have.value', '99');
    modelServingWizard.findNumReplicasPlusButton().should('be.disabled');

    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 3: Advanced Options
    // Model access & Token authentication
    modelServingWizard.findAdvancedOptionsStep().should('be.enabled');
    // Gen AI Studio is enabled by default
    modelServingWizard.findSaveAiAssetCheckbox().should('exist');
    modelServingWizard.findSaveAiAssetCheckbox().should('be.checked');
    modelServingWizard.findUseCaseInput().should('exist');
    modelServingWizard.findUseCaseInput().should('be.enabled');
    modelServingWizard.findUseCaseInput().type('test');

    modelServingWizard.findExternalRouteCheckbox().click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findTokenAuthenticationCheckbox().click();
    modelServingWizard.findTokenWarningAlert().should('exist');
    modelServingWizard.findTokenAuthenticationCheckbox().click();
    modelServingWizard.findSecretNameByIndex(0).should('have.value', 'default-name');
    modelServingWizard.findAddSecretButton().click();
    modelServingWizard.findSecretNameByIndex(1).should('have.value', 'default-name');
    modelServingWizard.findSecretNameAlert().should('exist');
    modelServingWizard.findSecretNameByIndex(1).clear().type('new-name');
    modelServingWizard.findSecretNameAlert().should('not.exist');
    modelServingWizard.findRemoveSecretByIndex(1).click();
    modelServingWizard.findSecretNameByIndex(0).clear();
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findSecretNameByIndex(0).clear().type('new name');

    modelServingWizard.findDeploymentStrategySection().should('exist');
    modelServingWizard.findDeploymentStrategyRollingOption().should('be.checked');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 4: Summary
    modelServingWizard.findReviewTokenSecrets().should('contain.text', 'Token Secrets');
    modelServingWizard.findReviewTokenSecretsValue().should('have.text', 'new name');
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // dry run request
    const expectedInferenceServiceBody = {
      metadata: {
        name: 'test-model',
        namespace: 'test-project',
        labels: {
          'opendatahub.io/dashboard': 'true',
          'opendatahub.io/genai-asset': 'true',
          'networking.kserve.io/visibility': 'exposed',
        },
        annotations: {
          'openshift.io/display-name': 'test-model',
          'openshift.io/description': 'test-description',
          'opendatahub.io/hardware-profile-namespace': 'opendatahub',
          'opendatahub.io/hardware-profile-name': 'small-profile',
          'opendatahub.io/model-type': 'generative',
          'security.opendatahub.io/enable-auth': 'true',
          'opendatahub.io/genai-use-case': 'test',
        },
      },
      spec: {
        predictor: {
          minReplicas: 99,
          maxReplicas: 99,
          deploymentStrategy: {
            type: 'RollingUpdate',
          },
          model: {
            modelFormat: {
              name: 'vLLM',
            },
            resources: {
              requests: {
                cpu: '4',
                memory: '8Gi',
              },
              limits: {
                cpu: '4',
                memory: '8Gi',
              },
            },
          },
        },
      },
    };

    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');

      // Check metadata separately
      expect(interception.request.body.metadata).to.containSubset(
        expectedInferenceServiceBody.metadata,
      );

      // Check spec structure without the model details
      expect(interception.request.body.spec.predictor.minReplicas).to.equal(99);
      expect(interception.request.body.spec.predictor.maxReplicas).to.equal(99);
      expect(interception.request.body.spec.predictor.deploymentStrategy.type).to.equal(
        'RollingUpdate',
      );

      // Check model format exists
      expect(interception.request.body.spec.predictor.model.modelFormat.name).to.equal('vLLM');
    });

    // Actual request
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model',
          annotations: {
            'opendatahub.io/apiProtocol': 'REST',
            'opendatahub.io/runtime-version': '1.0.0',
            'opendatahub.io/template-display-name': 'vLLM NVIDIA',
            'openshift.io/display-name': 'vLLM NVIDIA',
          },
          labels: { 'opendatahub.io/dashboard': 'true' },
          namespace: 'test-project',
        },
      });
      expect(interception.request.body.spec).to.containSubset({
        supportedModelFormats: [{ name: 'vLLM' }],
      });
    });

    // Actual request
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // the serving runtime should have been created
    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    // dry run request
    cy.wait('@createServiceAccount').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        apiVersion: 'v1',
        kind: 'ServiceAccount',
        metadata: {
          name: 'test-model-sa',
          namespace: 'test-project',
          ownerReferences: [{ kind: 'InferenceService' }],
        },
      });
    });

    //Actual request
    cy.wait('@createServiceAccount').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createServiceAccount.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); //1 dry run request and 1 actual request
    });

    //dry run request
    cy.wait('@createRole').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model-view-role',
          namespace: 'test-project',
          ownerReferences: [{ kind: 'InferenceService' }],
        },
        rules: [
          {
            verbs: ['get'],
            apiGroups: ['serving.kserve.io'],
            resources: ['inferenceservices'],
            resourceNames: ['test-model'],
          },
        ],
      });
    });

    //Actual request
    cy.wait('@createRole').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createRole.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); //1 dry run request and 1 actual request
    });

    cy.wait('@createRoleBinding').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model-view',
          namespace: 'test-project',
          ownerReferences: [{ kind: 'InferenceService' }],
        },
        roleRef: {
          apiGroup: 'rbac.authorization.k8s.io',
          kind: 'Role',
          name: 'test-model-view-role',
        },
        subjects: [{ kind: 'ServiceAccount', name: 'test-model-sa' }],
      });
    });

    //Actual request
    cy.wait('@createRoleBinding').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createRoleBinding.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); //1 dry run request and 1 actual request
    });

    //dry run request
    cy.wait('@createSecret').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        apiVersion: 'v1',
        kind: 'Secret',
        metadata: {
          name: 'new-name-test-model-sa',
          namespace: 'test-project',
          ownerReferences: [{ kind: 'InferenceService' }],
        },
      });
    });

    //Actual request
    cy.wait('@createSecret').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createSecret.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); //1 dry run request and 1 actual request
    });
  });

  it('Create a new predictive deployment and submit', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).should('exist');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findModelLocationSelect().should('exist');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
      .should('exist')
      .click();
    modelServingWizard.findExistingConnectionSelect().should('exist').click();
    modelServingWizard
      .findExistingConnectionSelectOption('Test URI Secret')
      .should('exist')
      .click();
    modelServingWizard.findExistingConnectionValue().should('have.value', 'Test URI Secret');
    modelServingWizard.findSaveConnectionCheckbox().should('not.exist');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    modelServingWizard.findAdvancedOptionsStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findAdvancedOptionsStep().should('be.disabled');
    hardwareProfileSection.findSelect().click();
    hardwareProfileSection.selectProfileContaining('Large Profile');

    modelServingWizard.findNextButton().should('be.disabled');
    // select runtime first to ignore any autoselect logic
    modelServingWizard.findServingRuntimeTemplateSearchSelector().should('exist');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelect().should('exist');
    modelServingWizard.findModelFormatSelectOption('vLLM').should('not.exist');
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 3: Advanced Options
    // Model access & Token authentication
    modelServingWizard.findAdvancedOptionsStep().should('be.enabled');

    modelServingWizard.findSaveAiAssetCheckbox().should('not.exist');
    modelServingWizard.findUseCaseInput().should('not.exist');

    modelServingWizard.findExternalRouteCheckbox().click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findTokenAuthenticationCheckbox().click();
    modelServingWizard.findTokenWarningAlert().should('exist');

    //Configuration Parameters
    modelServingWizard.findRuntimeArgsTextBox().type('--arg=value1');
    modelServingWizard.findEnvVariablesCheckbox().should('exist').click();
    modelServingWizard.findAddVariableButton().should('exist').click();
    modelServingWizard.findEnvVariableName('0').clear().type('valid_name');
    modelServingWizard.findEnvVariableValue('0').type('test-value');

    modelServingWizard.findDeploymentStrategySection().should('exist');
    modelServingWizard.findDeploymentStrategyRecreateOption().click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 4: Summary

    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // dry run request
    const expectedPredictiveInferenceServiceBody = {
      metadata: {
        name: 'test-model',
        namespace: 'test-project',
        labels: {
          'opendatahub.io/dashboard': 'true',
          'networking.kserve.io/visibility': 'exposed',
        },
        annotations: {
          'openshift.io/display-name': 'test-model',
          'opendatahub.io/hardware-profile-namespace': 'opendatahub',
          'opendatahub.io/hardware-profile-name': 'large-profile',
          'opendatahub.io/model-type': 'predictive',
        },
      },
      spec: {
        predictor: {
          deploymentStrategy: {
            type: 'Recreate',
          },
          model: {
            modelFormat: {
              name: 'openvino_ir',
              version: 'opset1',
            },
            args: ['--arg=value1'],
            env: [{ name: 'valid_name', value: 'test-value' }],
            resources: {
              requests: {
                cpu: '4',
                memory: '8Gi',
              },
              limits: {
                cpu: '4',
                memory: '8Gi',
              },
            },
          },
        },
      },
    };

    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');

      // Check metadata separately
      expect(interception.request.body.metadata).to.containSubset(
        expectedPredictiveInferenceServiceBody.metadata,
      );

      // Check spec structure
      expect(interception.request.body.spec.predictor.model.modelFormat.name).to.equal(
        'openvino_ir',
      );
      expect(interception.request.body.spec.predictor.model.modelFormat.version).to.equal('opset1');
      expect(interception.request.body.spec.predictor.deploymentStrategy.type).to.equal('Recreate');
    });

    // Actual request
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    // dry run request
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model',
          annotations: {
            'opendatahub.io/apiProtocol': 'REST',
            'opendatahub.io/runtime-version': '1.0.0',
            'opendatahub.io/template-display-name': 'OpenVINO',
            'openshift.io/display-name': 'OpenVINO',
          },
          labels: { 'opendatahub.io/dashboard': 'true' },
          namespace: 'test-project',
        },
      });
      expect(interception.request.body.spec).to.containSubset({
        supportedModelFormats: [{ name: 'openvino_ir', version: 'opset1' }],
      });
    });

    // Actual request
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // the serving runtime should have been created
    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });
  });

  it('Block deploying with a newly selected project-scoped DRA hardware profile once its claim template is removed', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE, hardwareProfileDRA: true });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'test-project' },
      mockK8sResourceList([
        mockHardwareProfile({
          name: 'project-dra-profile',
          displayName: 'Project DRA Profile',
          namespace: 'test-project',
          dra: { resourceClaimTemplateName: 'single-gpu' },
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: ResourceClaimTemplateModel, ns: 'test-project' },
      mockK8sResourceList([mockResourceClaimTemplate({ name: 'single-gpu' })]),
    ).as('resourceClaimTemplates');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).click();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
    modelServingWizard.findExistingConnectionSelect().click();
    modelServingWizard.findExistingConnectionSelectOption('Test URI Secret').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').click();
    cy.wait('@resourceClaimTemplates');
    hardwareProfileSection.findHardwareProfileSearchSelector().click();
    hardwareProfileSection.selectProjectScopedProfile(/Project DRA Profile/);
    hardwareProfileSection.findClaimTemplateMissingError().should('not.exist');
    modelServingWizard.findNextButton().should('be.enabled');

    cy.wsK8s(
      'DELETED',
      ResourceClaimTemplateModel,
      mockResourceClaimTemplate({ name: 'single-gpu' }),
    );

    hardwareProfileSection
      .findClaimTemplateMissingError()
      .should(
        'contain.text',
        'The claim template single-gpu does not exist in this project. Ask your administrator to create it, or select a different hardware profile.',
      );
    modelServingWizard.findNextButton().should('be.disabled');
    cy.testA11y();
  });

  it('Do not deploy KServe model when user cannot edit namespace (only one serving platform enabled)', () => {
    // If only one platform is enabled, project platform selection has not happened yet and patching the namespace with the platform happens at deploy time.
    initIntercepts({
      modelType: ServingRuntimeModelType.PREDICTIVE,
      rejectAddSupportServingPlatformProject: true,
    });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // test filling in minimum required fields
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();
    modelServingWizard.findUrilocationInput().should('exist').type('https://test');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    // select runtime first to ignore any autoselect logic
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // test submitting form, an error should appear
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // dry run request
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });

    // dry run request
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });

    // error message validation
    modelServingWizard.findErrorMessageAlert().should('be.visible').contains('Error');

    // the serving runtime should NOT have been created
    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(1); // 1 dry-run request only
    });

    // the inference service should NOT have been created
    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(1); // 1 dry-run request only
    });
  });

  it('disables token authentication and external route while keeping environment variables editable when rolebinding creation is not allowed', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
      const { resourceAttributes } = req.body.spec;
      const allowed = !(
        resourceAttributes.group === 'rbac.authorization.k8s.io' &&
        resourceAttributes.resource === 'rolebindings' &&
        resourceAttributes.verb === 'create'
      );

      req.reply(mockSelfSubjectAccessReview({ ...resourceAttributes, allowed }));
    }).as('createSelfSubjectAccessReview');
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
      .should('exist')
      .click();
    modelServingWizard.findExistingConnectionSelect().should('exist').click();
    modelServingWizard
      .findExistingConnectionSelectOption('Test URI Secret')
      .should('exist')
      .click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    hardwareProfileSection.findSelect().click();
    hardwareProfileSection.selectProfileContaining('Large Profile');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizard.findExternalRouteCheckbox().should('be.visible').and('be.disabled');
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.visible').and('be.disabled');
    modelServingWizard.findEnvVariablesCheckbox().should('be.enabled').click();
    modelServingWizard.findAddVariableButton().should('be.enabled').click();
    modelServingWizard.findEnvVariableName('0').clear().type('CUSTOM_ENV');
    modelServingWizard.findEnvVariableValue('0').type('test-value');

    modelServingWizard.findEnvVariablesCheckbox().should('be.checked');
    modelServingWizard.findEnvVariableName('0').should('have.value', 'CUSTOM_ENV');
    modelServingWizard.findEnvVariableValue('0').should('have.value', 'test-value');
  });

  it('Check Kserve Auth Section', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model Source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();
    modelServingWizard.findUrilocationInput().should('exist').type('https://test');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    // Step 2: Model Deployment
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    // Step 3: Advanced Options
    // check external route, token should be checked and no alert
    modelServingWizard.findTokenAuthenticationCheckbox().should('exist');
    modelServingWizard.findExternalRouteCheckbox().should('exist').click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    cy.findAllByText(
      'The actual tokens will be created and displayed when the model server is configured.',
    ).should('be.visible');
    modelServingWizard.findTokenAuthenticationCheckbox().should('exist').click();
    modelServingWizard.findTokenWarningAlert().should('be.visible');
  });

  it('Check path error in KServe Wizard', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model Source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.disabled');

    modelServingWizard.findModelLocationSelect().should('exist');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();

    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');

    modelServingWizard.findUrilocationInput().should('exist').type('https://test');
    // Trigger blur event to activate validation
    modelServingWizard.findUrilocationInput().blur();
    modelServingWizard.findUrilocationInputError().should('not.exist');
    modelServingWizard.findNextButton().should('be.enabled');
    modelServingWizard.findUrilocationInput().clear();

    modelServingWizard.findUrilocationInput().type('test-model/');
    // Trigger blur event to activate validation
    modelServingWizard.findUrilocationInput().blur();
    modelServingWizard.findUrilocationInputError().should('be.visible').contains('Invalid URI');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findUrilocationInput().clear();

    // Check with root path
    modelServingWizard.findUrilocationInput().type('/');
    // Trigger blur event to activate validation
    modelServingWizard.findUrilocationInput().blur();
    modelServingWizard.findUrilocationInputError().should('be.visible').contains('Invalid URI');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findUrilocationInput().clear();

    // Check path with special characters
    modelServingWizard.findUrilocationInput().type('invalid/path/@#%#@%');
    // Trigger blur event to activate validation
    modelServingWizard.findUrilocationInput().blur();
    modelServingWizard.findUrilocationInputError().should('be.visible').contains('Invalid URI');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findUrilocationInput().clear();

    // Check path with extra slashes in between
    modelServingWizard.findUrilocationInput().type('invalid/path///test');
    // Trigger blur event to activate validation
    modelServingWizard.findUrilocationInput().blur();
    modelServingWizard.findUrilocationInputError().should('be.visible').contains('Invalid URI');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findUrilocationInput().clear();

    modelServingWizard.findUrilocationInput().type('https://test');
    modelServingWizard.findNextButton().should('be.enabled');
  });

  it('Check environment variables validation in KServe Wizard', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model Source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();
    modelServingWizard.findUrilocationInput().should('exist').type('https://test');
    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findNextButton().should('be.enabled').click();
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.selectGlobalScopedTemplateOption('Caikit');
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Verify submit is enabled before testing env vars
    modelServingWizard.findNextButton().should('be.enabled');

    // Add environment variable with invalid name
    modelServingWizard.findEnvVariablesCheckbox().click();
    modelServingWizard.findAddVariableButton().click();
    modelServingWizard.findEnvVariableName('0').type('1invalid-name');
    cy.findByText(
      'Environment variable name must start with a letter or underscore and contain only letters, numbers, and underscores',
    ).should('be.visible');
    // Verify submit is disabled with invalid env var
    modelServingWizard.findNextButton().should('be.disabled');

    // Test invalid env var name with special characters
    modelServingWizard.findEnvVariableName('0').clear().type('invalid@name');
    cy.findByText(
      'Environment variable name must start with a letter or underscore and contain only letters, numbers, and underscores',
    ).should('be.visible');
    // Verify submit is disabled with invalid env var
    modelServingWizard.findNextButton().should('be.disabled');

    // Test valid env var name
    modelServingWizard.findEnvVariableName('0').clear().type('VALID_NAME');
    cy.findByText(
      'Environment variable name must start with a letter or underscore and contain only letters, numbers, and underscores',
    ).should('not.exist');
    // Verify submit is enabled with valid env var
    modelServingWizard.findNextButton().should('be.enabled');
  });

  it('Deploy OCI Model and check paste functionality', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    cy.interceptK8sList(
      SecretModel,
      mockK8sResourceList([
        mockCustomSecretK8sResource({
          type: 'kubernetes.io/dockerconfigjson',
          namespace: 'test-project',
          name: 'test-secret',
          annotations: {
            'opendatahub.io/connection-type': 'oci-v1',
            'openshift.io/display-name': 'Test Secret',
          },
          data: {
            '.dockerconfigjson':
              'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
            OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
            ACCESS_TYPE: 'WyJQdWxsIl0',
          },
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model Source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findBackButton().should('be.disabled');
    modelServingWizard.findCancelButton().should('be.enabled');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
      .should('exist')
      .click();
    modelServingWizard.findExistingConnectionValue().should('have.value', 'Test Secret');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findOCIModelURI().click();
    modelServingWizard.findOCIModelURI().trigger('paste', {
      clipboardData: {
        getData: () => 'https://test.io/organization/test-model:latest',
      },
    });
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 2: Model Deployment
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 3: Advanced Options
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 4: Summary
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // dry run request for ServingRuntime
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model',
          annotations: {
            'opendatahub.io/apiProtocol': 'REST',
            'opendatahub.io/runtime-version': '1.0.0',
            'opendatahub.io/template-display-name': 'OpenVINO',
            'openshift.io/display-name': 'OpenVINO',
          },
          labels: { 'opendatahub.io/dashboard': 'true' },
          namespace: 'test-project',
        },
      });
      expect(interception.request.body.spec).to.containSubset({
        supportedModelFormats: [{ name: 'openvino_ir', version: 'opset1' }],
      });
    });

    // dry run request for InferenceService
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        apiVersion: 'serving.kserve.io/v1beta1',
        kind: 'InferenceService',
        metadata: {
          name: 'test-model',
          namespace: 'test-project',
          annotations: {
            'openshift.io/display-name': 'test-model',
            'opendatahub.io/model-type': 'predictive',
          },
          labels: {
            'opendatahub.io/dashboard': 'true',
          },
        },
        spec: {
          predictor: {
            minReplicas: 1,
            maxReplicas: 1,
            model: {
              modelFormat: { name: 'openvino_ir', version: 'opset1' },
              runtime: 'test-model',
            },
          },
        },
      });
    });

    // Actual request for ServingRuntime
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // Actual request for InferenceService
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // Verify both requests were made
    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });
  });

  it('Deploy model with PVC', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );
    cy.interceptK8s(
      'GET',
      { model: SecretModel, ns: 'test-project', name: 'test-model-token' },
      {
        statusCode: 200,
        body: {
          apiVersion: 'v1',
          kind: 'Secret',
          metadata: { name: 'test-model-token', namespace: 'test-project' },
          data: { token: btoa('test-token') },
        },
      },
    ).as('getTokenSecret');

    cy.intercept(
      'GET',
      '**/namespaces/test-project/persistentvolumeclaims?labelSelector=opendatahub.io%2Fdashboard%3Dtrue',
      mockK8sResourceList([
        mockPVCK8sResource({
          name: 'test-pvc',
          namespace: 'test-project',
          displayName: 'Test PVC',
          storageClassName: 'openshift-default-sc',
          annotations: {
            'dashboard.opendatahub.io/model-name': 'test-model',
            'dashboard.opendatahub.io/model-path': 'test-path',
          },
          labels: {
            'opendatahub.io/dashboard': 'true',
          },
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    // Step 1: Model Source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findBackButton().should('be.disabled');
    modelServingWizard.findCancelButton().should('be.enabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.PVC)
      .should('exist')
      .click();
    modelServingWizard.findPVCSelectValue().should('have.value', 'Test PVC');
    modelServingWizard.findPVCPathPrefix().should('contain.text', 'pvc://test-pvc/');
    modelServingWizard.findLocationPathInput().should('have.value', 'test-path');
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 2: Model Deployment
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.findGlobalScopedTemplateOption('OpenVINO').should('exist').click();
    modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 3: Advanced Options
    modelServingWizard.findNextButton().should('be.enabled').click();
    //Step 4: Summary
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // dry run request for ServingRuntime
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          name: 'test-model',
          annotations: {
            'opendatahub.io/apiProtocol': 'REST',
            'opendatahub.io/runtime-version': '1.0.0',
            'opendatahub.io/template-display-name': 'OpenVINO',
            'openshift.io/display-name': 'OpenVINO',
          },
          labels: { 'opendatahub.io/dashboard': 'true' },
          namespace: 'test-project',
        },
      });
      expect(interception.request.body.spec).to.containSubset({
        supportedModelFormats: [{ name: 'openvino_ir', version: 'opset1' }],
      });
    });

    // dry run request for InferenceService
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        apiVersion: 'serving.kserve.io/v1beta1',
        kind: 'InferenceService',
        metadata: {
          name: 'test-model',
          namespace: 'test-project',
          annotations: {
            'openshift.io/display-name': 'test-model',
            'opendatahub.io/model-type': 'predictive',
          },
          labels: {
            'opendatahub.io/dashboard': 'true',
          },
        },
        spec: {
          predictor: {
            minReplicas: 1,
            maxReplicas: 1,
            model: {
              modelFormat: { name: 'openvino_ir', version: 'opset1' },
              runtime: 'test-model',
            },
          },
        },
      });
    });

    // Actual request for ServingRuntime
    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // Actual request for InferenceService
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    // Verify both requests were made
    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });
  });

  it('Edit an existing predictive deployment', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        mockInferenceServiceK8sResource({
          modelType: ServingRuntimeModelType.PREDICTIVE,
          hasExternalRoute: true,
          secretName: 'test-uri-secret',
          hardwareProfileName: 'large-profile',
          hardwareProfileNamespace: 'opendatahub',
          description: 'test-description',
          resources: {
            requests: {
              cpu: '4',
              memory: '8Gi',
            },
            limits: {
              cpu: '8',
              memory: '16Gi',
            },
          },
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([
        mockServingRuntimeK8sResource({
          scope: 'global',
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test Inference Service').findKebabAction('Edit').click();

    // Step 1: Model source
    modelServingWizardEdit.findModelLocationSelect().should('exist');
    modelServingWizardEdit
      .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
      .should('exist');
    modelServingWizardEdit.findExistingConnectionSelect().should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Test URI Secret');
    modelServingWizardEdit.findSaveConnectionCheckbox().should('not.exist');
    modelServingWizardEdit.findModelSourceStep().should('be.enabled');
    modelServingWizardEdit.findNextButton().should('be.enabled');

    modelServingWizardEdit
      .findModelTypeSelect()
      .should('have.text', ModelTypeLabel.PREDICTIVE)
      .should('be.disabled');

    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    modelServingWizardEdit
      .findModelDeploymentDescriptionInput()
      .should('contain.text', 'test-description');
    modelServingWizardEdit.findModelDeploymentStep().should('be.enabled');
    modelServingWizardEdit.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizardEdit.findNextButton().should('be.enabled');

    modelServingWizardEdit
      .findModelDeploymentNameInput()
      .should('have.value', 'Test Inference Service');
    modelServingWizardEdit.findModelDeploymentNameInput().type('test-model');
    hardwareProfileSection.findSelect().should('be.visible');
    hardwareProfileSection.findSelect().should('contain.text', 'Large Profile');
    modelServingWizardEdit.findServingRuntimeTemplateSearchSelector().should('exist');
    modelServingWizardEdit
      .findServingRuntimeTemplateSearchSelector()
      .should('contain.text', 'OpenVINO');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 3: Advanced options
    modelServingWizardEdit.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizardEdit.findExternalRouteCheckbox().should('be.checked');
    modelServingWizardEdit.findTokenAuthenticationCheckbox().click();
    modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'default-name');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    modelServingWizardEdit.findUpdateDeploymentButton().should('be.enabled').click();
  });

  it('Edit an existing legacy generative deployment', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.GENERATIVE, vLLMDeploymentOnMaaS: true });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        mockInferenceServiceK8sResource({
          modelType: ServingRuntimeModelType.GENERATIVE,
          hasExternalRoute: true,
          secretName: 'test-uri-secret',
          hardwareProfileName: 'small-profile',
          hardwareProfileNamespace: 'opendatahub',
          description: 'test-description',
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([
        mockServingRuntimeK8sResource({
          scope: 'global',
          templateDisplayName: 'vLLM NVIDIA',
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test Inference Service').findKebabAction('Edit').click();

    // Step 1: Model source
    modelServingWizardEdit.findModelLocationSelect().should('exist');
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Test URI Secret');
    modelServingWizardEdit.findModelSourceStep().should('be.enabled');
    modelServingWizardEdit.findNextButton().should('be.enabled');

    modelServingWizardEdit
      .findModelTypeSelect()
      .should('have.text', ModelTypeLabel.GENERATIVE)
      .should('be.disabled');

    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    modelServingWizardEdit
      .findModelDeploymentDescriptionInput()
      .should('contain.text', 'test-description');
    modelServingWizardEdit
      .findDeploymentMethodRadio('legacy')
      .should('be.disabled')
      .should('be.checked');
    modelServingWizardEdit.findModelDeploymentStep().should('be.enabled');
    modelServingWizardEdit.findNextButton().should('be.enabled');

    modelServingWizardEdit
      .findModelDeploymentNameInput()
      .should('have.value', 'Test Inference Service');
    hardwareProfileSection.findSelect().should('be.visible');
    hardwareProfileSection.findSelect().should('contain.text', 'Small');
    modelServingWizardEdit.findServingRuntimeTemplateSearchSelector().should('exist');
    modelServingWizardEdit
      .findServingRuntimeTemplateSearchSelector()
      .should('contain.text', 'vLLM NVIDIA');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 3: Advanced options
    modelServingWizardEdit.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizardEdit.findExternalRouteCheckbox().should('be.checked');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    modelServingWizardEdit.findUpdateDeploymentButton().should('be.enabled').click();
  });

  it('Verify cpu and memory request and limits values when editing KServe model', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        mockInferenceServiceK8sResource({
          modelType: ServingRuntimeModelType.PREDICTIVE,
          secretName: 'test-uri-secret',
          hasExternalRoute: true,
          hardwareProfileName: 'large-profile',
          hardwareProfileNamespace: 'opendatahub',
          description: 'test-description',
          resources: {
            requests: {
              cpu: '6',
              memory: '10Gi',
            },
            limits: {
              cpu: '6',
              memory: '10Gi',
            },
          },
          storageUri: 'https://test',
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({})]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test Inference Service').findKebabAction('Edit').click();
    // Step 1: Model source
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    hardwareProfileSection.findSelect().should('contain.text', 'Large Profile');
    hardwareProfileSection.expandCustomizeSection();
    modelServingWizardEdit.findCPURequestedInput().should('have.value', '6');
    modelServingWizardEdit.findCPULimitInput().should('have.value', '6');
    modelServingWizardEdit.findMemoryRequestedInput().should('have.value', '10');
    modelServingWizardEdit.findMemoryLimitInput().should('have.value', '10');
    modelServingWizardEdit.findNextButton().should('be.enabled');

    // Test validation: CPU request cannot exceed CPU limit
    modelServingWizardEdit.findCPURequestedButton('Plus').click(); // set request to 7
    modelServingWizardEdit.findNextButton().should('be.disabled');
    cy.findAllByText('Limit must be greater than or equal to request').first().should('be.visible');
    modelServingWizardEdit.findCPURequestedButton('Minus').click();
    modelServingWizardEdit.findNextButton().should('be.enabled');

    // Test validation: Memory request cannot exceed memory limit
    modelServingWizardEdit.findMemoryRequestedButton('Plus').click(); // set request to 11
    modelServingWizardEdit.findNextButton().should('be.disabled');
    cy.findAllByText('Limit must be greater than or equal to request').first().should('be.visible');
    modelServingWizardEdit.findMemoryRequestedButton('Minus').click();
    modelServingWizardEdit.findNextButton().should('be.enabled');

    // Test validation: CPU and memory limit cannot be less than CPU and memory request
    modelServingWizardEdit.findCPULimitButton('Minus').click();
    modelServingWizardEdit.findNextButton().should('be.disabled');
    cy.findAllByText('Limit must be greater than or equal to request').first().should('be.visible');
    modelServingWizardEdit.findCPULimitButton('Plus').click();
    modelServingWizardEdit.findMemoryLimitButton('Minus').click();
    modelServingWizardEdit.findNextButton().should('be.disabled');
    cy.findAllByText('Limit must be greater than or equal to request').first().should('be.visible');
    modelServingWizardEdit.findMemoryLimitButton('Plus').click();
    modelServingWizardEdit.findNextButton().should('be.enabled');
  });

  it('Should create a new connection with a generated secret name and enter without a project', () => {
    initIntercepts({ modelType: ServingRuntimeModelType.GENERATIVE });
    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([mockInferenceServiceK8sResource({})]),
    );
    cy.interceptK8s('POST', { model: SecretModel, ns: 'test-project' }, (req) => {
      const secretName = req.body.metadata.name;
      req.reply(mockSecretK8sResource({ name: secretName }));
    }).as('createSecret');
    cy.interceptK8s('GET', { model: SecretModel, ns: 'test-project' }, (req) => {
      const secretName = req.url.split('/').pop();

      if (secretName?.startsWith('secret-')) {
        req.reply({
          statusCode: 200,
          body: mockSecretK8sResource({ name: secretName }),
        });
      } else {
        req.reply({
          statusCode: 200,
          body: { apiVersion: 'v1', items: [], kind: 'SecretList', metadata: {} },
        });
      }
    }).as('getSecret');
    cy.intercept('GET', '/api/k8s/api/v1/namespaces/test-project/secrets/*', (req) => {
      const secretName = req.url.split('/').pop();
      if (secretName?.startsWith('secret-')) {
        req.reply({
          statusCode: 200,
          body: {
            apiVersion: 'v1',
            kind: 'Secret',
            metadata: { name: secretName, namespace: 'test-project' },
            stringData: {},
          },
        });
      } else {
        req.continue();
      }
    }).as('fetchGeneratedSecretGets');

    modelServingWizard.visit();

    // Step 1: Preconfigure deployment (shown because no project is pre-selected)
    modelServingWizard.findPreconfigureStep().should('be.enabled');
    modelServingWizard.findModelSourceStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findPreconfigureProjectSelector().click();
    modelServingWizard
      .findPreconfigureProjectSelectorOption('Test Project')
      .should('exist')
      .click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 2: Model source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findModelDeploymentStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).should('exist').click();
    modelServingWizard.findModelLocationSelect().should('exist');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();
    modelServingWizard.findUrilocationInput().type('https://testinguri');

    modelServingWizard.findSaveConnectionCheckbox().should('be.checked');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findSaveConnectionCheckbox().should('not.be.checked');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 3: Model deployment (project selector hidden, project was selected in preconfigure step)
    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    modelServingWizard.findAdvancedOptionsStep().should('be.disabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    modelServingWizard.selectDeploymentMethodByKey('legacy');
    hardwareProfileSection.findSelect().should('contain.text', 'Small');

    modelServingWizard.findModelFormatSelect().should('not.exist');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().should('exist');
    modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
    modelServingWizard.selectGlobalScopedTemplateOption('vLLM NVIDIA');

    modelServingWizard.findNumReplicasInput().should('exist');
    modelServingWizard.findNumReplicasInputField().should('have.value', '1');

    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 4: Advanced Options
    modelServingWizard.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 5: Summary
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    cy.wait('@createSecret').then((interception) => {
      expect(interception.request.body.metadata.name).to.satisfy(isGeneratedSecretName);
      expect(interception.request.body.metadata.namespace).to.equal('test-project');
      expect(interception.request.body.metadata.labels['opendatahub.io/dashboard']).to.equal(
        'true',
      );
      expect(
        interception.request.body.metadata.annotations['opendatahub.io/connection-hidden'],
      ).to.equal('true');
      expect(
        interception.request.body.metadata.annotations['opendatahub.io/connection-type-protocol'],
      ).to.equal('uri');
      expect(interception.request.body.stringData.URI).to.equal('https://testinguri');
    });
    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });

    cy.wait('@createInferenceService').then((interception) => {
      const { annotations } = interception.request.body.metadata;
      expect(annotations).to.have.property('opendatahub.io/connections');
      expect(isGeneratedSecretName(annotations['opendatahub.io/connections'])).to.equal(true);
    });
  });

  it('Handle 409 conflict error and show Force update and Refresh buttons', () => {
    const originalDescription = 'original-description';

    initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });

    // Initial deployment with original description
    const originalDeployment = mockInferenceServiceK8sResource({
      modelType: ServingRuntimeModelType.PREDICTIVE,
      hasExternalRoute: true,
      secretName: 'test-uri-secret',
      hardwareProfileName: 'large-profile',
      hardwareProfileNamespace: 'opendatahub',
      description: originalDescription,
      resources: {
        requests: { cpu: '4', memory: '8Gi' },
        limits: { cpu: '8', memory: '16Gi' },
      },
    });

    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([originalDeployment]),
    ).as('getInferenceServices');

    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([mockServingRuntimeK8sResource({ scope: 'global' })]),
    );

    // Mock PUT to return 409 conflict error for InferenceService update
    // The wizard uses PUT (k8sUpdateResource) for normal updates, not PATCH
    cy.interceptK8s(
      'PUT',
      { model: InferenceServiceModel, ns: 'test-project', name: 'test-inference-service' },
      {
        statusCode: 409,
        body: {
          kind: 'Status',
          apiVersion: 'v1',
          status: 'Failure',
          message: 'the object has been modified; please apply your changes to the latest version',
          reason: 'Conflict',
          // details: { kind: 'inferenceservices' },
          code: 409,
        },
      },
    ).as('updateInferenceService409');

    // Visit and open edit wizard
    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test Inference Service').findKebabAction('Edit').click();

    // Step 1: Model source - verify original description on step 2
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment - verify original description
    modelServingWizardEdit
      .findModelDeploymentDescriptionInput()
      .should('contain.text', originalDescription);
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 3: Advanced options
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 4: Summary - try to submit, which will trigger 409 error
    modelServingWizardEdit.findUpdateDeploymentButton().should('be.enabled').click();

    // Wait for the 409 error response
    cy.wait('@updateInferenceService409');

    // Verify error alert appears with Force update and Refresh buttons
    modelServingWizard.findErrorMessageAlert().should('be.visible');
    modelServingWizard.findErrorMessageAlert().should('contain.text', 'has been modified');
    cy.findByRole('button', { name: 'Force update' }).should('be.visible');
    cy.findByRole('button', { name: 'Refresh' }).should('be.visible');

    // Click Refresh button - this triggers a re-navigation to reload the wizard
    cy.findByRole('button', { name: 'Refresh' }).click();

    // Verify wizard reloads - the error should be cleared and we should be back on step 1
    modelServingWizard.findErrorMessageAlert().should('not.exist');
    modelServingWizardEdit.findModelSourceStep().should('be.enabled');
  });

  describe('YAML', () => {
    it('Should show YAML preview mode when toggled', () => {
      initIntercepts({ modelType: ServingRuntimeModelType.GENERATIVE });
      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([mockInferenceServiceK8sResource({})]),
      );
      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      // YAML Viewer
      modelServingWizard.yaml.findYAMLViewerToggle('YAML').should('exist').click();
      modelServingWizard.yaml.findYAMLEditorEmptyState().should('exist');
      modelServingWizard.yaml.findYAMLViewerToggle('Form').should('exist').click();

      // Fill form to llmd and check yaml preview
      modelServingWizard
        .findModelTypeSelectOption(ModelTypeLabel.GENERATIVE)
        .should('exist')
        .click();
      modelServingWizard
        .findModelLocationSelectOption(ModelLocationSelectOption.URI)
        .should('exist')
        .click();
      modelServingWizard.findUrilocationInput().type('https://test');
      modelServingWizard.findSaveConnectionCheckbox().click();
      modelServingWizard.findNextButton().should('be.enabled').click();
      modelServingWizard.findModelDeploymentNameInput().type('test-model');
      modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');

      // Verify yaml preview contents (use .contains() command, not .should('contain.text'),
      // because cy.contains() normalizes &nbsp; to regular spaces while the assertion does not)
      modelServingWizard.yaml.findYAMLViewerToggle('YAML').should('exist').click();
      const yamlEditor = modelServingWizard.yaml.findYAMLCodeEditor();
      yamlEditor.containsText('apiVersion: serving.kserve.io/v1alpha2');
      yamlEditor.containsText('kind: LLMInferenceService');
      yamlEditor.containsText('name: test-model');
    });

    it('Switch to YAML edit mode on the last step and deploy', () => {
      initIntercepts({ modelType: ServingRuntimeModelType.GENERATIVE });

      initMockConnectionSecretIntercepts({ connectionSecretName: 'test-uri-connection-secret' });
      initMockModelAuthIntercepts({ modelName: 'yaml-edited-model', getResponse: 404 });

      cy.interceptK8s(
        'POST',
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        {
          statusCode: 200,
          body: mockLLMInferenceServiceK8sResource({ name: 'yaml-edited-model' }),
        },
      ).as('createLLMInferenceService');

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      // Step 1: Model source - create a new URI connection (saved as 'test-uri-connection-secret').
      // The POST and subsequent GET for the connection secret are intercepted above.
      modelServingWizard
        .findModelTypeSelectOption(ModelTypeLabel.GENERATIVE)
        .should('exist')
        .click();
      modelServingWizard
        .findModelLocationSelectOption(ModelLocationSelectOption.EXISTING)
        .should('exist')
        .click();
      modelServingWizard.findExistingConnectionSelect().should('exist').click();
      modelServingWizard
        .findModelLocationSelectOption(ModelLocationSelectOption.URI)
        .should('exist')
        .click();
      modelServingWizard.findUrilocationInput().type('https://testinguri');
      modelServingWizard.findSaveConnectionInput().type('test-uri-connection-secret');
      modelServingWizard.findNextButton().should('be.enabled').click();

      // Step 2: Model deployment - set name and choose the LLMd runtime
      modelServingWizard.findModelDeploymentNameInput().type('test-model');
      modelServingWizard.selectDeploymentMethodByKey('llm-inference-service-llmd');
      modelServingWizard.findNextButton().should('be.enabled').click();

      // Step 3: Advanced options
      modelServingWizard.findTokenAuthenticationCheckbox();
      modelServingWizard.findNextButton().should('be.enabled').click();

      // Step 4: Review - switch to YAML preview, verify the auto-generated YAML
      modelServingWizard.yaml.findYAMLViewerToggle('YAML').should('exist').click();
      const yamlEditor = modelServingWizard.yaml.findYAMLCodeEditor();
      yamlEditor.containsText('kind: LLMInferenceService');
      yamlEditor.containsText('name: test-model');

      // Enter manual edit mode via the confirmation modal
      modelServingWizard.yaml.findManualEditModeButton().click();
      modelServingWizard.yaml.findSwitchToYAMLEditorConfirmButton().click();

      // Once in yaml-edit mode, the Form toggle is disabled (cannot go back to wizard)
      modelServingWizard.yaml.findYAMLViewerToggle('Form').should('be.disabled');

      // Edit metadata.name in the YAML editor and verify the change propagates to the request
      yamlEditor.replaceInEditor('name: test-model', 'name: yaml-edited-model');
      yamlEditor.containsText('name: yaml-edited-model');

      modelServingWizard.findErrorMessageAlert().should('not.exist');
      modelServingWizard.findSubmitButton().should('be.enabled').click();

      // Verify LLMInferenceService was created with the edited name (dry run + actual)
      cy.wait('@createLLMInferenceService').then((interception) => {
        expect(interception.request.url).to.include('?dryRun=All');
        expect(interception.request.body.kind).to.equal('LLMInferenceService');
        expect(interception.request.body.apiVersion).to.equal('serving.kserve.io/v1alpha2');
        expect(interception.request.body.metadata.name).to.equal('yaml-edited-model');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });
      cy.wait('@createLLMInferenceService').then((interception) => {
        expect(interception.request.url).not.to.include('?dryRun=All');
      });

      cy.wait('@createServiceAccountSecret').then((interception) => {
        expect(interception.request.body.metadata.name).to.equal('test-uri-connection-secret');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });

      cy.wait('@createServiceAccount').then((interception) => {
        expect(interception.request.body.metadata.name).to.equal('yaml-edited-model-sa');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });
      cy.wait('@createRole').then((interception) => {
        expect(interception.request.body.metadata.name).to.equal('yaml-edited-model-view-role');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });
      cy.wait('@createRoleBinding').then((interception) => {
        expect(interception.request.body.metadata.name).to.equal('yaml-edited-model-view');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });
      cy.wait('@createServiceAccountSecret').then((interception) => {
        expect(interception.request.body.metadata.name).to.equal(
          'default-name-yaml-edited-model-sa',
        );
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
      });
    });

    it('Switch to YAML edit mode immediately and deploy from YAML only', () => {
      initIntercepts({});
      initMockConnectionSecretIntercepts({});
      initMockModelAuthIntercepts({});

      cy.interceptK8sList(
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([]),
      );
      cy.interceptK8s(
        'POST',
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        {
          statusCode: 200,
          body: mockLLMInferenceServiceK8sResource({ name: 'yaml-only-model' }),
        },
      ).as('createLLMInferenceService');

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      // Immediately switch to YAML mode without touching the wizard form
      modelServingWizard.yaml.findYAMLViewerToggle('YAML').should('exist').click();
      modelServingWizard.yaml.findYAMLEditorEmptyState().should('exist');

      // Enter manual edit mode via the confirmation modal
      modelServingWizard.yaml.findManualEditModeButton().click();
      modelServingWizard.yaml.findSwitchToYAMLEditorConfirmButton().click();

      // Form toggle is disabled; submit is disabled until YAML is provided
      modelServingWizard.yaml.findYAMLViewerToggle('Form').should('be.disabled');
      modelServingWizard.findSubmitButton().should('be.disabled');

      const yamlEditor = modelServingWizard.yaml.findYAMLCodeEditor();
      yamlEditor.findStartFromScratchButton().click();
      yamlEditor.waitForReady();

      // Enter invalid YAML – error appears after submit
      yamlEditor.setValue('invalid: yaml:');
      modelServingWizard.findSubmitButton().click();
      modelServingWizard.findErrorMessageAlert().should('exist');

      // Dismiss the error manually with the close (x) button
      modelServingWizard.findErrorMessageAlert().findByRole('button', { name: /close/i }).click();
      modelServingWizard.findErrorMessageAlert().should('not.exist');

      // Set a valid LLMInferenceService YAML
      const yamlContent = [
        'apiVersion: serving.kserve.io/v1alpha2',
        'kind: LLMInferenceService',
        'metadata:',
        '  name: yaml-only-model',
        '  namespace: test-project',
        'spec:',
        '  model:',
        '    uri: hf://test/model',
        '    name: yaml-only-model',
      ].join('\n');
      yamlEditor.setValue(yamlContent);

      modelServingWizard.findErrorMessageAlert().should('not.exist');
      modelServingWizard.findSubmitButton().should('be.enabled').click();

      // Verify only LLMInferenceService was created (dry run + actual) – no other resources
      cy.wait('@createLLMInferenceService').then((interception) => {
        expect(interception.request.url).to.include('?dryRun=All');
        expect(interception.request.body.kind).to.equal('LLMInferenceService');
        expect(interception.request.body.apiVersion).to.equal('serving.kserve.io/v1alpha2');
        expect(interception.request.body.metadata.name).to.equal('yaml-only-model');
        expect(interception.request.body.metadata.namespace).to.equal('test-project');
        expect(interception.request.body.spec.model.uri).to.equal('hf://test/model');
      });

      cy.wait('@createLLMInferenceService').then((interception) => {
        expect(interception.request.url).not.to.include('?dryRun=All');
      });

      cy.get('@createConnectionSecret.all').then((interceptions) => {
        expect(interceptions).to.have.length(0);
      });
      cy.get('@createServiceAccountSecret.all').then((interceptions) => {
        expect(interceptions).to.have.length(0);
      });
      cy.get('@createServiceAccount.all').then((interceptions) => {
        expect(interceptions).to.have.length(0);
      });
      cy.get('@createRole.all').then((interceptions) => {
        expect(interceptions).to.have.length(0);
      });
      cy.get('@createRoleBinding.all').then((interceptions) => {
        expect(interceptions).to.have.length(0);
      });
    });

    it('should show inline monaco-yaml diagnostics for malformed YAML in edit mode', () => {
      initIntercepts({});
      initMockConnectionSecretIntercepts({});
      initMockModelAuthIntercepts({});

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      modelServingWizard.yaml.findYAMLViewerToggle('YAML').should('exist').click();
      modelServingWizard.yaml.findManualEditModeButton().click();
      modelServingWizard.yaml.findSwitchToYAMLEditorConfirmButton().click();

      const yamlEditor = modelServingWizard.yaml.findYAMLCodeEditor();
      yamlEditor.findStartFromScratchButton().click();
      yamlEditor.waitForReady();

      // Malformed mapping value — monaco-yaml should report inline error markers while typing
      yamlEditor.setValue('invalid: yaml:\n  - broken');
      yamlEditor.expectErrorMarkers();

      // Valid document clears syntax markers
      yamlEditor.setValue(
        [
          'apiVersion: serving.kserve.io/v1alpha2',
          'kind: LLMInferenceService',
          'metadata:',
          '  name: linted-model',
          '  namespace: test-project',
          'spec:',
          '  model:',
          '    uri: hf://test/model',
        ].join('\n'),
      );
      yamlEditor.expectNoErrorMarkers();
    });

    it('should auto-fallback to YAML edit mode if the form data extraction fails', () => {
      initIntercepts({});
      initMockConnectionSecretIntercepts({});
      initMockModelAuthIntercepts({});

      const unparseableDeployment = mockLLMInferenceServiceK8sResource({
        name: 'unparseable-model',
        displayName: 'Unparseable Model',
        modelUri: 's3://my-bucket/my-model',
      });
      delete unparseableDeployment.metadata.annotations?.['opendatahub.io/model-type'];

      cy.interceptK8sList(
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([unparseableDeployment]),
      );
      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([]),
      );
      cy.interceptK8s(
        'GET',
        { model: LLMInferenceServiceModel, ns: 'test-project', name: 'unparseable-model' },
        unparseableDeployment,
      );
      cy.interceptK8s(
        'PUT',
        { model: LLMInferenceServiceModel, ns: 'test-project', name: 'unparseable-model' },
        {
          statusCode: 200,
          body: unparseableDeployment,
        },
      ).as('updateLLMInferenceService');

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Unparseable Model').findKebabAction('Edit').click();
      modelServingWizard.yaml
        .findYAMLViewerToggle('YAML')
        .should('have.attr', 'aria-pressed', 'true');
      modelServingWizard.yaml.findYAMLViewerToggle('Form').should('be.disabled');

      cy.findByTestId('yaml-fallback-alert').should('exist');
      cy.findByTestId('yaml-fallback-alert').should(
        'contain.text',
        'This deployment contains custom configuration that cannot be displayed in the form',
      );
    });

    it('should remove managedFields from the YAML editor content', () => {
      initIntercepts({});
      initMockConnectionSecretIntercepts({});
      initMockModelAuthIntercepts({});

      const deploymentWithManagedFields = mockLLMInferenceServiceK8sResource({
        name: 'managed-fields-model',
        displayName: 'Managed Fields Model',
        modelUri: 's3://my-bucket/my-model',
      });
      delete deploymentWithManagedFields.metadata.annotations?.['opendatahub.io/model-type'];
      deploymentWithManagedFields.metadata.managedFields = [{ manager: 'kubectl' }];

      cy.interceptK8sList(
        { model: LLMInferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([deploymentWithManagedFields]),
      );
      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([]),
      );
      cy.interceptK8s(
        'GET',
        { model: LLMInferenceServiceModel, ns: 'test-project', name: 'managed-fields-model' },
        deploymentWithManagedFields,
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Managed Fields Model').findKebabAction('Edit').click();

      const yamlEditor = modelServingWizard.yaml.findYAMLCodeEditor();
      yamlEditor.getValue().should('contain', 'name: managed-fields-model');
      yamlEditor.getValue().should('not.contain', 'managedFields');
    });
  });

  describe('redirect from v2 to v3 route', () => {
    beforeEach(() => {
      initIntercepts({});
    });

    it('deploy create', () => {
      cy.visitWithLogin(`/modelServing/deploy`);
      cy.findByTestId('app-page-title').contains('Deploy a model');
      cy.url().should('include', '/ai-hub/models/deployments/deploy');
    });
  });

  describe('Serving runtime autoselect logic', () => {
    beforeEach(() => {
      initIntercepts({});

      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([mockInferenceServiceK8sResource({})]),
      );
      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );
    });

    it('shows the runtime for the current predictive framework in Review after toggling Automatic', () => {
      const makeTemplate = (name: string, framework: string) => {
        const template = mockServingRuntimeTemplateK8sResource({
          name,
          displayName: name,
          supportedModelFormats: [{ name: framework, version: '1' }],
        });
        const runtime = template.objects[0];
        runtime.metadata.annotations = {
          ...runtime.metadata.annotations,
          'opendatahub.io/recommended-accelerators': '["nvidia.com/gpu"]',
        };
        return template;
      };
      cy.interceptK8sList(
        TemplateModel,
        mockK8sResourceList(
          [makeTemplate('guardrails-runtime', 'guardrails'), makeTemplate('onnx-runtime', 'onnx')],
          { namespace: 'opendatahub' },
        ),
      );
      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();
      modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).click();
      modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.URI).click();
      modelServingWizard.findUrilocationInput().type('https://test');
      modelServingWizard.findSaveConnectionCheckbox().click();
      modelServingWizard.findNextButton().click();
      modelServingWizard.findModelDeploymentNameInput().type('framework-change');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('NVIDIA GPU Profile');
      modelServingWizard.findModelFormatSelectOption('guardrails - 1').click();
      modelServingWizard
        .findModelServerAutoSelectSuggestion()
        .should('contain.text', 'guardrails-runtime');
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findModelServerAutoSelectRadio().click();
      modelServingWizard.findModelFormatSelectOption('onnx - 1').click();
      modelServingWizard
        .findModelServerAutoSelectSuggestion()
        .should('contain.text', 'onnx-runtime');
      modelServingWizard.findNextButton().click();
      modelServingWizard.findNextButton().click();
      modelServingWizard
        .findReviewStepModelDeploymentSection()
        .should('contain.text', 'onnx-runtime')
        .and('not.contain.text', 'guardrails-runtime');
    });

    it('autoselect logic with manual override and model type changes', () => {
      const templates = mockStandardModelServingTemplateK8sResources();
      const nvidiaTemplate = templates.find((template) => template.metadata.name === 'template-5');
      if (!nvidiaTemplate) {
        throw new Error('Expected NVIDIA ServingRuntime template mock');
      }
      const alternativeTemplate: TemplateKind = {
        ...nvidiaTemplate,
        metadata: { ...nvidiaTemplate.metadata, name: 'template-6' },
        objects: nvidiaTemplate.objects.map((templateObject) =>
          templateObject.kind === 'ServingRuntime'
            ? {
                ...templateObject,
                metadata: {
                  ...templateObject.metadata,
                  name: 'template-6',
                  annotations: {
                    ...templateObject.metadata.annotations,
                    'openshift.io/display-name': 'vLLM NVIDIA Alternative',
                  },
                },
              }
            : templateObject,
        ),
      };
      cy.interceptK8sList(
        TemplateModel,
        mockK8sResourceList([...templates, alternativeTemplate], { namespace: 'opendatahub' }),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      // Step 1: Select Predictive model type
      modelServingWizard
        .findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE)
        .should('exist')
        .click();
      modelServingWizard
        .findModelLocationSelectOption(ModelLocationSelectOption.URI)
        .should('exist')
        .click();
      modelServingWizard.findUrilocationInput().type('https://test');
      modelServingWizard.findSaveConnectionCheckbox().click();
      modelServingWizard.findNextButton().should('be.enabled').click();

      // Step 2: Model deployment
      modelServingWizard.findModelDeploymentNameInput().type('test-model');

      // Without an accelerator identifier, even a unique model-format match stays Manual.
      modelServingWizard.findModelFormatSelectOption('openvino_ir - opset1').click();
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');
      modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
      modelServingWizard.selectGlobalScopedTemplateOption('OpenVINO');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'OpenVINO');

      // Step 3: Override autoselect - manually select Caikit
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
      modelServingWizard.selectGlobalScopedTemplateOption('Caikit');
      // Verify manual selection is active
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');

      // Step 4: Change model format to openvino_ir - opset13 - manual selection should persist
      modelServingWizard.findModelFormatSelect().click();
      modelServingWizard.findModelFormatSelectOption('openvino_ir - opset13').click();
      // Verify Caikit is still selected (manual override persists)
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'Caikit');

      // Step 5: Go back to step 1 and select Generative
      modelServingWizard.findBackButton().click();
      modelServingWizard.findModelTypeSelect().click();
      modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
      modelServingWizard.findNextButton().click();

      // Step 6: Verify selection is cleared when model type changes
      modelServingWizard.selectDeploymentMethodByKey('legacy');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'Select a serving runtime template');

      // Step 7: The first of multiple NVIDIA-compatible runtimes should be suggested.
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('NVIDIA GPU Profile');
      modelServingWizard.findModelServerAutoSelectRadio().should('be.checked');
      modelServingWizard
        .findModelServerAutoSelectSuggestion()
        .should('contain.text', 'vLLM NVIDIA');

      // Automatic intent survives a temporary CPU-only fallback without a stale runtime.
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findModelServerAutoSelectRadio().click();
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('Small Profile');
      modelServingWizard
        .findModelServerAutoSelectRadio()
        .should('be.disabled')
        .and('not.be.checked');
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');
      modelServingWizard.findModelServerAutoSelectSuggestion().should('not.exist');
      modelServingWizard.findNextButton().should('be.disabled');
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('NVIDIA GPU Profile');
      modelServingWizard.findModelServerAutoSelectRadio().should('be.checked');

      // A later compatible option remains manually selectable.
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
      modelServingWizard.selectGlobalScopedTemplateOption('vLLM NVIDIA Alternative');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'vLLM NVIDIA Alternative');

      // Step 8: Manual override to vLLM AMD
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findServingRuntimeTemplateSearchSelector().click();
      modelServingWizard.findGlobalScopedTemplateOption('vLLM AMD').click();
      // Verify manual selection is active
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'vLLM AMD');

      // Step 9: Change hardware profile - manual selection should NOT be reset
      hardwareProfileSection.findSelect().click();
      hardwareProfileSection.selectProfileContaining('Small Profile');
      // Verify vLLM AMD is still selected (manual override persists)
      modelServingWizard.findModelServerManualSelectRadio().should('be.checked');
      modelServingWizard
        .findServingRuntimeTemplateSearchSelector()
        .should('contain.text', 'vLLM AMD');
    });
  });
  describe('Model location data prefill', () => {
    beforeEach(() => {
      initIntercepts({});
    });

    it('should prefill model location data for saved S3, saved OCI, and saved URI', () => {
      const savedS3Secret = mockSecretK8sResource({
        name: 'saved-s3-secret',
        namespace: 'test-project',
        displayName: 'Saved S3 Secret',
        connectionType: 's3',
        data: {
          AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
          AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
          AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
          AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
          AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
        },
      });

      const savedOCISecret = mockCustomSecretK8sResource({
        name: 'saved-oci-secret',
        namespace: 'test-project',
        type: 'kubernetes.io/dockerconfigjson',
        annotations: {
          'opendatahub.io/connection-type-protocol': 'oci',
          'opendatahub.io/connection-type-ref': 'oci-v1',
          'openshift.io/display-name': 'Saved OCI Secret',
        },
        data: {
          '.dockerconfigjson':
            'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
          OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
          ACCESS_TYPE: 'WyJQdWxsIl0=',
        },
      });

      const savedURISecret = mockSecretK8sResource({
        name: 'saved-uri-secret',
        namespace: 'test-project',
        displayName: 'Saved URI Secret',
        connectionType: 'uri',
        data: {
          URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi90ZXN0LW1vZGVsOmxhdGVzdA==',
        },
      });
      const savedURIModel = mockInferenceServiceK8sResource({
        name: 'saved-uri-model',
        displayName: 'Saved URI Model',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        storageUri: 'https://test.io/organization/test-model:latest',
        secretName: 'saved-uri-secret',
      });

      const savedS3Model = mockInferenceServiceK8sResource({
        name: 'saved-s3-model',
        displayName: 'Saved S3 Model',
        secretName: 'saved-s3-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        path: 'path/to/model',
        predictorAnnotations: {
          'opendatahub.io/connection-path': 'test-model/',
        },
      });

      const savedOCIModel = mockInferenceServiceK8sResource({
        name: 'saved-oci-model',
        displayName: 'Saved OCI Model',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'saved-oci-secret' }],
        storageUri: 'oci://test.io/organization/test-model:latest',
      });

      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([savedS3Secret, savedOCISecret, savedURISecret]),
      );

      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([savedS3Model, savedOCIModel, savedURIModel]),
      );

      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );

      modelServingGlobal.visit('test-project');

      // Saved S3 connection - should prefill 'existing connection', select it, and show model path
      modelServingGlobal.getModelRow('Saved S3 Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved S3 Secret');
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Saved OCI connection - should prefill existing connection, select it, and show model URI
      modelServingGlobal.getModelRow('Saved OCI Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved OCI Secret');
      modelServingWizardEdit
        .findOCIModelURI()
        .should('have.value', 'test.io/organization/test-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Saved URI connection - should prefill existing connection
      modelServingGlobal.getModelRow('Saved URI Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Saved URI Secret');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();
    });

    it('should prefill model location data for unsaved S3, unsaved OCI, and unsaved URI', () => {
      const unsavedS3Secret = mockSecretK8sResource({
        name: 'secret-12345-unsaved-s3',
        namespace: 'test-project',
        displayName: 'Unsaved S3 Secret',
        connectionType: 's3',
        data: {
          AWS_ACCESS_KEY_ID: 'dW5zYXZlZC1rZXk=',
          AWS_SECRET_ACCESS_KEY: 'dW5zYXZlZC1zZWNyZXQ=',
          AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
          AWS_S3_BUCKET: 'dW5zYXZlZC1idWNrZXQ=',
        },
      });
      // Add ownerReferences to make it an unsaved connection
      unsavedS3Secret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-s3-model',
          uid: 'test-uid',
        },
      ];

      const unsavedURISecret = mockSecretK8sResource({
        name: 'secret-12345-unsaved-uri',
        namespace: 'test-project',
        displayName: 'Unsaved URI Secret',
        connectionType: 'uri',
        data: {
          URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi90ZXN0LW1vZGVsOmxhdGVzdA==',
        },
      });
      // Add ownerReferences to make it an unsaved connection
      unsavedURISecret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-uri-model',
          uid: 'test-uid',
        },
      ];

      const unsavedOCISecret = mockCustomSecretK8sResource({
        name: 'secret-12345-unsaved-oci',
        namespace: 'test-project',
        type: 'kubernetes.io/dockerconfigjson',
        annotations: {
          'opendatahub.io/connection-type-protocol': 'oci',
          'opendatahub.io/connection-type-ref': 'oci-v1',
          'openshift.io/display-name': 'Unsaved OCI Secret',
        },
        data: {
          '.dockerconfigjson':
            'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
          OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
          ACCESS_TYPE: 'WyJQdWxsIl0=',
        },
      });
      // Add ownerReferences to make it an unsaved connection
      unsavedOCISecret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-oci-model',
          uid: 'test-uid',
        },
      ];
      const unsavedURIModel = mockInferenceServiceK8sResource({
        name: 'unsaved-uri-model',
        displayName: 'Unsaved URI Model',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        storageUri: 'https://test.io/organization/test-model:latest',
        secretName: 'secret-12345-unsaved-uri',
      });

      const unsavedOCIModel = mockInferenceServiceK8sResource({
        name: 'unsaved-oci-model',
        displayName: 'Unsaved OCI Model',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'secret-12345-unsaved-oci' }],
        storageUri: 'oci://test.io/organization/test-model:latest',
      });
      const unsavedS3Model = mockInferenceServiceK8sResource({
        name: 'unsaved-s3-model',
        displayName: 'Unsaved S3 Model',
        secretName: 'secret-12345-unsaved-s3',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        path: 'path/to/model',
      });
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([unsavedS3Secret, unsavedURISecret, unsavedOCISecret]),
      );
      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([unsavedS3Model, unsavedURIModel, unsavedOCIModel]),
      );
      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );

      modelServingGlobal.visit('test-project');
      // Unsaved S3 connection - should select S3 location type, select it, and prefill all fields
      modelServingGlobal.getModelRow('Unsaved S3 Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('S3 object storage').should('exist');
      modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'unsaved-key');
      modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'unsaved-secret');
      modelServingWizardEdit
        .findLocationEndpointInput()
        .should('have.value', 'https://s3.amazonaws.com/');
      modelServingWizardEdit.findLocationBucketInput().should('have.value', 'unsaved-bucket');
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Unsaved URI connection - should select URI location type, select it, and prefill all fields
      modelServingGlobal.getModelRow('Unsaved URI Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('URI').should('exist');
      modelServingWizardEdit
        .findUrilocationInput()
        .should('have.value', 'https://test.io/organization/test-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Unsaved OCI connection - should select OCI location type, select it, and prefill all fields
      modelServingGlobal.getModelRow('Unsaved OCI Model').findKebabAction('Edit').click();
      modelServingWizardEdit
        .findModelLocationSelectOption('OCI compliant registry')
        .should('exist');
      modelServingWizardEdit
        .findOCIModelURI()
        .should('have.value', 'test.io/organization/test-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();
    });

    it('should prefill model location data for saved deleted S3 type, saved deleted OCI type, and saved deleted URI type', () => {
      // Saved OCI secret with a non-existent connection type
      const savedDeletedTypeOCISecret = mockCustomSecretK8sResource({
        name: 'saved-deleted-type-oci-secret',
        namespace: 'test-project',
        type: 'kubernetes.io/dockerconfigjson',
        annotations: {
          'opendatahub.io/connection-type': 'oci-deleted',
          'openshift.io/display-name': 'Saved Deleted Type OCI Secret',
          'opendatahub.io/connection-type-protocol': 'oci',
          'opendatahub.io/connection-type-ref': 'ct-deleted-oci',
        },
        data: {
          '.dockerconfigjson':
            'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
          OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
          ACCESS_TYPE: 'WyJQdWxsIl0=',
          CUSTOM_FIELD: 'Y3VzdG9tLXZhbHVl',
        },
      });
      const savedDeletedTypeURISecret = mockCustomSecretK8sResource({
        name: 'saved-deleted-type-uri-secret',
        namespace: 'test-project',
        annotations: {
          'opendatahub.io/connection-type': 'uri-deleted',
          'openshift.io/display-name': 'Saved Deleted Type URI Secret',
          'opendatahub.io/connection-type-protocol': 'uri',
          'opendatahub.io/connection-type-ref': 'ct-deleted-uri',
        },
        data: {
          URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi9zYXZlZC1kZWxldGVkLW1vZGVsOmxhdGVzdA==',
          CUSTOM_URI_FIELD: 'Y3VzdG9tLXZhbHVl',
        },
      });
      const savedDeletedTypeS3Secret = mockCustomSecretK8sResource({
        name: 'saved-deleted-type-s3-secret',
        namespace: 'test-project',
        type: 'Opaque',
        labels: {
          [KnownLabels.DATA_CONNECTION_AWS]: 'true',
        },
        annotations: {
          'opendatahub.io/connection-type': 's3',
          'openshift.io/display-name': 'Saved Deleted Type S3 Secret',
          'opendatahub.io/connection-type-protocol': 's3',
          'opendatahub.io/connection-type-ref': 'ct-deleted-s3',
        },
        data: {
          AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
          AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
          AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
          AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
          AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
        },
      });
      const savedDeletedTypeS3Model = mockInferenceServiceK8sResource({
        name: 'saved-deleted-type-s3-model',
        displayName: 'Saved Deleted Type S3 Model',
        secretName: 'saved-deleted-type-s3-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        path: 'path/to/model',
      });
      const savedDeletedTypeURIModel = mockInferenceServiceK8sResource({
        name: 'saved-deleted-type-uri-model',
        displayName: 'Saved Deleted Type URI Model',
        secretName: 'saved-deleted-type-uri-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        storageUri: 'https://test.io/organization/saved-deleted-model:latest',
      });
      const savedDeletedTypeOCIModel = mockInferenceServiceK8sResource({
        name: 'saved-deleted-type-oci-model',
        displayName: 'Saved Deleted Type OCI Model',
        secretName: 'saved-deleted-type-oci-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'saved-deleted-type-oci-secret' }],
        storageUri: 'oci://test.io/organization/saved-deleted-model:latest',
      });

      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([
          savedDeletedTypeOCISecret,
          savedDeletedTypeURISecret,
          savedDeletedTypeS3Secret,
        ]),
      );
      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([
          savedDeletedTypeOCIModel,
          savedDeletedTypeURIModel,
          savedDeletedTypeS3Model,
        ]),
      );
      modelServingGlobal.visit('test-project');

      // Saved OCI connection with non-existent connection type - should select existing connection, select it, and prefill model URI
      modelServingGlobal
        .getModelRow('Saved Deleted Type OCI Model')
        .findKebabAction('Edit')
        .click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit
        .findExistingConnectionValue()
        .should('have.value', 'Saved Deleted Type OCI Secret');
      modelServingWizardEdit
        .findOCIModelURI()
        .should('have.value', 'test.io/organization/saved-deleted-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Saved URI connection with non-existent connection type - should select existing connection, select it, and prefill model URI
      modelServingGlobal
        .getModelRow('Saved Deleted Type URI Model')
        .findKebabAction('Edit')
        .click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit
        .findExistingConnectionValue()
        .should('have.value', 'Saved Deleted Type URI Secret');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Saved S3 connection with non-existent connection type - should select existing connection, select it, and prefill model path
      modelServingGlobal.getModelRow('Saved Deleted Type S3 Model').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit
        .findExistingConnectionValue()
        .should('have.value', 'Saved Deleted Type S3 Secret');
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();
    });

    it('should prefill model location data for unsaved deleted S3 type, unsaved deleted OCI type, and unsaved deleted URI type', () => {
      const unsavedDeletedTypeURISecret = mockCustomSecretK8sResource({
        name: 'unsaved-deleted-type-uri-secret',
        namespace: 'test-project',
        annotations: {
          'opendatahub.io/connection-type': 'uri-deleted',
          'openshift.io/display-name': 'Unsaved Deleted Type URI Secret',
          'opendatahub.io/connection-type-protocol': 'uri',
          'opendatahub.io/connection-type-ref': 'ct-deleted-uri',
        },
        data: {
          URI: 'aHR0cHM6Ly90ZXN0LmlvL29yZ2FuaXphdGlvbi91bnNhdmVkLWRlbGV0ZWQtbW9kZWw6bGF0ZXN0',
          CUSTOM_URI_FIELD: 'Y3VzdG9tLXZhbHVl',
        },
      });
      unsavedDeletedTypeURISecret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-deleted-type-uri-model',
          uid: 'test-uid',
        },
      ];
      const unsavedDeletedTypeS3Secret = mockSecretK8sResource({
        name: 'unsaved-deleted-type-s3-secret',
        namespace: 'test-project',
        annotations: {
          'openshift.io/display-name': 'Unsaved Deleted Type S3 Secret',
          'opendatahub.io/connection-type-protocol': 's3',
          'opendatahub.io/connection-type-ref': 'ct-deleted-s3',
        },
        data: {
          AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
          AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
          AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
          AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
          AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
        },
      });
      unsavedDeletedTypeS3Secret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-deleted-type-s3-model',
          uid: 'test-uid',
        },
      ];
      const unsavedDeletedTypeS3Model = mockInferenceServiceK8sResource({
        name: 'unsaved-deleted-type-s3-model',
        displayName: 'Unsaved Deleted Type S3 Model',
        secretName: 'unsaved-deleted-type-s3-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        path: 'path/to/model',
      });
      const unsavedDeletedTypeURIModel = mockInferenceServiceK8sResource({
        name: 'unsaved-deleted-type-uri-model',
        displayName: 'Unsaved Deleted Type URI Model',
        secretName: 'unsaved-deleted-type-uri-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        storageUri: 'https://test.io/organization/unsaved-deleted-model:latest',
      });
      // OCI secret with non-existent connection type
      const unsavedDeletedTypeOCISecret = mockCustomSecretK8sResource({
        name: 'unsaved-deleted-type-oci-secret',
        namespace: 'test-project',
        type: 'kubernetes.io/dockerconfigjson',
        annotations: {
          'opendatahub.io/connection-type': 'oci-deleted',
          'openshift.io/display-name': 'Unsaved Deleted Type OCI Secret',
          'opendatahub.io/connection-type-protocol': 'oci',
          'opendatahub.io/connection-type-ref': 'oci-deleted',
        },
        data: {
          '.dockerconfigjson':
            'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
          OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
          ACCESS_TYPE: 'WyJQdWxsIl0=',
          // Custom field for testing rendering based on the secret data
          CUSTOM_FIELD: 'Y3VzdG9tLXZhbHVl',
        },
      });

      unsavedDeletedTypeOCISecret.metadata.ownerReferences = [
        {
          apiVersion: 'v1',
          kind: 'InferenceService',
          name: 'unsaved-deleted-type-oci-model',
          uid: 'test-uid',
        },
      ];
      const unsavedDeletedTypeOCIModel = mockInferenceServiceK8sResource({
        name: 'unsaved-deleted-type-oci-model',
        displayName: 'Unsaved Deleted Type OCI Model',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'unsaved-deleted-type-oci-secret' }],
        storageUri: 'oci://test.io/organization/unsaved-deleted-model:latest',
      });
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([
          unsavedDeletedTypeOCISecret,
          unsavedDeletedTypeURISecret,
          unsavedDeletedTypeS3Secret,
        ]),
      );
      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([
          unsavedDeletedTypeOCIModel,
          unsavedDeletedTypeURIModel,
          unsavedDeletedTypeS3Model,
        ]),
      );
      modelServingGlobal.visit('test-project');

      // Unsaved OCI connection with non-existent connection type - should select OCI location type, select it, and prefill fields
      modelServingGlobal
        .getModelRow('Unsaved Deleted Type OCI Model')
        .findKebabAction('Edit')
        .click();
      modelServingWizardEdit
        .findModelLocationSelectOption('OCI compliant registry')
        .should('exist');
      // Checking the custom field is read from the secret and rendered in the UI
      cy.findByTestId('field CUSTOM_FIELD').should('have.value', 'custom-value');
      // Verify OCI fields are prefilled (connection type should be inferred as OCI compatible)
      modelServingWizardEdit
        .findOCIModelURI()
        .should('have.value', 'test.io/organization/unsaved-deleted-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Unsaved URI connection with non-existent connection type - should select URI location type, select it, and prefill fields
      modelServingGlobal
        .getModelRow('Unsaved Deleted Type URI Model')
        .findKebabAction('Edit')
        .click();
      modelServingWizardEdit.findModelLocationSelectOption('URI').should('exist');
      modelServingWizardEdit
        .findUrilocationInput()
        .should('have.value', 'https://test.io/organization/unsaved-deleted-model:latest');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();

      // Unsaved S3 connection with non-existent connection type - should select S3 location type, select it, and prefill fields
      modelServingGlobal
        .getModelRow('Unsaved Deleted Type S3 Model')
        .findKebabAction('Edit')
        .click();
      modelServingWizardEdit.findModelLocationSelectOption('S3 object storage').should('exist');
      modelServingWizardEdit.findLocationAccessKeyInput().should('have.value', 'test-key');
      modelServingWizardEdit.findLocationSecretKeyInput().should('have.value', 'test-secret');
      modelServingWizardEdit
        .findLocationEndpointInput()
        .should('have.value', 'https://s3.amazonaws.com/');
      modelServingWizardEdit.findLocationBucketInput().should('have.value', 'test-bucket');
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
      modelServingWizardEdit.findCancelButton().click();
      modelServingWizardEdit.findDiscardButton().click();
    });

    it('should auto-select single connection (OCI) and prefill additional fields on edit', () => {
      const singleOCISecret = mockCustomSecretK8sResource({
        name: 'single-oci-secret',
        namespace: 'test-project',
        type: 'kubernetes.io/dockerconfigjson',
        annotations: {
          'opendatahub.io/connection-type': 'oci',
          'openshift.io/display-name': 'Single OCI Secret',
        },
        data: {
          '.dockerconfigjson':
            'eyJhdXRocyI6IHsidGVzdC5pbyI6IHsiYXV0aCI6ICJibGFoYmxhaGJsYWgifX19Cg==',
          OCI_HOST: 'dGVzdC5pby9vcmdhbml6YXRpb24K',
          OCI_MODEL_URI: 'b2NpOi8vdGVzdC5pby9vcmdhbml6YXRpb24vc2luZ2xlLW1vZGVsOmxhdGVzdA==',
          ACCESS_TYPE: 'WyJQdWxsIl0=',
        },
      });

      const singleOCIModel = mockInferenceServiceK8sResource({
        name: 'single-oci-model',
        displayName: 'Single OCI Model',
        secretName: 'single-oci-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'single-oci-secret' }],
        storageUri: 'oci://test.io/organization/single-model:latest',
      });

      // Only one connection in the project
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([singleOCISecret]),
      );

      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([singleOCIModel]),
      );

      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Single OCI Model').findKebabAction('Edit').click();

      // Verify existing connection is selected (auto-selected since it's the only one)
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit
        .findExistingConnectionValue()
        .should('have.value', 'Single OCI Secret');

      // Verify model URI is prefilled
      modelServingWizardEdit
        .findOCIModelURI()
        .should('have.value', 'test.io/organization/single-model:latest');
    });

    it('should auto-select single connection (S3) and prefill additional fields on edit', () => {
      const singleS3Secret = mockSecretK8sResource({
        name: 'single-s3-secret',
        displayName: 'Single S3 Secret',
        namespace: 'test-project',
        connectionType: 's3',
        data: {
          AWS_ACCESS_KEY_ID: 'dGVzdC1rZXk=',
          AWS_SECRET_ACCESS_KEY: 'dGVzdC1zZWNyZXQ=',
          AWS_S3_ENDPOINT: 'aHR0cHM6Ly9zMy5hbWF6b25hd3MuY29tLw==',
          AWS_S3_BUCKET: 'dGVzdC1idWNrZXQ=',
          AWS_DEFAULT_REGION: 'dXMtZWFzdC0x',
        },
      });

      const singleS3Model = mockInferenceServiceK8sResource({
        name: 'single-s3-model',
        displayName: 'Single S3 Model',
        secretName: 'single-s3-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        imagePullSecrets: [{ name: 'single-s3-secret' }],
        storageUri: 's3://test.io/single-model:latest',
        path: 'path/to/model',
      });

      // Only one connection in the project
      cy.interceptK8sList(
        { model: SecretModel, ns: 'test-project' },
        mockK8sResourceList([singleS3Secret]),
      );

      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([singleS3Model]),
      );

      cy.interceptK8sList(
        { model: ServingRuntimeModel, ns: 'test-project' },
        mockK8sResourceList([mockServingRuntimeK8sResource({})]),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Single S3 Model').findKebabAction('Edit').click();

      // Verify existing connection is selected (auto-selected since it's the only one)
      modelServingWizardEdit.findModelLocationSelectOption('Existing connection').should('exist');
      modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'Single S3 Secret');

      // Verify model path is prefilled
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    });
    it('should auto-select single PVC and prefill additional fields on edit', () => {
      const singlePVC = mockPVCK8sResource({
        name: 'single-pvc',
        namespace: 'test-project',
        displayName: 'Single PVC',
        storageClassName: 'openshift-default-sc',
        annotations: {
          'dashboard.opendatahub.io/model-name': 'single-model',
          'dashboard.opendatahub.io/model-path': 'path/to/model',
        },
      });
      const singlePVCModel = mockInferenceServiceK8sResource({
        name: 'single-pvc-model',
        displayName: 'Single PVC Model',
        secretName: 'single-pvc-secret',
        modelType: ServingRuntimeModelType.PREDICTIVE,
        storageUri: 'pvc://single-pvc/path/to/model',
      });
      cy.interceptK8sList(
        { model: PVCModel, ns: 'test-project' },
        mockK8sResourceList([singlePVC]),
      );
      cy.interceptK8sList(
        { model: InferenceServiceModel, ns: 'test-project' },
        mockK8sResourceList([singlePVCModel]),
      );
      modelServingGlobal.visit('test-project');
      modelServingGlobal.getModelRow('Single PVC').findKebabAction('Edit').click();
      modelServingWizardEdit.findModelLocationSelectOption('Cluster storage').should('exist');
      modelServingWizardEdit.findPVCSelectValue().should('have.value', 'Single PVC');
      modelServingWizardEdit.findLocationPathInput().should('have.value', 'path/to/model');
    });
  });

  describe('unsupported resource filtering', () => {
    it('should hide unsupported+unaccepted templates from the wizard runtime selector', () => {
      const unsupportedUnacceptedTemplate = mockServingRuntimeTemplateK8sResource({
        name: 'unsupported-unaccepted',
        displayName: 'Unsupported Unaccepted Runtime',
        modelTypes: [ServingRuntimeModelType.PREDICTIVE],
        annotations: {
          'opendatahub.io/support-status': 'unsupported',
        },
      });

      initIntercepts({ modelType: ServingRuntimeModelType.PREDICTIVE });

      cy.interceptK8sList(
        TemplateModel,
        mockK8sResourceList(
          [...mockStandardModelServingTemplateK8sResources(), unsupportedUnacceptedTemplate],
          { namespace: 'opendatahub' },
        ),
      );

      modelServingGlobal.visit('test-project');
      modelServingGlobal.findDeployModelButton().click();

      // Step 1: Model source
      modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).click();
      modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
      modelServingWizard.findExistingConnectionSelect().click();
      modelServingWizard.findExistingConnectionSelectOption('Test URI Secret').click();
      modelServingWizard.findNextButton().should('be.enabled').click();

      // Open manual selection
      modelServingWizard.findModelServerManualSelectRadio().click();
      modelServingWizard.findServingRuntimeTemplateSearchSelector().click();

      // Supported templates should be visible
      cy.findByTestId('servingRuntime ovms').should('exist');
      // Unsupported+unaccepted template should NOT be visible
      cy.findByTestId('servingRuntime unsupported-unaccepted').should('not.exist');
    });
  });
});
