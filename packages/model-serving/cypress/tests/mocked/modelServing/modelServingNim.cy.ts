import { mockInferenceServiceK8sResource } from '@odh-dashboard/model-serving/__mocks__/mockInferenceServiceK8sResource';
import {
  mockNimInferenceService,
  mockNimModelPVC,
  mockNimProject,
  mockNimServingRuntime,
} from '@odh-dashboard/model-serving/__mocks__/mockLegacyNimResource';
import { IdentifierResourceType, type Volume } from '@odh-dashboard/k8s-core';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  mock200Status,
  mock404Error,
  mock500Error,
} from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockCustomSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockClusterSettings } from '@odh-dashboard/internal/__mocks__/mockClusterSettings';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { mockResourceClaimTemplate } from '@odh-dashboard/k8s-core/__mocks__/mockResourceClaimTemplate';
import {
  mockDefaultHardwareProfile,
  mockHardwareProfile,
} from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockStorageClassList } from '@odh-dashboard/internal/__mocks__/mockStorageClasses';
import { mockPrometheusQueryVectorResponse } from '@odh-dashboard/internal/__mocks__/mockPrometheusQueryVectorResponse';
import {
  initInterceptsToDeployNimInWizard,
  initInterceptsToEnableNim,
} from '@odh-dashboard/cypress/cypress/utils/legacyNimUtils';
import { ResourceClaimTemplateModel, SecretModel } from '@odh-dashboard/k8s-core/api/models';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  NotebookModel,
  ProjectModel,
  PVCModel,
  ServingRuntimeModel,
  StorageClassModel,
} from '@odh-dashboard/cypress/cypress/utils/models';
import {
  deleteModelServingModal,
  modelServingGlobal,
  modelServingSection,
  modelServingWizard,
  modelServingWizardEdit,
} from '@odh-dashboard/cypress/cypress/pages/modelServing';
import {
  clusterStorage,
  updateClusterStorageModal,
} from '@odh-dashboard/cypress/cypress/pages/clusterStorage';
import { hardwareProfileSection } from '@odh-dashboard/cypress/cypress/pages/components/HardwareProfileSection';
import {
  ModelLocationSelectOption,
  ModelTypeLabel,
} from '@odh-dashboard/cypress/cypress/utils/modelServingConstants';

