import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  mock200Status,
  mock403ErrorWithDetails,
  mock404Error,
} from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockPodK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockPodK8sResource';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockServingRuntimeK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeK8sResource';
import {
  mockInvalidTemplateK8sResource,
  mockServingRuntimeTemplateK8sResource,
} from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import type { TemplateKind } from '@odh-dashboard/k8s-core';
import {
  type InferenceServiceKind,
  type ServingRuntimeKind,
  ServingRuntimePlatform,
} from '@odh-dashboard/model-serving/shared';
import {
  mockConnectionTypeConfigMap,
  mockModelServingFields,
  mockOciConnectionTypeConfigMap,
} from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import {
  mockGlobalScopedHardwareProfiles,
  mockProjectScopedHardwareProfiles,
  mockHardwareProfile,
} from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { deleteModal } from '@odh-dashboard/cypress/cypress/pages/components/DeleteModal';
import {
  kserveModalEdit,
  modelServingGlobal,
  modelServingSection,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import { PodModel, SecretModel } from '@odh-dashboard/k8s-core/api/models';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  ProjectModel,
  ServingRuntimeModel,
  TemplateModel,
} from '@odh-dashboard/cypress/cypress/utils/models';
import { be } from '@odh-dashboard/cypress/cypress/utils/should';
import { asClusterAdminUser } from '@odh-dashboard/cypress/cypress/utils/mockUsers';
import { testPagination } from '@odh-dashboard/cypress/cypress/utils/pagination';
import { initInterceptsForAllProjects } from '@odh-dashboard/cypress/cypress/utils/servingUtils';
import { nimDeployModal } from '@odh-dashboard/cypress/cypress/pages/components/NIMDeployModal';

type HandlersProps = {
  disableKServeConfig?: boolean;
  projectEnableKServe?: boolean;
  servingRuntimes?: ServingRuntimeKind[];
  inferenceServices?: InferenceServiceKind[];
  delayInferenceServices?: boolean;
  delayServingRuntimes?: boolean;
  disableKServeMetrics?: boolean;
  disableServingRuntimeParamsConfig?: boolean;
  disableProjectScoped?: boolean;
  servingRuntimesTemplates?: TemplateKind[];
  hardwareProfileDRA?: boolean;
};

