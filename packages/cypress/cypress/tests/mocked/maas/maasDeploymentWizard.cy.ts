import YAML from 'js-yaml';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { mockMaaSModelRef } from '@odh-dashboard/internal/__mocks__/mockMaaSModelRefResource';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  mock403Error,
  mock404Error,
  mock500Error,
} from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import { mockSecretK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockGlobalScopedHardwareProfiles } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockStandardModelServingTemplateK8sResources } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import { SecretModel, SelfSubjectAccessReviewModel } from '@odh-dashboard/k8s-core/api/models';
import { mockSelfSubjectAccessReview } from '@odh-dashboard/internal/__mocks__/mockSelfSubjectAccessReview';
import { hardwareProfileSection } from '../../../pages/components/HardwareProfileSection';
import { ModelLocationSelectOption, ModelTypeLabel } from '../../../utils/modelServingConstants';
import { maasWizardField } from '../../../pages/modelsAsAService';
import {
  modelServingGlobal,
  modelServingWizard,
  modelServingWizardEdit,
} from '../../../pages/modelServing';
import {
  initMockGatewayIntercepts,
  initMockModelAuthIntercepts,
} from '../../../utils/modelServingUtils';
import {
  HardwareProfileModel,
  InferenceServiceModel,
  LLMInferenceServiceModel,
  ProjectModel,
  ServingRuntimeModel,
  TemplateModel,
} from '../../../utils/models';