describe('NIM Models Deployments', () => {
  it('should be listed in the global models list', () => {
    initInterceptsToEnableNim();
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([mockNimInferenceService()]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([mockNimServingRuntime()]));

    modelServingGlobal.visit('test-project');

    // Table is visible and has 1 row
    modelServingSection.findDeploymentsTable().should('have.length', 1);

    // First row matches the NIM inference service details
    modelServingSection
      .getDeploymentRow('Test Name')
      .findProject()
      .should('contains.text', 'Test Project');
    modelServingSection
      .getDeploymentRow('Test Name')
      .findProject()
      .should('contains.text', 'NVIDIA NIM serving enabled');
    modelServingSection
      .getDeploymentRow('Test Name')
      .findServingRuntime()
      .should('have.text', 'NVIDIA NIM');
    modelServingSection.getDeploymentRow('Test Name').findAPIProtocol().should('have.text', 'REST');
  });

  it('should be allowed to be deleted and edit', () => {
    initInterceptsToEnableNim();
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([mockNimInferenceService()]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([mockNimServingRuntime()]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test Name').findKebabAction('Edit').should('exist');
    modelServingGlobal.getModelRow('Test Name').findKebabAction('Delete').should('exist');
  });

  it('should warn before deleting a shared NIM cache PVC', () => {
    const selectedDeployment = mockNimInferenceService();
    const sharedDeployment = mockInferenceServiceK8sResource({
      name: 'shared-model',
      displayName: 'Shared model',
      runtimeName: 'test-name',
    });
    const runtime = mockNimServingRuntime({ pvcName: 'nim-cache' });

    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([selectedDeployment]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([runtime]));
    cy.interceptK8s(
      'DELETE',
      { model: InferenceServiceModel, ns: 'test-project', name: 'test-name' },
      mock200Status({}),
    ).as('deleteInferenceService');
    cy.interceptK8s(
      'DELETE',
      { model: ServingRuntimeModel, ns: 'test-project', name: 'test-name' },
      mock200Status({}),
    ).as('deleteServingRuntime');
    cy.interceptK8s(
      'DELETE',
      { model: PVCModel, ns: 'test-project', name: 'nim-cache' },
      mock200Status({}),
    ).as('deleteNIMPVC');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getDeploymentRow('Test Name').findKebabAction('Delete').click();

    deleteModelServingModal.shouldBeOpen();
    deleteModelServingModal.findPVCCheckbox().should('not.be.checked');
    deleteModelServingModal.findPVCDependentsAlert().should('not.exist');

    cy.interceptK8sList(InferenceServiceModel, {
      delay: 1000,
      body: mockK8sResourceList([selectedDeployment, sharedDeployment]),
    }).as('getPVCDependentInferenceServices');
    cy.interceptK8sList(ServingRuntimeModel, {
      delay: 1000,
      body: mockK8sResourceList([runtime]),
    }).as('getPVCDependentServingRuntimes');

    deleteModelServingModal.findInput().type('Test Name');
    deleteModelServingModal.findPVCCheckbox().click();
    deleteModelServingModal.findPVCDependentsLoadingAlert().should('be.visible');
    deleteModelServingModal.findSubmitButton().should('be.disabled');
    cy.wait('@getPVCDependentInferenceServices');
    cy.wait('@getPVCDependentServingRuntimes');
    deleteModelServingModal
      .findPVCDependentsAlert()
      .should('contain.text', 'Other model deployments use this PVC')
      .and('contain.text', 'Shared model');
    deleteModelServingModal.findPVCDependentItems().should('have.length', 1);
    cy.testA11y();

    deleteModelServingModal.findSubmitButton().click();

    cy.wait('@deleteInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });
    cy.wait('@deleteInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });
    cy.wait('@deleteServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });
    cy.wait('@deleteServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });
    cy.wait('@deleteNIMPVC').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });
    cy.wait('@deleteNIMPVC').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });
  });

  it('should delete a NIM deployment when its associated PVC is already missing', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([mockNimInferenceService()]));
    cy.interceptK8sList(
      ServingRuntimeModel,
      mockK8sResourceList([mockNimServingRuntime({ pvcName: 'nim-cache' })]),
    );
    cy.interceptK8sList({ model: PVCModel, ns: 'test-project' }, mockK8sResourceList([]));
    cy.interceptK8s(
      'DELETE',
      { model: InferenceServiceModel, ns: 'test-project', name: 'test-name' },
      mock200Status({}),
    ).as('deleteInferenceService');
    cy.interceptK8s(
      'DELETE',
      { model: ServingRuntimeModel, ns: 'test-project', name: 'test-name' },
      mock200Status({}),
    ).as('deleteServingRuntime');
    cy.interceptK8s(
      'DELETE',
      { model: PVCModel, ns: 'test-project', name: 'nim-cache' },
      { statusCode: 404, body: mock404Error({}) },
    ).as('deleteMissingNIMPVC');

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getDeploymentRow('Test Name').findKebabAction('Delete').click();
    deleteModelServingModal.shouldBeOpen();
    deleteModelServingModal.findInput().type('Test Name');
    deleteModelServingModal.findPVCCheckbox().check();
    deleteModelServingModal.findPVCDependentsAlert().should('contain.text', 'PVC is not shared');
    cy.testA11y();
    deleteModelServingModal.findSubmitButton().should('be.enabled').click();

    cy.wait('@deleteMissingNIMPVC').then(({ request, response }) => {
      expect(request.url).to.include('?dryRun=All');
      expect(response?.statusCode).to.equal(404);
    });
    cy.wait('@deleteInferenceService').then(({ request }) => {
      expect(request.url).to.include('?dryRun=All');
    });
    cy.wait('@deleteInferenceService').then(({ request }) => {
      expect(request.url).not.to.include('?dryRun=All');
    });
    cy.wait('@deleteServingRuntime').then(({ request }) => {
      expect(request.url).to.include('?dryRun=All');
    });
    cy.wait('@deleteServingRuntime').then(({ request }) => {
      expect(request.url).not.to.include('?dryRun=All');
    });
    cy.wait('@deleteMissingNIMPVC').then(({ request, response }) => {
      expect(request.url).not.to.include('?dryRun=All');
      expect(response?.statusCode).to.equal(404);
    });
    deleteModelServingModal.shouldBeOpen(false);
  });

  it('should confirm deletion when the NIM cache PVC has no other dependents', () => {
    const deployment = mockNimInferenceService();
    const runtime = mockNimServingRuntime({ pvcName: 'nim-cache' });

    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([deployment]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([runtime]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getDeploymentRow('Test Name').findKebabAction('Delete').click();

    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([deployment])).as(
      'getPVCDependentInferenceServices',
    );
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([runtime])).as(
      'getPVCDependentServingRuntimes',
    );

    deleteModelServingModal.findPVCCheckbox().click();
    cy.wait('@getPVCDependentInferenceServices');
    cy.wait('@getPVCDependentServingRuntimes');
    deleteModelServingModal
      .findPVCDependentsAlert()
      .should('contain.text', 'PVC is not shared')
      .and('contain.text', 'No other model deployments use this PVC');
    cy.testA11y();
  });

  it('should require deselecting PVC cleanup when dependency lookup fails', () => {
    const deployment = mockNimInferenceService();
    const runtime = mockNimServingRuntime({ pvcName: 'nim-cache' });

    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([deployment]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([runtime]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getDeploymentRow('Test Name').findKebabAction('Delete').click();

    cy.interceptK8sList(
      { model: InferenceServiceModel, ns: 'test-project' },
      { statusCode: 500, body: mock500Error({}) },
    ).as('getPVCDependentInferenceServicesError');
    cy.interceptK8sList(
      { model: ServingRuntimeModel, ns: 'test-project' },
      mockK8sResourceList([runtime]),
    ).as('getPVCDependentServingRuntimes');

    deleteModelServingModal.findInput().type('Test Name');
    deleteModelServingModal.findPVCCheckbox().click();
    cy.wait('@getPVCDependentInferenceServicesError');
    cy.wait('@getPVCDependentServingRuntimes');
    deleteModelServingModal
      .findPVCDependentsAlert()
      .should('contain.text', 'PVC dependencies could not be determined');
    deleteModelServingModal.findSubmitButton().should('be.disabled');

    deleteModelServingModal.findPVCCheckbox().click();
    deleteModelServingModal.findSubmitButton().should('not.be.disabled');
  });

  it('should show the NIM deployment details in the expanded row on the project Models tab', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptK8sList(
      InferenceServiceModel,
      // Carry the hardware profile annotations so the expanded row resolves the saved profile
      mockK8sResourceList([
        mockNimInferenceService({
          hardwareProfileName: 'default-profile',
          hardwareProfileNamespace: 'opendatahub',
          hardwareProfileResourceVersion: '1309350',
        }),
      ]),
    );
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([mockNimServingRuntime()]));
    // Auth is enabled by default on the NIM deployment (no enable-auth=false annotation), so the
    // token table reads the deployment's service-account token secret ("<deployment-name>-sa").
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        mockCustomSecretK8sResource({
          name: 'default-name2-test-name-sa',
          namespace: 'test-project',
          annotations: {
            'openshift.io/display-name': 'default-name2',
            'kubernetes.io/service-account.name': 'test-name-sa',
          },
          type: 'kubernetes.io/service-account-token',
          // Decodes to 48 chars so the masked value renders the full 40-bullet cap
          data: { token: btoa('x'.repeat(48)) },
        }),
      ]),
    );

    modelServingSection.visit('test-project');

    const row = modelServingSection.getKServeRow('Test Name');
    row.findToggleButton().click();

    row.findDescriptionListItem('Framework').next('dd').should('have.text', 'arctic-embed-l');
    row.findDescriptionListItem('Model server replicas').next('dd').should('have.text', '1');
    row
      .findDescriptionListItem('Model server size')
      .next('dd')
      .should('contain.text', '2 CPUs, 6GiB Memory requested');
    row
      .findDescriptionListItem('Model server size')
      .next('dd')
      .should('contain.text', '4 CPUs, 8GiB Memory limit');
    row
      .findDescriptionListItem('Hardware profile')
      .next('dd')
      .should('have.text', 'default-profile');
    row.findDescriptionListItem('Users').next('dd').should('have.text', 'Project members');
    row
      .findDescriptionListItem('Availability')
      .next('dd')
      .should('have.text', 'Not available in Gen AI Studio');
    row
      .findDescriptionListItem('Token authentication')
      .next('dd')
      .should('contain.text', 'default-name2');
    row
      .findDescriptionListItem('Token authentication')
      .next('dd')
      .findByTestId('token-secret')
      .should('contain.text', '•'.repeat(40));
  });

  it('should deploy a NIM model through the wizard', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    initInterceptsToDeployNimInWizard();
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([mockNimInferenceService()]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([mockNimServingRuntime()]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    // Step 1: Model source
    modelServingWizard.findModelSourceStep().should('be.enabled');
    modelServingWizard.findNextButton().should('be.disabled');
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.NIM)
      .should('exist')
      .click();
    modelServingWizard.nim.selectImage('Snowflake Arctic Embed Large Embedding - 1.0.1');
    // NIM forces the model type - it cannot be changed
    modelServingWizard.findModelTypeSelect().should('contain.text', ModelTypeLabel.NIM);
    modelServingWizard.findModelTypeSelect().should('be.disabled');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment
    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    modelServingWizard.findModelDeploymentNameInput().type('test-model');
    // only one profile is available, so the selector is pre-filled and disabled
    modelServingWizard.selectPotentiallyDisabledProfile('default-profile');
    // NIM is always deployed as a legacy KServe model with no model format selection
    modelServingWizard.findModelFormatSelect().should('not.exist');
    modelServingWizard.findNumReplicasPlusButton().click();
    modelServingWizard.findNumReplicasInputField().should('have.value', '2');

    // PVC caching storage
    modelServingWizard.nim.findPVCNameInput().type('pr pvc test');
    modelServingWizard.nim.findSubPathInput().type('arctic-embed-l');
    modelServingWizard.nim
      .findStorageClassSelect()
      .findSelectOption('openshift-default-sc')
      .click();
    modelServingWizard.nim.setStorageSizeGi(75);
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 3: Advanced options
    modelServingWizard.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizard.findExternalRouteCheckbox().click();
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Step 4: Review
    modelServingWizard.findReviewStep().should('be.enabled');
    modelServingWizard
      .findReviewStepModelDetailsSection()
      .should('contain.text', ModelTypeLabel.NIM)
      .and('contain.text', 'nvcr.io/nim/snowflake/arctic-embed-l:1.0.1')
      .and('not.contain.text', 'Model location');
    modelServingWizard.findSubmitButton().should('be.enabled').click();

    // PVC creation — dry-run validates the PVC can be created
    cy.wait('@createPVC').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body.metadata).to.containSubset({
        namespace: 'test-project',
        annotations: {
          'dashboard.opendatahub.io/nim-pvc': 'true',
          'dashboard.opendatahub.io/nim-subpath': 'arctic-embed-l',
        },
        labels: {
          'opendatahub.io/managed': 'true',
        },
      });
      expect(interception.request.body.metadata.name).to.equal('pr-pvc-test');
      expect(interception.request.body.spec).to.containSubset({
        accessModes: ['ReadWriteOnce'],
        resources: { requests: { storage: '75Gi' } },
        storageClassName: 'openshift-default-sc',
        volumeMode: 'Filesystem',
      });
    });

    // PVC creation — real create
    cy.wait('@createPVC').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createPVC.all').then((interceptions) => {
      expect(interceptions).to.have.length(2);
    });

    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body.metadata).to.containSubset({
        name: 'test-model',
        namespace: 'test-project',
        labels: {
          'opendatahub.io/dashboard': 'true',
          'networking.kserve.io/visibility': 'exposed',
        },
        annotations: {
          'openshift.io/display-name': 'test-model',
          'security.opendatahub.io/enable-auth': 'true',
          'opendatahub.io/hardware-profile-name': 'default-profile',
          'opendatahub.io/hardware-profile-namespace': 'opendatahub',
        },
      });
      // NIM has no connection - the model comes from the NIM registry, not a connection
      expect(interception.request.body.metadata.annotations).to.not.have.property(
        'opendatahub.io/connections',
      );
      expect(interception.request.body.spec.predictor).to.containSubset({
        minReplicas: 2,
        maxReplicas: 2,
        model: {
          runtime: 'test-model',
          modelFormat: { name: 'arctic-embed-l' },
          resources: {
            requests: { cpu: '2', memory: '4Gi' },
            limits: { cpu: '2', memory: '4Gi' },
          },
        },
      });
      expect(interception.request.body.spec.predictor.model).to.not.have.property('storage');
    });

    cy.wait('@createInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body.metadata).to.containSubset({
        name: 'test-model',
        namespace: 'test-project',
        annotations: {
          'opendatahub.io/template-name': 'odh-nim-account-template',
          'opendatahub.io/template-display-name': 'NVIDIA NIM',
        },
      });
      expect(interception.request.body.spec).to.containSubset({
        supportedModelFormats: [
          { name: 'arctic-embed-l', version: '1.0.1', autoSelect: false, priority: 1 },
        ],
        // NIM mounts a shared memory volume and the PVC cache volume
        volumes: [{ name: 'shm', emptyDir: { medium: 'Memory', sizeLimit: '2Gi' } }],
      });
      // Verify the selected PVC replaced the template placeholder (no leftover nim-pvc)
      const pvcVolumes = interception.request.body.spec.volumes.filter(
        (v: Volume) => v.persistentVolumeClaim,
      );
      expect(pvcVolumes).to.have.length(1);
      expect(pvcVolumes[0].name).to.equal('pr-pvc-test');
      expect(pvcVolumes[0].persistentVolumeClaim.claimName).to.equal('pr-pvc-test');

      const kserveContainer = interception.request.body.spec.containers.find(
        (container: { name: string }) => container.name === 'kserve-container',
      );
      expect(kserveContainer).to.containSubset({
        image: 'nvcr.io/nim/snowflake/arctic-embed-l:1.0.1',
        volumeMounts: [{ name: 'shm', mountPath: '/dev/shm' }],
      });
      // Verify PVC volumeMount and NIM_CACHE_PATH env var on kserve-container
      const cacheMount = kserveContainer.volumeMounts.find(
        (vm: { mountPath: string }) => vm.mountPath === '/mnt/models/cache',
      );
      expect(cacheMount).to.not.equal(undefined);
      expect(cacheMount.name).to.equal('pr-pvc-test');
      expect(cacheMount.subPath).to.equal('arctic-embed-l');
      const cachePath = kserveContainer.env.find(
        (e: { name: string }) => e.name === 'NIM_CACHE_PATH',
      );
      expect(cachePath).to.containSubset({ value: '/mnt/models/cache' });
      // resources are sized by the InferenceService hardware profile, not the runtime container
      interception.request.body.spec.containers.forEach((container: { resources?: unknown }) => {
        expect(container).to.not.have.property('resources');
      });
    });

    cy.wait('@createServingRuntime').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@createServingRuntime.all').then((interceptions) => {
      expect(interceptions).to.have.length(2); // 1 dry-run request and 1 actual request
    });

    // Token authentication - the service account, its view role/binding and the token secret
    cy.wait('@createServiceAccount').then((interception) => {
      expect(interception.request.body.metadata).to.containSubset({
        name: 'test-model-sa',
        namespace: 'test-project',
      });
    });

    cy.wait('@createRole').then((interception) => {
      expect(interception.request.body.metadata).to.containSubset({
        name: 'test-model-view-role',
        namespace: 'test-project',
      });
      expect(interception.request.body.rules).to.containSubset([
        {
          verbs: ['get'],
          apiGroups: ['serving.kserve.io'],
          resources: ['inferenceservices'],
          resourceNames: ['test-model'],
        },
      ]);
    });

    cy.wait('@createRoleBinding').then((interception) => {
      expect(interception.request.body.metadata).to.containSubset({
        name: 'test-model-view',
        namespace: 'test-project',
      });
      expect(interception.request.body.roleRef).to.containSubset({
        kind: 'Role',
        name: 'test-model-view-role',
      });
      expect(interception.request.body.subjects).to.containSubset([
        { kind: 'ServiceAccount', name: 'test-model-sa' },
      ]);
    });

    cy.wait('@createServiceAccountSecret').then((interception) => {
      expect(interception.request.body.metadata).to.containSubset({
        name: 'default-token-test-model-sa',
        namespace: 'test-project',
        annotations: {
          'kubernetes.io/service-account.name': 'test-model-sa',
          'openshift.io/display-name': 'default-token',
        },
      });
      expect(interception.request.body.type).to.equal('kubernetes.io/service-account-token');
    });
  });

  it('should badge and prefer NVIDIA hardware profiles but not CPU profiles for NIM', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    initInterceptsToDeployNimInWizard();
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList([
        mockDefaultHardwareProfile,
        mockHardwareProfile({
          name: 'nvidia-profile',
          displayName: 'NVIDIA Profile',
          identifiers: [
            ...(mockDefaultHardwareProfile.spec.identifiers ?? []),
            {
              displayName: 'GPU',
              identifier: 'nvidia.com/gpu',
              minCount: 1,
              maxCount: 2,
              defaultCount: 1,
              resourceType: IdentifierResourceType.ACCELERATOR,
            },
          ],
        }),
      ]),
    );
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.NIM).click();
    modelServingWizard.nim.selectImage('Snowflake Arctic Embed Large Embedding - 1.0.1');
    modelServingWizard.findNextButton().should('be.enabled').click();

    // Auto-selection still picks the first profile in the response; preference only reorders
    // the options so the NVIDIA profile is listed first even though the CPU profile is first
    // in the response.
    hardwareProfileSection.findSelect().should('contain.text', 'default-profile').click();
    cy.findAllByRole('option').first().should('contain.text', 'NVIDIA Profile');
    hardwareProfileSection.findProfileOption(/NVIDIA Profile/).should('contain.text', 'Compatible');
    hardwareProfileSection
      .findProfileOption(/default-profile/)
      .should('not.contain.text', 'Compatible');
    hardwareProfileSection.findProfileOption(/NVIDIA Profile/).click();
    hardwareProfileSection.findSelect().should('contain.text', 'NVIDIA Profile');
    cy.testA11y();
  });

  it('should not offer DRA hardware profiles when the deployment method changes to NIM', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableKServe: false,
        disableNIMModelServing: false,
        nimWizard: true,
        hardwareProfileDRA: true,
      }),
    );
    initInterceptsToDeployNimInWizard();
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
    ]);
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList([
        mockDefaultHardwareProfile,
        mockHardwareProfile({ name: 'small-profile', displayName: 'Small Profile' }),
        mockHardwareProfile({
          name: 'dra-profile',
          displayName: 'DRA Profile',
          dra: { resourceClaimTemplateName: 'single-gpu' },
        }),
      ]),
    );
    cy.interceptK8sList(
      { model: ResourceClaimTemplateModel, ns: 'test-project' },
      mockK8sResourceList([mockResourceClaimTemplate({ name: 'single-gpu' })]),
    );
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));

    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.URI)
      .should('exist')
      .click();
    modelServingWizard.findUrilocationInput().should('exist').type('https://test');
    modelServingWizard.findSaveConnectionCheckbox().click();
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.PREDICTIVE).should('exist').click();
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    hardwareProfileSection.findSelect().click();
    hardwareProfileSection.selectProfileContaining('DRA Profile');
    hardwareProfileSection.findSelect().should('contain.text', 'DRA Profile');

    modelServingWizard.findModelSourceStep().click();
    modelServingWizard
      .findModelLocationSelectOption(ModelLocationSelectOption.NIM)
      .should('exist')
      .click();
    modelServingWizard.nim.selectImage('Snowflake Arctic Embed Large Embedding - 1.0.1');
    modelServingWizard.findNextButton().should('be.enabled').click();

    modelServingWizard.findModelDeploymentStep().should('be.enabled');
    hardwareProfileSection.findSelect().should('not.contain.text', 'DRA Profile');
    hardwareProfileSection.findSelect().click();
    hardwareProfileSection.findProfileOption(/Small Profile/).should('exist');
    hardwareProfileSection.findProfileOption(/DRA Profile/).should('not.exist');
    hardwareProfileSection.findSelect().click();
    hardwareProfileSection.findProfileList().should('not.exist');
    cy.testA11y();
  });

  it('should edit a NIM deployment through the wizard', () => {
    initInterceptsToEnableNim({ nimWizard: true });
    initInterceptsToDeployNimInWizard();
    cy.interceptK8sList(
      InferenceServiceModel,
      // Carry the hardware profile annotations so the wizard prefills the saved profile on edit
      mockK8sResourceList([
        mockNimInferenceService({
          isExistingResource: true,
          hardwareProfileName: 'default-profile',
          hardwareProfileNamespace: 'opendatahub',
          hardwareProfileResourceVersion: '1309350',
          hasExternalRoute: true,
          // Advanced settings prefill from the deployment on edit
          args: ['--verbose', '--log-level=debug'],
          env: [{ name: 'CUSTOM_VAR', value: 'custom-value' }],
        }),
      ]),
    );
    cy.interceptK8sList(
      ServingRuntimeModel,
      // The runtime carries the NIM image on its `kserve-container` so edit-detection recognizes
      // it and prefills the found image (arctic-embed-l 1.0.1 exists in mockNimImages -> happy path).
      // It also carries a PVC cache volume so the PVC field prefills the existing storage selection.
      mockK8sResourceList([
        mockNimServingRuntime({
          image: 'nvcr.io/nim/snowflake/arctic-embed-l:1.0.1',
          pvcName: 'my-nim-wizard-pvc',
          subPath: 'arctic-embed-l',
        }),
      ]),
    );
    // The PVC must be in the fetched list for the existing-storage select to render its name
    cy.interceptK8sList(
      { model: PVCModel, ns: 'test-project' },
      mockK8sResourceList([
        mockNimModelPVC({ name: 'my-nim-wizard-pvc', displayName: 'My NIM Wizard PVC' }),
        mockNimModelPVC({
          name: 'updated-nim-wizard-pvc',
          displayName: 'Updated NIM Wizard PVC',
        }),
      ]),
    );
    cy.interceptK8s(
      'PUT',
      { model: ServingRuntimeModel, ns: 'test-project', name: 'test-name' },
      mockNimServingRuntime({
        image: 'nvcr.io/nim/snowflake/arctic-embed-l:1.0.1',
        pvcName: 'updated-nim-wizard-pvc',
        subPath: 'updated-cache-path',
      }),
    ).as('updateServingRuntime');
    cy.interceptK8s(
      'PUT',
      { model: InferenceServiceModel, ns: 'test-project', name: 'test-name' },
      mockNimInferenceService(),
    ).as('updateInferenceService');
    // Auth is enabled by default on the NIM deployment (no enable-auth=false annotation), so the
    // token auth field reads the deployment's service-account token secret ("<deployment-name>-sa")
    // and prefills the existing service account name from the secret's display name.
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        mockCustomSecretK8sResource({
          name: 'my-existing-sa-test-name-sa',
          namespace: 'test-project',
          annotations: {
            'openshift.io/display-name': 'my-existing-sa',
            'kubernetes.io/service-account.name': 'test-name-sa',
          },
          type: 'kubernetes.io/service-account-token',
          data: { token: btoa('test-token') },
        }),
      ]),
    );

    modelServingGlobal.visit('test-project');

    // The NIM deployment is listed in the model deployments table
    modelServingSection.findDeploymentsTable().should('have.length', 1);
    modelServingGlobal.getModelRow('Test Name').findKebabAction('Edit').click();

    // Step 1: Model source - location is NVIDIA NIM and the existing image is found (no warning)
    modelServingWizardEdit.findModelSourceStep().should('be.enabled');
    modelServingWizardEdit
      .findModelLocationSelect()
      .should('contain.text', ModelLocationSelectOption.NIM)
      .should('be.disabled');
    modelServingWizardEdit.nim
      .findImageSelect()
      .find('input')
      .should('have.value', 'Snowflake Arctic Embed Large Embedding - 1.0.1');
    modelServingWizardEdit.nim
      .findImageSelect()
      .find('[aria-label="Clear input value"]')
      .should('not.exist');
    modelServingWizardEdit.nim.findImageNotFoundWarning().should('not.exist');
    // NIM forces the model type - it cannot be changed
    modelServingWizardEdit.findModelTypeSelect().should('contain.text', ModelTypeLabel.NIM);
    modelServingWizardEdit.findModelTypeSelect().should('be.disabled');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 2: Model deployment - name prefilled, no model format select (NIM is legacy KServe)
    modelServingWizardEdit.findModelDeploymentStep().should('be.enabled');
    modelServingWizardEdit.findModelDeploymentNameInput().should('have.value', 'Test Name');
    // The saved hardware profile prefills (only one profile exists, so the selector is disabled)
    modelServingWizardEdit.selectPotentiallyDisabledProfile('default-profile');
    modelServingWizardEdit.findModelFormatSelect().should('not.exist');

    // PVC caching prefills from the existing runtime's cache volume: existing-storage mode,
    // the mounted PVC preselected, and its subpath loaded from the volumeMount
    modelServingWizardEdit.nim
      .findStorageModeSelect()
      .should('contain.text', 'Use existing cluster storage');
    modelServingWizardEdit.nim.findExistingPVCInput().should('have.value', 'My NIM Wizard PVC');
    modelServingWizardEdit.nim.findSubPathInput().should('have.value', 'arctic-embed-l');
    modelServingWizardEdit.nim.selectExistingPVC('Updated NIM Wizard PVC');
    modelServingWizardEdit.nim
      .findSubPathInput()
      .type('{selectall}updated-cache-path')
      .should('have.value', 'updated-cache-path');

    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Step 3: Advanced settings - external route, token auth, the existing service account, runtime
    // args, and custom env variables all prefill from the deployment on edit
    modelServingWizardEdit.findAdvancedOptionsStep().should('be.enabled');
    modelServingWizardEdit.findExternalRouteCheckbox().should('be.checked');
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizardEdit.findSecretNameInput().should('have.value', 'my-existing-sa');
    modelServingWizardEdit
      .findRuntimeArgsTextBox()
      .should('contain.value', '--verbose\n--log-level=debug');
    modelServingWizardEdit.findEnvVariablesCheckbox().should('be.checked');
    modelServingWizardEdit.findEnvVariableName('0').should('have.value', 'CUSTOM_VAR');
    modelServingWizardEdit.findEnvVariableValue('0').should('have.value', 'custom-value');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findDeployButton().should('be.enabled').click();

    cy.wait('@updateServingRuntime').then((interception) => {
      const pvcVolume = interception.request.body.spec.volumes.find(
        (volume: { persistentVolumeClaim?: { claimName: string } }) =>
          volume.persistentVolumeClaim?.claimName === 'updated-nim-wizard-pvc',
      );
      const cacheVolumeMount = interception.request.body.spec.containers[0].volumeMounts.find(
        (volumeMount: { mountPath: string }) => volumeMount.mountPath === '/mnt/models/cache',
      );

      expect(pvcVolume?.persistentVolumeClaim?.claimName).to.equal('updated-nim-wizard-pvc');
      expect(cacheVolumeMount).to.containSubset({
        name: 'updated-nim-wizard-pvc',
        mountPath: '/mnt/models/cache',
        subPath: 'updated-cache-path',
      });
    });
    cy.wait('@updateInferenceService');
  });

  it('should NOT manage NIM PVCs in cluster storage tab NIM is disabled', () => {
    initInterceptsToEnableNim();
    cy.interceptOdh('GET /api/config', mockDashboardConfig({ disableNIMModelServing: true }));
    cy.interceptOdh('GET /api/cluster-settings', mockClusterSettings({}));
    cy.interceptK8s(ProjectModel, mockNimProject({}));
    cy.interceptK8sList(NotebookModel, mockK8sResourceList([]));
    cy.interceptK8sList(StorageClassModel, mockStorageClassList());
    cy.interceptOdh('POST /api/prometheus/pvc', {
      code: 200,
      response: mockPrometheusQueryVectorResponse({ result: [] }),
    });

    cy.interceptK8sList(
      { model: PVCModel, ns: 'test-project' },
      mockK8sResourceList([
        mockNimModelPVC({
          displayName: 'NIM Cache',
          name: 'nim-cache',
        }),
      ]),
    );

    clusterStorage.visit('test-project');

    clusterStorage.getClusterStorageRow('NIM Cache').shouldHaveStorageTypeValue('General purpose');
  });

  it('should manage NIM PVCs in cluster storage tab', () => {
    initInterceptsToEnableNim();
    cy.interceptOdh('GET /api/cluster-settings', mockClusterSettings({}));
    cy.interceptK8s(ProjectModel, mockNimProject({}));
    // NotebookModel backs the per-row root-volume/delete-action logic and the connected resources
    // column (useRelatedNotebooks) — mock it empty so those resolve instead of spinning
    cy.interceptK8sList(NotebookModel, mockK8sResourceList([]));
    cy.interceptK8sList(StorageClassModel, mockStorageClassList());
    // Mocks the "Storage size" column response
    cy.interceptOdh('POST /api/prometheus/pvc', {
      code: 200,
      response: mockPrometheusQueryVectorResponse({ result: [] }),
    });

    // A PVC caching a NIM model is annotated by the NIM deploy path
    cy.interceptK8sList(
      { model: PVCModel, ns: 'test-project' },
      mockK8sResourceList([
        mockNimModelPVC({
          displayName: 'NIM Cache',
          name: 'nim-cache',
          annotations: {
            'dashboard.opendatahub.io/nim-subpath': 'arctic-embed-l',
          },
        }),
      ]),
    );
    // KServe contributes the "Connected resources" column: a serving runtime mounting the PVC plus
    // the inference service targeting that runtime surface the deployment on the PVC's row.
    cy.interceptK8sList(
      ServingRuntimeModel,
      mockK8sResourceList([mockNimServingRuntime({ pvcName: 'nim-cache' })]),
    );
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([mockNimInferenceService()]));

    clusterStorage.visit('test-project');

    // The nim-serving package contributes the "NIM storage" context, so the PVC is labelled by it
    clusterStorage.getClusterStorageRow('NIM Cache').shouldHaveStorageTypeValue('NIM storage');

    // The connected KServe deployment is listed by its inference service display name (not the
    // serving runtime's generic "NVIDIA NIM" name)
    clusterStorage
      .getClusterStorageRow('NIM Cache')
      .findConnectedResources()
      .should('contain.text', 'Test Name');

    const storageRow = clusterStorage.getClusterStorageRow('NIM Cache');
    storageRow.findKebabAction('Edit storage').click();
    updateClusterStorageModal.findNimSubpathInput().should('have.value', 'arctic-embed-l');
    updateClusterStorageModal.findNimSubpathInput().fill('new-model-path');

    cy.interceptK8s('PUT', PVCModel, mockNimModelPVC({ name: 'nim-cache' })).as('updateNimStorage');
    updateClusterStorageModal.findSubmitButton().click();

    cy.wait('@updateNimStorage').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body).to.containSubset({
        metadata: {
          annotations: {
            'dashboard.opendatahub.io/nim-pvc': 'true',
            'dashboard.opendatahub.io/nim-subpath': 'new-model-path',
          },
          name: 'nim-cache',
          namespace: 'test-project',
        },
      });
    });
  });
});