const initIntercepts = ({
  disableKServeConfig,
  projectEnableKServe = true,
  servingRuntimes = [mockServingRuntimeK8sResource({})],
  inferenceServices = [mockInferenceServiceK8sResource({})],
  delayInferenceServices,
  delayServingRuntimes,
  disableKServeMetrics,
  disableServingRuntimeParamsConfig,
  disableProjectScoped = true,
  hardwareProfileDRA = false,
}: HandlersProps) => {
  cy.interceptOdh(
    'GET /api/dsc/status',
    mockDscStatus({
      components: {
        [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
      },
    }),
  );
  cy.interceptOdh(
    'GET /api/config',
    mockDashboardConfig({
      disableKServe: disableKServeConfig,
      disableKServeMetrics,
      disableServingRuntimeParams: disableServingRuntimeParamsConfig,
      disableProjectScoped,
      hardwareProfileDRA,
    }),
  );

  // Mock hardware profiles — use distinct aliases so cy.wait() can target each one
  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'test-project' },
    mockK8sResourceList(mockProjectScopedHardwareProfiles),
  ).as('projectHardwareProfiles');

  cy.interceptK8sList(
    { model: HardwareProfileModel, ns: 'opendatahub' },
    mockK8sResourceList(mockGlobalScopedHardwareProfiles),
  ).as('globalHardwareProfiles');

  cy.interceptK8sList(
    TemplateModel,
    mockK8sResourceList(
      [
        mockServingRuntimeTemplateK8sResource({
          name: 'template-2',
          displayName: 'OpenVINO',
          platforms: [ServingRuntimePlatform.SINGLE],
        }),
        mockServingRuntimeTemplateK8sResource({
          name: 'template-3',
          displayName: 'Caikit',
          platforms: [ServingRuntimePlatform.SINGLE],
          supportedModelFormats: [
            {
              autoSelect: true,
              name: 'openvino_ir',
              version: 'opset1',
            },
          ],
        }),
        mockInvalidTemplateK8sResource({}),
      ],
      { namespace: 'test-project' },
    ),
  );

  cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList(servingRuntimes));
  cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList(inferenceServices));
  cy.interceptK8sList(SecretModel, mockK8sResourceList([mockSecretK8sResource({})]));
  cy.interceptK8sList(
    { model: ServingRuntimeModel, ns: 'test-project' },
    {
      delay: delayServingRuntimes ? 500 : 0, //TODO: Remove the delay when we add support for loading states
      body: mockK8sResourceList(servingRuntimes),
    },
  );
  cy.interceptK8sList(
    { model: ServingRuntimeModel, ns: undefined },
    {
      delay: delayServingRuntimes ? 500 : 0, //TODO: Remove the delay when we add support for loading states
      body: mockK8sResourceList(servingRuntimes),
    },
  ).as('getServingRuntimes');
  cy.interceptK8sList(
    { model: InferenceServiceModel, ns: 'test-project' },
    {
      // Delay primary resource: ServingRuntimes/Pods are skipped when InferenceServices are empty.
      delay: delayInferenceServices ? 500 : 0,
      body: mockK8sResourceList(inferenceServices),
    },
  );
  cy.interceptK8sList(
    { model: InferenceServiceModel, ns: undefined },
    {
      delay: delayInferenceServices ? 500 : 0, //TODO: Remove the delay when we add support for loading states
      body: mockK8sResourceList(inferenceServices),
    },
  ).as('getInferenceServices');
  cy.interceptK8s(
    'POST',
    { model: InferenceServiceModel, ns: 'test-project' },
    { statusCode: 500 },
  ).as('inferenceServicesError');
  cy.interceptK8sList(
    SecretModel,
    mockK8sResourceList([mockSecretK8sResource({ namespace: 'test-project' })]),
  );
  cy.interceptK8s(ServingRuntimeModel, mockServingRuntimeK8sResource({}));
  cy.interceptK8sList(
    ProjectModel,
    mockK8sResourceList([mockProjectK8sResource({ enableKServe: projectEnableKServe })]),
  );
  cy.interceptK8sList(
    TemplateModel,
    mockK8sResourceList(
      [
        mockServingRuntimeTemplateK8sResource({
          name: 'template-2',
          displayName: 'Caikit',
          platforms: [ServingRuntimePlatform.SINGLE],
          containerName: 'kserve-container',
          containerEnvVars: [{ name: 'HF_HOME', value: '/tmp/hf_home' }],
        }),
        mockServingRuntimeTemplateK8sResource({
          name: 'template-4',
          displayName: 'Serving Runtime with No Annotations',
        }),
        mockInvalidTemplateK8sResource({}),
      ],
      { namespace: 'opendatahub' },
    ),
  );

  cy.interceptOdh('GET /api/connection-types', [
    mockConnectionTypeConfigMap({
      displayName: 'URI - v1',
      name: 'uri-v1',
      category: ['existing-category'],
      fields: [
        {
          type: 'uri',
          name: 'URI field test',
          envVar: 'URI',
          required: true,
          properties: {},
        },
      ],
    }),
    mockOciConnectionTypeConfigMap(),
    mockConnectionTypeConfigMap({
      name: 's3',
      displayName: 'S3 compatible object storage - v1',
      description: 'description 2',
      category: ['existing-category'],
      fields: mockModelServingFields,
    }),
  ]);
};