describe('MaaS Deployment Wizard', () => {
  const initMaaSDeploymentIntercepts = () => {
    cy.interceptOdh(
      'GET /api/dsc/status',
      mockDscStatus({
        components: {
          [DataScienceStackComponent.K_SERVE]: { managementState: 'Managed' },
          [DataScienceStackComponent.OGX_OPERATOR]: { managementState: 'Managed' },
        },
        conditions: [{ type: MODELS_AS_A_SERVICE_READY, status: 'True', reason: 'Ready' }],
      }),
    );
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableNIMModelServing: true,
        disableKServe: false,
        genAiStudio: true,
        modelAsService: true,
        disableLLMd: false,
        llmGatewayField: true,
      }),
    );

    initMockGatewayIntercepts({
      gateways: [
        {
          name: 'maas-default-gateway',
          namespace: 'openshift-ingress',
          listener: 'http',
          status: 'Ready',
        },
        { name: 'test-gateway', namespace: 'test-ns', listener: 'http', status: 'Ready' },
        { name: 'other-gateway', namespace: 'other-ns', listener: 'http', status: 'Ready' },
      ],
    });
    cy.interceptOdh('GET /api/components', null, []);
    cy.interceptK8sList(
      { model: HardwareProfileModel, ns: 'opendatahub' },
      mockK8sResourceList(mockGlobalScopedHardwareProfiles),
    );
    cy.interceptK8sList(
      { model: SecretModel, ns: 'test-project' },
      mockK8sResourceList([
        mockSecretK8sResource({ name: 'test-s3-secret', displayName: 'test-s3-secret' }),
      ]),
    );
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
    ]).as('getConnectionTypes');
    cy.interceptK8sList(
      TemplateModel,
      mockK8sResourceList(mockStandardModelServingTemplateK8sResources(), {
        namespace: 'opendatahub',
      }),
    );
    cy.interceptK8sList(
      ProjectModel,
      mockK8sResourceList([mockProjectK8sResource({ enableKServe: true })]),
    );
    cy.interceptK8sList(LLMInferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(InferenceServiceModel, mockK8sResourceList([]));
    cy.interceptK8sList(ServingRuntimeModel, mockK8sResourceList([]));
    cy.interceptK8s(
      'POST',
      {
        model: LLMInferenceServiceModel,
        ns: 'test-project',
      },
      {
        statusCode: 200,
        body: mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          description: 'Test LLM Inference Service Description',
        }),
      },
    ).as('createLLMInferenceService');
    cy.intercept('PUT', '**/llminferenceservices/test-llm-inference-service*', (req) => {
      req.reply({ statusCode: 200, body: req.body });
    }).as('updateLLMInferenceService');
    cy.interceptOdh('POST /maas/api/v1/maasmodel', {
      data: mockMaaSModelRef({
        name: 'test-maas-model-ref',
        namespace: 'test-project',
        modelRef: { name: 'test-llm-inference-service', kind: 'LLMInferenceService' },
        displayName: 'Test LLM Inference Service',
        description: 'Test LLM Inference Service Description',
      }),
    }).as('createMaaSModelRef');
    cy.interceptOdh(
      'DELETE /maas/api/v1/maasmodel/:namespace/:name',
      { path: { namespace: 'test-project', name: 'test-llm-inference-service' } },
      { data: { message: 'Deleted successfully' } },
    ).as('deleteMaaSModelRef');
    cy.interceptOdh(
      'PUT /maas/api/v1/maasmodel/:namespace/:name',
      { path: { namespace: '*', name: '*' } },
      {
        data: mockMaaSModelRef({
          name: 'test-maas-model-ref',
          namespace: 'test-project',
          modelRef: { name: 'test-llm-inference-service', kind: 'LLMInferenceService' },
        }),
      },
    ).as('updateMaaSModelRef');
  };

  const mockAvailabilityDeployment = (isMaaS = true) => {
    initMaaSDeploymentIntercepts();
    const deployment = mockLLMInferenceServiceK8sResource({
      isMaaS,
      replicas: 2,
      additionalAnnotations: { 'security.opendatahub.io/enable-auth': 'true' },
    });
    const list = { model: LLMInferenceServiceModel, ns: deployment.metadata.namespace };
    const resource = { ...list, name: deployment.metadata.name };
    cy.interceptK8sList(list, mockK8sResourceList([deployment]));
    cy.interceptK8s('GET', resource, deployment);
    return { deployment, list, resource };
  };

  const openAvailabilityEditor = () => {
    modelServingGlobal.visit('test-project');
    modelServingGlobal
      .getModelRow('Test LLM Inference Service')
      .findKebabAction('User access')
      .click();
  };

  const editAvailabilityModal = () => cy.findByTestId('edit-users-and-availability-modal');

  it('should show the audience editor and pending MaaS access in the table', () => {
    const { deployment } = mockAvailabilityDeployment();
    cy.intercept(
      'GET',
      {
        pathname:
          '/api/k8s/apis/maas.opendatahub.io/v1alpha1/namespaces/test-project/maasmodelrefs',
      },
      mockK8sResourceList([
        {
          apiVersion: 'maas.opendatahub.io/v1alpha1',
          kind: 'MaaSModelRef',
          metadata: { name: deployment.metadata.name, namespace: deployment.metadata.namespace },
          spec: { modelRef: { kind: deployment.kind, name: deployment.metadata.name } },
          status: { phase: 'Pending' },
        },
      ]),
    );
    modelServingGlobal.visit('test-project');
    cy.findByRole('columnheader', { name: /user access/i }).should('be.visible');
    cy.findByTestId('model-user-access').should('contain.text', 'Subscribed users (MaaS)');
    cy.findByTestId('maas-access-pending').click();
    cy.findByTestId('maas-access-pending-popover')
      .should('contain.text', 'MaaS Governance')
      .and('contain.text', 'HTTPRoute');
    cy.findByTestId('maas-access-pending-popover').findByRole('button', { name: /close/i }).click();
    cy.findByTestId('edit-model-user-access').click();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
  });

  it('should prefill and save only access settings when changing the audience', () => {
    const { deployment, list, resource } = mockAvailabilityDeployment();
    const saved = {
      ...deployment,
      metadata: { ...deployment.metadata, resourceVersion: '5188931' },
      spec: { ...deployment.spec, router: { ...deployment.spec.router, gateway: {} } },
    };
    cy.interceptK8s('PATCH', resource, saved).as('patchAccessSettings');

    openAvailabilityEditor();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).should('be.disabled');
    maasWizardField.findProjectMembersRadio().should('be.enabled');
    maasWizardField.findProjectMembersCard().click();
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    cy.wait('@deleteMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
    cy.wait('@patchAccessSettings').then(({ request }) => {
      expect(request.url).not.to.include('dryRun=All');
      expect(request.body).to.deep.include({ op: 'remove', path: '/spec/router/gateway/refs' });
      expect(JSON.stringify(request.body)).not.to.match(/replicas|template|baseRefs/);
    });
    cy.wait('@deleteMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
    editAvailabilityModal().should('not.exist');

    cy.interceptK8s('GET', resource, saved);
    cy.interceptK8sList(list, mockK8sResourceList([saved]));
    cy.wsK8s('MODIFIED', LLMInferenceServiceModel, saved);
    cy.findByTestId('model-user-access').should('contain.text', 'Project members');
    modelServingGlobal
      .getModelRow('Test LLM Inference Service')
      .findKebabAction('User access')
      .click();
    maasWizardField.findProjectMembersRadio().should('be.checked');
  });

  const tokenPermissions = [
    { verb: 'list', message: 'Token authentication settings are unavailable.' },
    { verb: 'update', message: 'You do not have permission to manage token authentication.' },
  ];
  tokenPermissions.forEach(({ verb, message }) => {
    it(`should save an audience change without editing tokens when Secrets ${verb} is denied`, () => {
      const { deployment, resource } = mockAvailabilityDeployment();
      cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
        const { resourceAttributes } = req.body.spec;
        req.reply(
          mockSelfSubjectAccessReview({
            ...resourceAttributes,
            allowed: !(
              resourceAttributes.resource === 'secrets' && resourceAttributes.verb === verb
            ),
          }),
        );
      });
      cy.interceptK8s('PATCH', resource, deployment).as('patchAccessSettings');

      openAvailabilityEditor();
      maasWizardField.findProjectMembersRadio().should('be.enabled');
      maasWizardField.findProjectMembersCard().click();
      editAvailabilityModal().findByTestId('token-authentication-checkbox').should('be.disabled');
      editAvailabilityModal().should('contain.text', message);
      editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

      cy.wait('@patchAccessSettings').then(({ request }) => {
        expect(request.body).to.deep.include({ op: 'remove', path: '/spec/router/gateway/refs' });
        expect(JSON.stringify(request.body)).not.to.include('enable-auth');
      });
      cy.wait('@patchAccessSettings').then(({ request }) => {
        expect(JSON.stringify(request.body)).not.to.include('enable-auth');
      });
      editAvailabilityModal().should('not.exist');
    });
  });

  it('should publish a project deployment from User access and create its MaaSModelRef', () => {
    const { deployment, resource } = mockAvailabilityDeployment(false);
    const { name, namespace } = deployment.metadata;
    cy.interceptK8s(
      'GET',
      {
        model: {
          apiGroup: 'maas.opendatahub.io',
          apiVersion: 'v1alpha1',
          kind: 'MaaSModelRef',
          plural: 'maasmodelrefs',
        },
        ns: namespace,
        name,
      },
      { statusCode: 404, body: mock404Error({}) },
    );
    cy.intercept(
      { method: 'PUT', pathname: `/maas/api/v1/maasmodel/${namespace}/${name}` },
      { statusCode: 404, body: { error: { code: '404', message: 'MaaSModelRef not found' } } },
    ).as('missingMaaSModelRefUpdate');
    cy.interceptK8s('PATCH', resource, deployment).as('patchAccessSettings');

    openAvailabilityEditor();
    maasWizardField.findProjectMembersRadio().should('be.checked');
    maasWizardField.findSubscribedUsersRadio().should('be.enabled');
    maasWizardField.findSubscribedUsersCard().click();
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    cy.wait('@missingMaaSModelRefUpdate').its('response.statusCode').should('eq', 404);
    cy.wait('@createMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
    cy.wait('@patchAccessSettings').then(({ request }) => {
      expect(request.body).to.deep.include({
        op: 'add',
        path: '/spec/router/gateway/refs',
        value: [{ name: 'maas-default-gateway', namespace: 'openshift-ingress' }],
      });
    });
    cy.wait('@createMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
    editAvailabilityModal().should('not.exist');
  });

  it('should distinguish an audience permission lookup failure from a denial after retry', () => {
    mockAvailabilityDeployment();
    let failModelRefReview = true;
    cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
      const { resourceAttributes } = req.body.spec;
      const isDeleteModelRef =
        resourceAttributes.resource === 'maasmodelrefs' && resourceAttributes.verb === 'delete';
      if (isDeleteModelRef && failModelRefReview) {
        req.reply({
          statusCode: 500,
          body: mock500Error({ message: 'Access review unavailable' }),
        });
        return;
      }
      req.reply(
        mockSelfSubjectAccessReview({
          ...resourceAttributes,
          allowed: !isDeleteModelRef,
        }),
      );
    });

    openAvailabilityEditor();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
    maasWizardField.findProjectMembersRadio().should('be.disabled');
    editAvailabilityModal().should(
      'contain.text',
      'Unable to check permissions to change user access.',
    );
    cy.then(() => {
      failModelRefReview = false;
    });
    editAvailabilityModal().findByRole('button', { name: 'Retry permission check' }).click();
    editAvailabilityModal().should(
      'contain.text',
      'You do not have permission to change who can access this model.',
    );
    editAvailabilityModal().findByRole('button', { name: 'Save' }).should('be.disabled');
  });

  it('should show a save error and let the user discard edits', () => {
    const { resource } = mockAvailabilityDeployment();
    cy.interceptK8s('PATCH', resource, {
      statusCode: 403,
      body: mock403Error({ message: 'Access settings cannot be updated' }),
    }).as('rejectAccessUpdate');

    openAvailabilityEditor();
    maasWizardField.findProjectMembersRadio().should('be.enabled');
    maasWizardField.findProjectMembersCard().click();
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();
    cy.wait('@rejectAccessUpdate').its('request.url').should('include', 'dryRun=All');
    editAvailabilityModal()
      .findByTestId('error-message-alert')
      .should('contain.text', 'Unable to save users and availability');
    maasWizardField.findProjectMembersRadio().should('be.checked');
    editAvailabilityModal().findByRole('button', { name: 'Cancel' }).click();
    editAvailabilityModal().should('not.exist');
    modelServingGlobal
      .getModelRow('Test LLM Inference Service')
      .findKebabAction('User access')
      .click();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
  });

  it('should create an LLMD deployment with MaaS enabled and create a MaaSModelRef', () => {
    initMaaSDeploymentIntercepts();

    // Navigate to wizard and set up basic deployment
    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    // Quick setup: Model source and deployment
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
    modelServingWizard.findExistingConnectionValue().should('have.value', 'test-s3-secret');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
    modelServingWizard.findNextButton().click();

    modelServingWizard.findModelDeploymentNameInput().type('test-llm-inference-service');
    modelServingWizard
      .findModelDeploymentDescriptionInput()
      .type('Test LLM Inference Service Description');
    modelServingWizardEdit.selectDeploymentMethodByKey('llm-inference-service-llmd');
    modelServingWizard.findNextButton().click();

    // Focus on MaaS feature testing
    // uncheck token auth to simplify test
    modelServingWizard.findTokenAuthenticationCheckbox().click();

    // Verify gateway select exists and that maas-default-gateway is hidden when MaaS is unchecked
    modelServingWizard.findGatewaySelect().should('exist');
    modelServingWizard.openGatewaySelect();
    cy.get(
      `[data-testid="${modelServingWizard.getGatewaySelectOptionTestId(
        'maas-default-gateway | openshift-ingress',
      )}"]`,
    ).should('not.exist');
    // Select a non-MaaS gateway
    modelServingWizard.findGatewaySelectOption('test-gateway | test-ns').click();
    modelServingWizard.findGatewaySelect().closeSelectMenu();

    // Project members is the default audience.
    maasWizardField.findProjectMembersRadio().should('exist').should('be.checked');

    // Select subscribed users — the gateway field becomes disabled and shows the MaaS gateway.
    maasWizardField.findSubscribedUsersCard().click();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');

    modelServingWizard.assertGatewaySelectDisabled();
    modelServingWizard
      .findGatewaySelect()
      .should('contain.text', 'maas-default-gateway | openshift-ingress');
    modelServingWizard.findGatewaySelectTooltip().should('exist');
    // Token authentication section is visible.
    modelServingWizard.findAuthenticationSection().should('exist');

    modelServingWizard.findNextButton().should('be.enabled').click();

    // Submit and verify MaaS-specific annotations and gateway refs
    modelServingWizard.findSubmitButton().click();

    cy.wait('@createMaaSModelRef').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=true');
      expect(interception.request.body.data.name).to.equal('test-llm-inference-service');
      expect(interception.request.body.data.namespace).to.equal('test-project');
    });

    cy.wait('@createLLMInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');

      expect(interception.request.body.spec.router.gateway.refs).to.deep.equal([
        {
          name: 'maas-default-gateway',
          namespace: 'openshift-ingress',
        },
      ]);

      expect(interception.request.body.metadata.annotations).to.not.have.property(
        'security.opendatahub.io/enable-auth',
      );
    });

    cy.wait('@createLLMInferenceService');
    cy.get('@createLLMInferenceService.all').should('have.length', 2);
    cy.wait('@createMaaSModelRef').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=true');
      expect(interception.request.body.data.name).to.equal('test-llm-inference-service');
      expect(interception.request.body.data.namespace).to.equal('test-project');
      expect(interception.request.body.data.displayName).to.equal('Test LLM Inference Service');
      expect(interception.request.body.data.description).to.equal(
        'Test LLM Inference Service Description',
      );
    });
    cy.get('@createMaaSModelRef.all').should('have.length', 2);
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          isMaaS: true,
        }),
      ]),
    );
    modelServingGlobal.findMaaSPublishedPostDeployAlert().should('be.visible');
    modelServingGlobal
      .findMaaSPublishedPostDeployAlert()
      .should('contain.text', 'Test LLM Inference Service');
  });
  it('should update the MaaSModelRef when editing an existing deployment', () => {
    initMaaSDeploymentIntercepts();

    const savedURIModel = mockLLMInferenceServiceK8sResource({
      isMaaS: true,
      replicas: 2,
    });
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([savedURIModel]),
    );
    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
    modelServingWizardEdit
      .findModelLocationSelectOption('Existing connection')
      .should('exist')
      .click();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findModelDeploymentNameInput().clear().type('test-llmd-model-2');
    modelServingWizardEdit.findModelDeploymentDescriptionInput().type('test-llmd-description-2');
    hardwareProfileSection.findSelect().should('exist');
    hardwareProfileSection.findSelect().should('contain.text', 'Small');
    hardwareProfileSection.selectProfile(
      'Large Profile Compatible CPU: Default = 4 Cores, Max = 8 Cores; Memory: Default = 8 GiB, Max = 16 GiB',
    );
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Subscribed users is selected (from the existing deployment), so the MaaS gateway is locked.
    maasWizardField.findSubscribedUsersRadio().should('exist').should('be.checked');
    modelServingWizardEdit.assertGatewaySelectDisabled();
    modelServingWizardEdit
      .findGatewaySelect()
      .should('contain.text', 'maas-default-gateway | openshift-ingress');

    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();
    cy.wait('@updateMaaSModelRef').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=true');
      expect(interception.request.url).to.include('/test-project/test-llm-inference-service');
      expect(interception.request.body.data.displayName).to.equal('test-llmd-model-2');
      expect(interception.request.body.data.description).to.equal('test-llmd-description-2');
    });
    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
    });

    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@updateLLMInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2);
    });
    cy.wait('@updateMaaSModelRef').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=true');
    });
    cy.get('@updateMaaSModelRef.all').then((interceptions) => {
      expect(interceptions).to.have.length(2);
    });
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          isMaaS: true,
        }),
      ]),
    );
    // if the deployment was already MaaS, we don't show the alert again
    modelServingGlobal.findMaaSPublishedPostDeployAlert().should('not.exist');
  });
  it('should delete the MaaSModelRef when the MaaS checkbox is unchecked', () => {
    initMaaSDeploymentIntercepts();
    // A MaaS deployment has no token authentication resources yet
    initMockModelAuthIntercepts({ modelName: 'test-llm-inference-service', getResponse: 404 });

    const savedURIModel = mockLLMInferenceServiceK8sResource({
      isMaaS: true,
      replicas: 2,
    });
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([savedURIModel]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
    modelServingWizardEdit
      .findModelLocationSelectOption('Existing connection')
      .should('exist')
      .click();
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'test-s3-secret');
    modelServingWizardEdit
      .findModelTypeSelect()
      .should('be.disabled')
      .should('have.text', ModelTypeLabel.GENERATIVE);
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    hardwareProfileSection.findSelect().should('exist');
    hardwareProfileSection.findSelect().should('contain.text', 'Small');
    hardwareProfileSection.selectProfile(
      'Large Profile Compatible CPU: Default = 4 Cores, Max = 8 Cores; Memory: Default = 8 GiB, Max = 16 GiB',
    );
    modelServingWizardEdit.findNextButton().should('be.enabled').click();

    // Subscribed users is selected, so the MaaS gateway is locked.
    maasWizardField.findSubscribedUsersRadio().should('exist').should('be.checked');
    modelServingWizardEdit.assertGatewaySelectDisabled();
    modelServingWizardEdit
      .findGatewaySelect()
      .should('contain.text', 'maas-default-gateway | openshift-ingress');

    // Select Project members — gateway becomes enabled and no longer shows the MaaS gateway.
    maasWizardField.findProjectMembersCard().click();
    maasWizardField.findProjectMembersRadio().should('be.checked');

    // Token authentication is no longer managed by MaaS, so it gets the field's default value
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('be.checked');
    modelServingWizardEdit.findAllSecretNameInputs().should('have.length', 1);
    modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'default-name');

    // Gateway should now be enabled; open it to verify maas-default-gateway is hidden
    modelServingWizardEdit.assertGatewaySelectEnabled();
    modelServingWizardEdit.openGatewaySelect();
    cy.get(
      `[data-testid="${modelServingWizardEdit.getGatewaySelectOptionTestId(
        'maas-default-gateway | openshift-ingress',
      )}"]`,
    ).should('not.exist');
    modelServingWizardEdit.findGatewaySelectOption('other-gateway | other-ns').should('exist');
    // Close dropdown without selecting — no gateway selected
    modelServingWizardEdit.findGatewaySelect().closeSelectMenu();

    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();
    cy.wait('@deleteMaaSModelRef').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=true');
      expect(interception.request.url).to.include('/test-project/test-llm-inference-service');
    });
    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.url).to.include('?dryRun=All');
      expect(interception.request.body.spec.router.gateway).to.deep.equal({});
    });

    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.url).not.to.include('?dryRun=All');
    });

    cy.get('@updateLLMInferenceService.all').then((interceptions) => {
      expect(interceptions).to.have.length(2);
    });
    cy.get('@deleteMaaSModelRef.all').should('have.length', 2);
    // The default token secret is created: a dry run and the real request
    cy.wait(['@createServiceAccountSecret', '@createServiceAccountSecret']).then(
      (interceptions) => {
        interceptions.forEach(({ request }) => {
          expect(request.body.metadata.name).to.equal('default-name-test-llm-inference-service-sa');
        });
      },
    );
    cy.interceptK8sList(
      LLMInferenceServiceModel,
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          isMaaS: false,
        }),
      ]),
    );
    // if the deployment has MaaS unchecked, we don't show the alert again
    modelServingGlobal.findMaaSPublishedPostDeployAlert().should('not.exist');
  });
  it('should turn MaaS off from a YAML edit of an existing MaaS deployment', () => {
    initMaaSDeploymentIntercepts();
    cy.interceptOdh(
      'GET /api/config',
      mockDashboardConfig({
        disableNIMModelServing: true,
        disableKServe: false,
        genAiStudio: true,
        modelAsService: true,
        disableLLMd: false,
        llmGatewayField: true,
        deploymentWizardYAMLViewer: true,
        bidirectionalYamlWizardGa: true,
      }),
    );
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      // The connection lets the form read the deployment instead of falling back to YAML
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({ isMaaS: true, secretName: 'test-s3-secret' }),
      ]),
    );

    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();

    // Remove the MaaS gateway in YAML
    modelServingWizardEdit.yaml.findYAMLViewerToggle('YAML').click();
    const editor = modelServingWizardEdit.yaml.findYAMLCodeEditor();
    editor.shouldContainTextInModel('maas-default-gateway');
    editor.getValue().then((current) => {
      const resource = YAML.load(current) as { spec: { router?: Record<string, unknown> } };
      const router = { ...resource.spec.router, gateway: {} };
      editor.setValue(YAML.dump({ ...resource, spec: { ...resource.spec, router } }));
    });
    editor.shouldContainTextInModel('gateway: {}');
    modelServingWizardEdit.yaml.findYAMLViewerToggle('Form').click();

    // The form follows the YAML instead of keeping MaaS on from when the edit was opened
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    maasWizardField.findProjectMembersRadio().should('be.checked');

    // Deploying doesn't add the MaaS gateway back
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();
    cy.wait('@updateLLMInferenceService').then((interception) => {
      expect(interception.request.body.spec.router.gateway).to.deep.equal({});
    });
  });
  it('should show an error if the MaaSModelRef dry run fails', () => {
    initMaaSDeploymentIntercepts();
    cy.intercept(
      { method: 'POST', url: '**/maas/api/v1/maasmodel*', query: { dryRun: 'true' } },
      {
        statusCode: 409,
        body: {
          error: {
            code: '409',
            message: "MaaSModelRef 'test-llm-inference-service' already exists",
          },
        },
      },
    ).as('createMaaSModelRefDryRun');

    // Navigate to wizard and set up basic deployment
    modelServingGlobal.visit('test-project');
    modelServingGlobal.findDeployModelButton().click();

    // Quick setup: Model source and deployment
    modelServingWizard.findModelLocationSelectOption(ModelLocationSelectOption.EXISTING).click();
    modelServingWizard.findExistingConnectionValue().should('have.value', 'test-s3-secret');
    modelServingWizard.findModelTypeSelectOption(ModelTypeLabel.GENERATIVE).click();
    modelServingWizard.findNextButton().click();

    modelServingWizard.findModelDeploymentNameInput().type('test-llm-inference-service');
    modelServingWizard
      .findModelDeploymentDescriptionInput()
      .type('Test LLM Inference Service Description');
    modelServingWizardEdit.selectDeploymentMethodByKey('llm-inference-service-llmd');
    modelServingWizard.findNextButton().click();

    // Focus on MaaS feature testing
    // uncheck token auth to simplify test
    modelServingWizard.findTokenAuthenticationCheckbox().click();

    // Project members is the default audience.
    maasWizardField.findProjectMembersRadio().should('exist').should('be.checked');

    // Select subscribed users.
    maasWizardField.findSubscribedUsersCard().click();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');

    modelServingWizard.findNextButton().should('be.enabled').click();

    // Submit and verify MaaS-specific annotations and gateway refs
    modelServingWizard.findSubmitButton().click();
    cy.wait('@createMaaSModelRefDryRun');
    // Wizard stayed open and shows the error
    modelServingWizard.findErrorMessageAlert().should('be.visible').contains('Error');
    // no LLMInferenceService should be created but the LLMInferenceService dry run should have been called
    cy.get('@createLLMInferenceService.all').should('have.length', 1);
  });
});