describe('Model Serving Global', () => {
  it('Empty State No Serving Runtime', () => {
    initIntercepts({
      disableKServeConfig: false,
      servingRuntimes: [],
      inferenceServices: [],
    });

    modelServingGlobal.visit('test-project');

    modelServingGlobal.shouldBeEmpty();

    // Test that the button is enabled
    cy.findByTestId('empty-state-title').should('exist');
    modelServingGlobal.findDeployModelButton().should('be.enabled');
  });

  it('Should show the no platforms message when no deployment methods are available', () => {
    initIntercepts({
      servingRuntimes: [],
      inferenceServices: [],
    });
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: true,
        disableLLMd: true,
      }),
    );
    modelServingGlobal.visit('test-project');
    modelServingGlobal.findNoPlatformsMessage().should('exist');
  });

  it('Should not get stuck in loading state when no projects exist as user', () => {
    // Use basic user
    initIntercepts({
      servingRuntimes: [],
      inferenceServices: [],
    });

    // Mock empty projects list
    cy.interceptK8sList(ProjectModel, mockK8sResourceList([]));
    modelServingGlobal.visit();
    modelServingGlobal.shouldShowNoProjectsPage();
    modelServingGlobal.findCreateProjectButton().should('be.enabled');
  });

  it('All projects loading and cancel', () => {
    asClusterAdminUser();
    initIntercepts({
      delayInferenceServices: true,
      servingRuntimes: [],
      inferenceServices: [],
    });

    // Visit the all-projects view (no project name passed here)
    modelServingGlobal.visit();

    // Wait for the loading state to be visible and hit the cancel button -> this redirects to the preferred project page
    modelServingGlobal.shouldWaitAndCancel();

    // Verify the empty state is visible
    modelServingGlobal.shouldBeEmpty();

    cy.url().should('include', '/deployments/test-project');
  });

  it('All projects with every type of serving listed', () => {
    asClusterAdminUser();
    initInterceptsForAllProjects({ nimWizard: false });

    // Visit the all-projects view and ensure each project type is listed
    modelServingGlobal.visit();
    [
      {
        model: 'KServe Model',
        project: 'KServe Project',
        servingType: 'Single-model serving enabled',
      },
      {
        model: 'NIM Model',
        project: 'NIM Project',
        servingType: 'NVIDIA NIM serving enabled',
      },
    ].forEach((row) => {
      modelServingSection.getDeploymentRow(row.model).findProject().findByText(row.project);
      modelServingSection.getDeploymentRow(row.model).findProject().findByText(row.servingType);
    });
    // Double check NIM Runtime is listed
    modelServingSection
      .getDeploymentRow('NIM Model')
      .findServingRuntime()
      .should('contain.text', 'NVIDIA NIM');

    // Open each modal and make sure it is the correct one
    modelServingGlobal.getModelRow('KServe Model').findKebabAction('Edit').click();
    // KServe Modal has section at the bottom for configuring params
    kserveModalEdit.findConfigurationParamsSection().should('exist');
    kserveModalEdit.findCancelButton().click();

    modelServingGlobal.getModelRow('NIM Model').findKebabAction('Edit').click();
    // NIM Modal is the only one that has pvc-size
    nimDeployModal.findNimStorageSizeInput().should('exist');
  });

  it('Empty State No Project Selected', () => {
    initIntercepts({ inferenceServices: [] });

    // Visit the all-projects view (no project name passed here)
    modelServingGlobal.visit();

    modelServingGlobal.shouldBeEmpty();

    // Test that the button is enabled
    modelServingGlobal.findDeployModelButton().should('be.enabled');
  });

  it('Delete model', () => {
    initIntercepts({});

    cy.interceptK8s(
      'DELETE',
      {
        model: InferenceServiceModel,
        ns: 'test-project',
        name: 'test-inference-service',
      },
      mock200Status({}),
    ).as('deleteModel');

    modelServingGlobal.visit('test-project');

    // user flow for deleting a project
    modelServingGlobal
      .getModelRow('Test Inference Service')
      .findKebabAction(/^Delete/)
      .click();

    // Test that can submit on valid form
    deleteModal.shouldBeOpen();
    deleteModal.findSubmitButton().should('be.disabled');

    deleteModal.findInput().type('Test Inference Service');
    deleteModal.findSubmitButton().should('be.enabled');

    // add trailing space
    deleteModal.findInput().type('x');
    deleteModal.findSubmitButton().should('be.disabled');

    deleteModal.findInput().clear().type('Test Inference Service');
    deleteModal.findSubmitButton().should('be.enabled');

    deleteModal.findSubmitButton().click();

    cy.wait('@deleteModel');
  });

  it('should show Failed and pod diagnostics for a KServe container in CrashLoopBackOff', () => {
    const failureMessage =
      'Back-off restarting failed container kserve-container in pod crashloop-kserve-pod';
    initIntercepts({
      inferenceServices: [
        mockInferenceServiceK8sResource({
          name: 'crashloop-kserve-model',
          displayName: 'CrashLoop KServe Model',
          isReady: false,
          activeModelState: 'Pending',
          targetModelState: 'Loading',
        }),
      ],
    });
    cy.interceptK8sList(
      { model: PodModel, ns: 'test-project' },
      mockK8sResourceList([
        mockPodK8sResource({
          name: 'crashloop-kserve-pod',
          isRunning: false,
          labels: { 'serving.kserve.io/inferenceservice': 'crashloop-kserve-model' },
          containerStatuses: [
            {
              name: 'kserve-container',
              ready: false,
              state: {
                waiting: { reason: 'CrashLoopBackOff', message: failureMessage },
              },
            },
          ],
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');

    modelServingGlobal
      .getDeploymentRow('CrashLoop KServe Model')
      .findStatusLabel('Failed')
      .should('be.visible');
    modelServingGlobal
      .openDeploymentStatusModal('CrashLoop KServe Model')
      .should('be.visible')
      .and('contain.text', 'CrashLoopBackOff')
      .and('contain.text', failureMessage);
    cy.testA11y();
  });

  it('Navigate to kserve model metrics page only if enabled', () => {
    initIntercepts({});
    modelServingGlobal.visit('test-project');

    // Verify initial run rows exist
    modelServingGlobal.getModelRow('Test Inference Service').should('have.length', 1);
    modelServingGlobal.getModelMetricLink('Test Inference Service').should('not.exist');

    initIntercepts({
      disableKServeMetrics: false,
      inferenceServices: [
        mockInferenceServiceK8sResource({
          activeModelState: 'Loaded',
        }),
      ],
    });
    modelServingGlobal.visit('test-project');

    modelServingGlobal.getModelRow('Test Inference Service').should('have.length', 1);
    modelServingGlobal.getModelMetricLink('Test Inference Service').should('be.visible');
    modelServingGlobal.getModelMetricLink('Test Inference Service').click();
    cy.findByTestId('app-page-title').should('have.text', 'Test Inference Service metrics');
  });

  it('Display the version label and status label correctly', () => {
    const servingRuntimeWithLatestVersion = mockServingRuntimeK8sResource({
      namespace: 'test-project',
      name: 'test-inference-service-latest',
      templateName: 'template-2',
      version: '1.0.0',
    });
    const servingRuntimeWithOutdatedVersion = mockServingRuntimeK8sResource({
      namespace: 'test-project',
      name: 'test-inference-service-outdated',
      templateName: 'template-2',
      version: '0.5.0',
    });
    const inferenceServiceLatest = mockInferenceServiceK8sResource({
      name: 'test-inference-service-latest',
      namespace: 'test-project',
      displayName: 'Latest Model',
      runtimeName: 'test-inference-service-latest',
    });
    const inferenceServiceOutdated = mockInferenceServiceK8sResource({
      name: 'test-inference-service-outdated',
      namespace: 'test-project',
      displayName: 'Outdated Model',
      runtimeName: 'test-inference-service-outdated',
    });

    initIntercepts({
      servingRuntimes: [servingRuntimeWithLatestVersion, servingRuntimeWithOutdatedVersion],
      inferenceServices: [inferenceServiceLatest, inferenceServiceOutdated],
    });

    modelServingGlobal.visit('test-project');

    const latestRow = modelServingSection.getDeploymentRow('Latest Model');
    latestRow.findServingRuntimeVersionLabel().should('contain.text', '1.0.0');
    latestRow.findServingRuntimeVersionStatusLabel().should('have.text', 'Latest');

    const outdatedRow = modelServingSection.getDeploymentRow('Outdated Model');
    outdatedRow.findServingRuntimeVersionLabel().should('contain.text', '0.5.0');
    outdatedRow.findServingRuntimeVersionStatusLabel().should('have.text', 'Outdated');
  });

  it('Not display the version label if the annotation is absent', () => {
    const servingRuntimeWithoutVersion = mockServingRuntimeK8sResource({});

    initIntercepts({
      servingRuntimes: [servingRuntimeWithoutVersion],
    });

    modelServingGlobal.visit('test-project');
    modelServingSection
      .getDeploymentRow('Test Inference Service')
      .findServingRuntimeVersionLabel()
      .should('not.exist');
    modelServingSection
      .getDeploymentRow('Test Inference Service')
      .findServingRuntimeVersionStatusLabel()
      .should('not.exist');
  });

  it('Check table row expandable section', () => {
    initIntercepts({
      inferenceServices: [
        mockInferenceServiceK8sResource({
          name: 'llama-service',
          displayName: 'Llama Service',
          runtimeName: 'llama-service',
        }),
      ],
      servingRuntimes: [
        mockServingRuntimeK8sResource({
          name: 'llama-service',
          displayName: 'Llama Service',
          namespace: 'test-project',
        }),
      ],
    });

    modelServingGlobal.visit('test-project');
    const kserveRow = modelServingSection.getKServeRow('Llama Service');
    kserveRow.findExpansion().should(be.collapsed);
    kserveRow.findToggleButton().click();
    kserveRow.findDescriptionListItem('Framework').next('dd').should('have.text', 'onnx-1');
    kserveRow
      .findDescriptionListItem('Hardware profile')
      .next('dd')
      .should('have.text', 'Small Profile');
  });

  describe('DRA claim template in the expanded deployment row', () => {
    const initDRAIntercepts = (
      inferenceService: InferenceServiceKind,
      hardwareProfileDRA = true,
    ) => {
      initIntercepts({ inferenceServices: [inferenceService], hardwareProfileDRA });
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          ...mockGlobalScopedHardwareProfiles,
          mockHardwareProfile({
            name: 'dra-profile',
            displayName: 'DRA Profile',
            dra: { resourceClaimTemplateName: 'single-mig-partition' },
          }),
        ]),
      );
    };

    it('should show the claim template of a DRA deployment', () => {
      initDRAIntercepts(
        mockInferenceServiceK8sResource({
          hardwareProfileName: 'dra-profile',
          hardwareProfileNamespace: 'opendatahub',
          resourceClaims: [{ name: 'hwp-dra', resourceClaimTemplateName: 'single-gpu' }],
        }),
      );

      modelServingGlobal.visit('test-project');
      const kserveRow = modelServingSection.getKServeRow('Test Inference Service');
      kserveRow.findToggleButton().click();
      kserveRow
        .findHardwareProfileDRADetails()
        .should('contain.text', 'Claim template')
        .and('contain.text', 'Tech Preview');
      kserveRow.findHardwareProfileDRATemplate().should('have.text', 'single-gpu');
      kserveRow
        .findDescriptionListItem('Hardware profile')
        .next('dd')
        .should('contain.text', 'DRA Profile');
    });

    it('should not show the claim template of a DRA deployment when DRA hardware profiles are disabled', () => {
      initDRAIntercepts(
        mockInferenceServiceK8sResource({
          hardwareProfileName: 'dra-profile',
          hardwareProfileNamespace: 'opendatahub',
          resourceClaims: [{ name: 'hwp-dra', resourceClaimTemplateName: 'single-gpu' }],
        }),
        false,
      );

      modelServingGlobal.visit('test-project');
      const kserveRow = modelServingSection.getKServeRow('Test Inference Service');
      kserveRow.findToggleButton().click();
      kserveRow
        .findDescriptionListItem('Hardware profile')
        .next('dd')
        .should('contain.text', 'DRA Profile');
      kserveRow.findHardwareProfileDRADetails().should('not.exist');
      kserveRow.findExpansion().should('not.contain.text', 'Claim template');
      kserveRow.findExpansion().should('not.contain.text', 'Tech Preview');
      cy.testA11y();
    });

    it('should not show a claim template for a non-DRA deployment', () => {
      initDRAIntercepts(
        mockInferenceServiceK8sResource({
          hardwareProfileName: 'small-profile',
          hardwareProfileNamespace: 'opendatahub',
        }),
      );

      modelServingGlobal.visit('test-project');
      const kserveRow = modelServingSection.getKServeRow('Test Inference Service');
      kserveRow.findToggleButton().click();
      kserveRow
        .findDescriptionListItem('Hardware profile')
        .next('dd')
        .should('have.text', 'Small Profile');
      kserveRow.findHardwareProfileDRADetails().should('not.exist');
    });
  });

  describe('Table filter and pagination', () => {
    it('filter by name', () => {
      initIntercepts({});
      modelServingGlobal.visit('test-project');

      // Verify initial run rows exist
      modelServingGlobal.getModelRow('Test Inference Service').should('have.length', 1);

      // Select the "Name" filter
      const modelServingGlobalToolbar = modelServingGlobal.getTableToolbar();
      modelServingGlobalToolbar.findFilterMenuOption('filter-toolbar-dropdown', 'Name').click();
      modelServingGlobalToolbar.findSearchInput().type('Test Inference Service');
      // Verify only rows with the typed run name exist
      modelServingGlobal.getModelRow('Test Inference Service').should('exist');
      // Verify sort button works
      modelServingGlobal.findSortButton('Model deployment name').click();
      modelServingGlobal.findSortButton('Model deployment name').should(be.sortAscending);
      modelServingGlobal.findSortButton('Model deployment name').click();
      modelServingGlobal.findSortButton('Model deployment name').should(be.sortDescending);

      // Search for non-existent run name
      modelServingGlobalToolbar.findSearchInput().clear().type('Test Service');

      // Verify no results were found
      modelServingGlobal.findEmptyResults().should('exist');
    });

    it('filter by project', () => {
      initIntercepts({});
      modelServingGlobal.visit('test-project');

      // Verify initial run rows exist
      modelServingGlobal.getModelRow('Test Inference Service').should('have.length', 1);

      // Select the "Project" filter
      const modelServingGlobalToolbar = modelServingGlobal.getTableToolbar();
      modelServingGlobalToolbar.findFilterMenuOption('filter-toolbar-dropdown', 'Project').click();
      modelServingGlobalToolbar.findSearchInput().type('test project');
      // Verify only rows with the typed run name exist
      modelServingGlobal.getModelRow('Test Inference Service').should('exist');
      // Verify sort button works
      modelServingGlobal.findSortButton('Project').click();
      modelServingGlobal.findSortButton('Project').should(be.sortAscending);
      modelServingGlobal.findSortButton('Project').click();
      modelServingGlobal.findSortButton('Project').should(be.sortDescending);

      // Search for non-existent run name
      modelServingGlobalToolbar.findSearchInput().clear().type('Test Service');

      // Verify no results were found
      modelServingGlobal.findEmptyResults().should('exist');
    });

    it('Sort model by last deployed', () => {
      const inferenceServiceNew = mockInferenceServiceK8sResource({
        namespace: 'test-project',
        name: 'new-model',
        displayName: 'New Model',
        runtimeName: 'test-inference-service-latest',
        lastTransitionTime: '2025-07-10T12:12:41Z',
        activeModelState: 'Loaded',
        isReady: true,
      });
      const inferenceServiceOld = mockInferenceServiceK8sResource({
        namespace: 'test-project',
        name: 'old-model',
        displayName: 'Old Model',
        runtimeName: 'test-inference-service-outdated',
        lastTransitionTime: '2024-09-04T16:12:41Z',
        activeModelState: 'Loaded',
        isReady: true,
      });
      initIntercepts({
        inferenceServices: [inferenceServiceNew, inferenceServiceOld],
      });

      modelServingGlobal.visit('test-project');

      modelServingGlobal.findSortButton('Last deployed').click();
      modelServingGlobal.findSortButton('Last deployed').should(be.sortDescending);
      modelServingGlobal.findSortButton('Last deployed').click();
      modelServingGlobal.findSortButton('Last deployed').should(be.sortAscending);

      const oldModelRow = modelServingSection.getDeploymentRow('Old Model');
      oldModelRow.findLastDeployedTimestamp().trigger('mouseenter');
      cy.findByRole('tooltip').should('contain.text', '9/4/2024, 4:12:41 PM UTC');
    });

    it('Validate pagination', () => {
      const totalItems = 50;
      const mockInferenceService: InferenceServiceKind[] = Array.from(
        { length: totalItems },
        (_, i) =>
          mockInferenceServiceK8sResource({
            name: `test-inference-service-${i}`,
            displayName: `Test Inference Service-${i}`,
          }),
      );
      initIntercepts({ inferenceServices: mockInferenceService });
      modelServingGlobal.visit('test-project');

      // top pagination
      testPagination({
        totalItems,
        firstElement: 'Test Inference Service-0',
        paginationVariant: 'top',
      });

      // bottom pagination
      testPagination({
        totalItems,
        firstElement: 'Test Inference Service-0',
        paginationVariant: 'bottom',
      });
    });

    describe('redirect from v2 to v3 route', () => {
      beforeEach(() => {
        initIntercepts({});
      });

      it('root', () => {
        cy.visitWithLogin('/modelServing');
        cy.findByTestId('app-tab-page-title').contains('Model deployments');
        cy.url().should('include', '/ai-hub/models/deployments');
      });

      it('metrics', () => {
        cy.visitWithLogin('/modelServing/test-project/metrics/test-inference-service');
        cy.findByTestId('app-page-title').contains('Test Inference Service metrics');
        cy.url().should(
          'include',
          '/ai-hub/models/deployments/test-project/metrics/test-inference-service',
        );
      });

      it('metrics performance', () => {
        cy.visitWithLogin('/modelServing/test-project/metrics/test-inference-service/performance');
        cy.findByTestId('app-page-title').contains('Test Inference Service metrics');
        cy.url().should(
          'include',
          '/ai-hub/models/deployments/test-project/metrics/test-inference-service/performance',
        );
      });
    });
  });

  describe('Model Serving Hardware Profile Binding State Labels', () => {
    it('should show "Deleted" label when hardware profile is deleted', () => {
      initIntercepts({});
      // Mock inference service with non-existent hardware profile annotation
      cy.interceptK8sList(
        {
          model: InferenceServiceModel,
          ns: 'test-project',
        },
        mockK8sResourceList([
          mockInferenceServiceK8sResource({
            name: 'test-model',
            displayName: 'Test Model',
            namespace: 'test-project',
            hardwareProfileName: 'deleted-profile', // Non-existent profile
            hardwareProfileResourceVersion: '104110942',
          }),
        ]),
      );

      // Mock the hardware profile as deleted (404 error)
      cy.interceptK8s(
        {
          model: HardwareProfileModel,
          ns: 'opendatahub',
          name: 'deleted-profile',
        },
        {
          statusCode: 404,
          body: mock404Error({}),
        },
      );

      modelServingGlobal.visit('test-project');

      // Verify "Deleted" label appears in hardware profile column
      const deletedLabel = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileDeletedLabel();

      deletedLabel.should('be.visible');
      deletedLabel.click();

      // Verify "Deleted" popover shows correct message
      const popover = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileDeletedPopover();
      popover.title().should('be.visible');
      popover.body().should('be.visible');
    });

    it('should show "Disabled" label when hardware profile is disabled', () => {
      const mockInferenceService = mockInferenceServiceK8sResource({
        name: 'test-model',
        displayName: 'Test Model',
        namespace: 'test-project',
        hardwareProfileName: 'disabled-profile',
      });

      // Set up proper intercepts with hardware profiles enabled
      initIntercepts({
        inferenceServices: [mockInferenceService],
      });

      // Mock disabled hardware profile
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({
            name: 'disabled-profile',
            displayName: 'Disabled Profile',
            annotations: {
              'opendatahub.io/disabled': 'true',
            },
            identifiers: [
              {
                displayName: 'CPU',
                identifier: 'cpu',
                minCount: '1',
                maxCount: '2',
                defaultCount: '1',
              },
              {
                displayName: 'Memory',
                identifier: 'memory',
                minCount: '2Gi',
                maxCount: '4Gi',
                defaultCount: '2Gi',
              },
            ],
          }),
        ]),
      );

      modelServingGlobal.visit('test-project');

      // Verify "Disabled" label appears in hardware profile column
      const disabledLabel = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileDisabledLabel();
      disabledLabel.should('be.visible');
      disabledLabel.click();

      // Verify "Disabled" popover shows correct message
      const popover = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileDisabledPopover();
      popover.title().should('be.visible');
      popover.body().should('be.visible');
    });

    it('should show "Updated" label when hardware profile spec has changed', () => {
      const mockInferenceService = mockInferenceServiceK8sResource({
        name: 'test-model',
        displayName: 'Test Model',
        namespace: 'test-project',
        hardwareProfileName: 'updated-profile',
        hardwareProfileResourceVersion: '104110942',
      });

      // Set up proper intercepts with hardware profiles enabled
      initIntercepts({
        inferenceServices: [mockInferenceService],
      });

      // Mock hardware profile with different spec (updated)
      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        mockK8sResourceList([
          mockHardwareProfile({
            name: 'updated-profile',
            displayName: 'Updated Profile',
            enabled: true,
            identifiers: [
              {
                displayName: 'CPU',
                identifier: 'cpu',
                minCount: '2', // Changed from 1 to 2
                maxCount: '4', // Changed from 1 to 4
                defaultCount: '2', // Changed from 1 to 2
              },
              {
                displayName: 'Memory',
                identifier: 'memory',
                minCount: '4Gi',
                maxCount: '8Gi',
                defaultCount: '4Gi',
              },
            ],
            resourceVersion: '104110943',
          }),
        ]),
      );

      modelServingGlobal.visit('test-project');

      // Verify "Updated" label appears in hardware profile column
      const updatedLabel = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileUpdatedLabel();
      updatedLabel.should('be.visible');
      updatedLabel.click();

      // Verify "Updated" popover shows correct message
      const popover = modelServingGlobal
        .getDeploymentRow('Test Model')
        .findHardwareProfileUpdatedPopover();
      popover.title().should('be.visible');
      popover.body().should('be.visible');
    });

    it('should show error icon with popover when hardware profile fails to load (non-404 error)', () => {
      const mockInferenceService = mockInferenceServiceK8sResource({
        name: 'test-model',
        displayName: 'Test Model',
        namespace: 'test-project',
        hardwareProfileName: 'error-profile',
      });

      initIntercepts({
        inferenceServices: [mockInferenceService],
      });

      cy.interceptK8sList(
        { model: HardwareProfileModel, ns: 'opendatahub' },
        {
          statusCode: 403,
          body: mock403ErrorWithDetails({}),
        },
      );

      modelServingGlobal.visit('test-project');

      const modelRow = modelServingGlobal.getDeploymentRow('Test Model');
      const errorIcon = modelRow.findHardwareProfileErrorIcon();
      errorIcon.should('exist');
      errorIcon.trigger('mouseenter');
      const errorPopoverTitle = modelRow.findHardwareProfileErrorPopover();
      errorPopoverTitle.should('be.visible');
    });
  });
});
