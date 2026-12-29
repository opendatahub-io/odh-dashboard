import YAML from 'js-yaml';
import type { Patch } from '@openshift/dynamic-plugin-sdk-utils';
import type { LLMInferenceServiceKind } from '@odh-dashboard/llmd-serving/types';
import { mockLLMInferenceServiceK8sResource } from '@odh-dashboard/llmd-serving/__mocks__/mockLLMInferenceServiceK8sResource';
import { mockMaaSModelRef } from '@odh-dashboard/internal/__mocks__/mockMaaSModelRefResource';
import { mockDashboardConfig } from '@odh-dashboard/k8s-core/__mocks__/mockDashboardConfig';
import { mockK8sResourceList } from '@odh-dashboard/k8s-core/__mocks__/mockK8sResourceList';
import {
  mock403Error,
  mock404Error,
  mock500Error,
} from '@odh-dashboard/k8s-core/__mocks__/mockK8sStatus';
import {
  mockCustomSecretK8sResource,
  mockSecretK8sResource,
} from '@odh-dashboard/k8s-core/__mocks__/mockSecretK8sResource';
import { mockDscStatus } from '@odh-dashboard/plugin-core/__mocks__/mockDscStatus';
import { mockProjectK8sResource } from '@odh-dashboard/k8s-core/__mocks__/mockProjectK8sResource';
import { mockGlobalScopedHardwareProfiles } from '@odh-dashboard/hardware-profiles/__mocks__/mockHardwareProfile';
import { mockStandardModelServingTemplateK8sResources } from '@odh-dashboard/model-serving/__mocks__/mockServingRuntimeTemplateK8sResource';
import { mockConnectionTypeConfigMap } from '@odh-dashboard/k8s-core/__mocks__/mockConnectionType';
import { MODELS_AS_A_SERVICE_READY } from '@odh-dashboard/k8s-core';
import { DataScienceStackComponent } from '@odh-dashboard/plugin-core/areas';
import {
  RoleBindingModel,
  RoleModel,
  SecretModel,
  SelfSubjectAccessReviewModel,
  ServiceAccountModel,
} from '@odh-dashboard/k8s-core/api/models';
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
  const authAnnotation = 'security.opendatahub.io/enable-auth';
  const genAiLabel = 'opendatahub.io/genai-asset';
  const useCaseAnnotation = 'opendatahub.io/genai-use-case';
  const projectGateway = { name: 'test-gateway', namespace: 'test-ns' };
  const maasGateway = { name: 'maas-default-gateway', namespace: 'openshift-ingress' };
  const maasModelRef = {
    apiGroup: 'maas.opendatahub.io',
    apiVersion: 'v1alpha1',
    kind: 'MaaSModelRef',
    plural: 'maasmodelrefs',
  };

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

  const mockAvailabilityDeployment = (isMaaS = true, enableAuth = isMaaS ? undefined : 'true') => {
    initMaaSDeploymentIntercepts();
    const deployment = mockLLMInferenceServiceK8sResource({
      isMaaS,
      replicas: 2,
      gatewayRefs: [isMaaS ? maasGateway : projectGateway],
      additionalAnnotations: {
        ...(enableAuth !== undefined && { [authAnnotation]: enableAuth }),
        ...(!isMaaS && { [useCaseAnnotation]: 'Test project use case' }),
      },
    });
    if (!isMaaS) {
      deployment.metadata.labels = { ...deployment.metadata.labels, [genAiLabel]: 'true' };
    }
    const list = { model: LLMInferenceServiceModel, ns: deployment.metadata.namespace };
    const resource = { ...list, name: deployment.metadata.name };
    const { name, namespace } = deployment.metadata;
    const ref = {
      apiVersion: 'maas.opendatahub.io/v1alpha1',
      kind: maasModelRef.kind,
      metadata: { namespace, name },
      spec: { modelRef: { kind: deployment.kind, name } },
    };
    cy.interceptK8sList(list, mockK8sResourceList([deployment]));
    cy.interceptK8s('GET', resource, deployment);
    cy.interceptK8sList(
      { model: maasModelRef, ns: namespace },
      mockK8sResourceList(isMaaS ? [ref] : []),
    );
    cy.interceptK8s(
      'GET',
      { model: maasModelRef, ns: namespace, name },
      isMaaS ? ref : { statusCode: 404, body: mock404Error({}) },
    );
    if (!isMaaS) {
      cy.intercept(
        { method: 'PUT', pathname: `/maas/api/v1/maasmodel/${namespace}/${name}` },
        { statusCode: 404, body: { error: { code: '404', message: 'MaaSModelRef not found' } } },
      ).as('missingMaaSModelRefUpdate');
    }
    cy.intercept({
      method: '+(POST|PUT|PATCH|DELETE)',
      pathname: /\/namespaces\/test-project\/secrets(?:\/[^/]+)?$/,
    }).as('writeTokenSecret');
    return { deployment, resource };
  };

  const applyAccessPatch = (
    deployment: LLMInferenceServiceKind,
    patches: Patch[],
  ): LLMInferenceServiceKind => {
    const updated = structuredClone(deployment);
    patches.forEach(({ op, path, value }) => {
      const keys = path
        .slice(1)
        .split('/')
        .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
      if (op === 'test') {
        expect(Cypress._.get(updated, keys) ?? null, path).to.deep.equal(value);
      } else if (op === 'remove') {
        Cypress._.unset(updated, keys);
      } else {
        expect(op).to.be.oneOf(['add', 'replace']);
        Cypress._.set(updated, keys, value);
      }
    });
    return updated;
  };

  const expectUnpublishedAccess = (saved: LLMInferenceServiceKind) => {
    expect(saved.spec.router?.gateway?.refs ?? []).to.deep.equal([]);
    expect(saved.metadata.annotations?.[authAnnotation]).to.equal('false');
    cy.findByTestId('model-user-access').should('contain.text', 'Subscribed users (MaaS)');
    cy.wsK8s('MODIFIED', LLMInferenceServiceModel, saved);
    cy.findByTestId('model-user-access').should('contain.text', 'Project members');
    modelServingGlobal.getDeploymentRow('Test LLM Inference Service').findExpandButton().click();
    cy.findByText('Tokens disabled').should('be.visible');
  };

  const expectPublishedAccess = (saved: LLMInferenceServiceKind) => {
    expect(saved.spec.router?.gateway?.refs).to.deep.include(maasGateway);
    expect(saved.metadata.annotations).not.to.have.property(authAnnotation);
    expect(saved.metadata.annotations).not.to.have.property(useCaseAnnotation);
    expect(saved.metadata.labels ?? {}).not.to.have.property(genAiLabel);
  };

  const expectModelRefCreated = (model: LLMInferenceServiceKind) => {
    cy.wait('@createMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@createMaaSModelRef').then(({ request }) => {
      expect(request.url).not.to.include('dryRun=true');
      expect(request.body.data).to.deep.include({
        modelRef: { kind: model.kind, name: model.metadata.name },
        namespace: model.metadata.namespace,
      });
    });
  };

  const openDeploymentStepInWizard = () => {
    modelServingGlobal.visit('test-project');
    modelServingGlobal.getModelRow('Test LLM Inference Service').findKebabAction('Edit').click();
    modelServingWizardEdit
      .findModelLocationSelectOption('Existing connection')
      .should('exist')
      .click();
    modelServingWizardEdit.findExistingConnectionValue().should('have.value', 'test-s3-secret');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
  };

  const openAvailabilityInWizard = () => {
    openDeploymentStepInWizard();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
  };

  const denyRoleBindingCreation = () => {
    cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
      const { resourceAttributes } = req.body.spec;
      req.reply(
        mockSelfSubjectAccessReview({
          ...resourceAttributes,
          allowed: !(
            resourceAttributes.resource === 'rolebindings' && resourceAttributes.verb === 'create'
          ),
        }),
      );
    });
  };

  const openAvailabilityEditor = () => {
    modelServingGlobal.visit('test-project');
    modelServingGlobal
      .getModelRow('Test LLM Inference Service')
      .findKebabAction('User access')
      .click();
  };

  const editAvailabilityModal = () => cy.findByTestId('edit-users-and-availability-modal');

  const mockExistingTokenSecret = (deploymentName: string, namespace: string) =>
    mockCustomSecretK8sResource({
      name: `existing-token-${deploymentName}-sa`,
      namespace,
      annotations: {
        'kubernetes.io/service-account.name': `${deploymentName}-sa`,
        'openshift.io/display-name': 'existing-token',
      },
      data: { token: 'test-token' },
      type: 'kubernetes.io/service-account-token',
    });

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

  it('should create a default token when the user enables token authentication in the availability editor', () => {
    const { deployment, resource } = mockAvailabilityDeployment();
    initMockModelAuthIntercepts({ modelName: deployment.metadata.name, getResponse: 404 });
    cy.interceptK8s('PATCH', resource, (req) => {
      req.reply(applyAccessPatch(deployment, req.body));
    }).as('patchAccessSettings');

    openAvailabilityEditor();
    maasWizardField.findSubscribedUsersRadio().should('be.checked');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).should('be.disabled');
    maasWizardField.findProjectMembersRadio().should('be.enabled');
    maasWizardField.findProjectMembersCard().click();
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked').check();
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.exist');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    cy.wait('@deleteMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
    editAvailabilityModal().should('not.exist');
    cy.wait<Patch[], LLMInferenceServiceKind>('@patchAccessSettings').then(
      ({ request, response }) => {
        expect(request.url).not.to.include('dryRun=All');
        expect(JSON.stringify(request.body)).not.to.match(/replicas|template|baseRefs/);
        if (!response) {
          throw new Error('The access settings PATCH returned no response.');
        }
        expect(response.statusCode).to.equal(200);
        expect(response.body.spec.router?.gateway?.refs ?? []).to.deep.equal([]);
        expect(response.body.metadata.annotations ?? {}).not.to.have.property(authAnnotation);
      },
    );
    cy.wait('@deleteMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
    cy.wait(['@createServiceAccountSecret', '@createServiceAccountSecret']).then(
      (interceptions) => {
        interceptions.forEach(({ request }) => {
          expect(request.body.metadata.name).to.equal(
            `default-name-${deployment.metadata.name}-sa`,
          );
        });
      },
    );
  });

  it('should honor an explicit token auth opt-out in the availability editor', () => {
    const { deployment, resource } = mockAvailabilityDeployment();
    cy.interceptK8s('PATCH', resource, (req) => {
      req.reply(applyAccessPatch(deployment, req.body));
    }).as('patchAccessSettings');

    openAvailabilityEditor();
    maasWizardField.findProjectMembersRadio().should('be.enabled');
    maasWizardField.findProjectMembersCard().click();
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked');
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.be.checked');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).should('be.disabled');
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().check();
    maasWizardField.findSubscribedUsersCard().click();
    maasWizardField.findProjectMembersCard().click();
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.be.checked');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).should('be.disabled');
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().check();
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
    cy.wait<Patch[], LLMInferenceServiceKind>('@patchAccessSettings').then(({ response }) => {
      expect(response?.body.metadata.annotations?.[authAnnotation]).to.equal('false');
    });
    cy.wait('@deleteMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@deleteMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
    cy.get('@writeTokenSecret.all').should('have.length', 0);
  });

  const deniedTokenPermissions = [
    {
      resource: 'secrets',
      verb: 'list',
      message: 'Token authentication settings are unavailable.',
    },
    {
      resource: 'secrets',
      verb: 'create',
      message: 'You do not have permission to manage token authentication.',
    },
    {
      resource: 'secrets',
      verb: 'update',
      message: 'You do not have permission to manage token authentication.',
    },
    {
      resource: 'rolebindings',
      verb: 'create',
      message:
        'Creating a serving token requires permission to create role bindings in this project.',
    },
  ];
  deniedTokenPermissions.forEach(({ resource: deniedResource, verb, message }) => {
    it(`should keep auth enabled in the availability editor when ${deniedResource}/${verb} is denied`, () => {
      const { deployment, resource } = mockAvailabilityDeployment(
        true,
        deniedResource === 'rolebindings' ? undefined : 'true',
      );
      if (verb === 'update') {
        const { name, namespace } = deployment.metadata;
        cy.interceptK8sList(
          { model: SecretModel, ns: namespace },
          mockK8sResourceList([mockExistingTokenSecret(name, namespace)]),
        );
      }
      cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
        const { resourceAttributes } = req.body.spec;
        req.reply(
          mockSelfSubjectAccessReview({
            ...resourceAttributes,
            allowed: !(
              resourceAttributes.resource === deniedResource &&
              (verb === 'update'
                ? ['create', 'update', 'delete'].includes(resourceAttributes.verb)
                : resourceAttributes.verb === verb)
            ),
          }),
        );
      });
      cy.interceptK8s('PATCH', resource, (req) => {
        req.reply(applyAccessPatch(deployment, req.body));
      }).as('patchAccessSettings');

      openAvailabilityEditor();
      maasWizardField.findProjectMembersRadio().should('be.enabled');
      maasWizardField.findProjectMembersCard().click();
      editAvailabilityModal()
        .findByTestId('token-authentication-checkbox')
        .should('be.disabled')
        .and('be.checked');
      modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.exist');
      editAvailabilityModal().should('contain.text', message);
      editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

      cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
      cy.wait<Patch[], LLMInferenceServiceKind>('@patchAccessSettings').then(
        ({ request, response }) => {
          expect(request.url).not.to.include('dryRun=All');
          expect(response?.body.spec.router?.gateway?.refs ?? []).to.deep.equal([]);
          expect(response?.body.metadata.annotations?.[authAnnotation]).to.equal('true');
        },
      );
      editAvailabilityModal().should('not.exist');
      cy.get('@writeTokenSecret.all').should('have.length', 0);
    });
  });

  it('should rename an existing token with only update access to its Secret', () => {
    const { deployment, resource } = mockAvailabilityDeployment(false);
    const { name, namespace } = deployment.metadata;
    const token = mockExistingTokenSecret(name, namespace);
    const secret = { model: SecretModel, ns: namespace, name: token.metadata.name };
    cy.interceptK8sList({ model: SecretModel, ns: namespace }, mockK8sResourceList([token]));
    cy.interceptK8s('POST', SelfSubjectAccessReviewModel, (req) => {
      const attributes = req.body.spec.resourceAttributes;
      req.reply(
        mockSelfSubjectAccessReview({
          ...attributes,
          allowed: !(
            attributes.verb === 'create' ||
            (attributes.resource === 'secrets' &&
              (attributes.verb === 'delete' ||
                (attributes.verb === 'update' && attributes.name !== token.metadata.name)))
          ),
        }),
      );
    });
    [
      { model: ServiceAccountModel, name: `${name}-sa` },
      { model: RoleModel, name: `${name}-view-role` },
      { model: RoleBindingModel, name: `${name}-view` },
    ].forEach(({ model, name: resourceName }) =>
      cy.interceptK8s(
        'GET',
        { model, ns: namespace, name: resourceName },
        {
          apiVersion: model.apiGroup ? `${model.apiGroup}/${model.apiVersion}` : model.apiVersion,
          kind: model.kind,
          metadata: { namespace, name: resourceName },
        },
      ),
    );
    cy.interceptK8s('PATCH', resource, (req) => {
      req.reply(applyAccessPatch(deployment, req.body));
    });
    cy.interceptK8s('PUT', secret, (req) => req.reply(req.body)).as('renameTokenSecret');
    cy.intercept({
      method: 'POST',
      pathname: /\/(serviceaccounts|roles|rolebindings|secrets)$/,
    }).as('createTokenResource');
    cy.intercept({
      method: 'DELETE',
      pathname: '**/secrets/*',
    }).as('deleteTokenSecret');

    openAvailabilityEditor();
    editAvailabilityModal().findByTestId('token-authentication-checkbox').should('be.disabled');
    editAvailabilityModal().findByRole('button', { name: 'Add a secret' }).should('be.disabled');
    editAvailabilityModal().findByRole('button', { name: 'Remove secret' }).should('be.disabled');
    editAvailabilityModal()
      .findByRole('textbox', { name: 'Secret name' })
      .clear()
      .type('renamed-token');
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    cy.wait('@renameTokenSecret').its('request.url').should('include', 'dryRun=All');
    cy.wait('@renameTokenSecret').then(({ request }) => {
      expect(request.url).not.to.include('dryRun=All');
      expect(request.body.metadata.name).to.equal(token.metadata.name);
      expect(request.body.metadata.annotations['openshift.io/display-name']).to.equal(
        'renamed-token',
      );
    });
    editAvailabilityModal().should('not.exist');
    cy.get('@createTokenResource.all').should('have.length', 0);
    cy.get('@deleteTokenSecret.all').should('have.length', 0);
  });

  it('should publish a project deployment from User access and create its MaaSModelRef', () => {
    const { deployment, resource } = mockAvailabilityDeployment(false);
    cy.interceptK8s('PATCH', resource, (req) => {
      req.reply(applyAccessPatch(deployment, req.body));
    }).as('patchAccessSettings');

    openAvailabilityEditor();
    maasWizardField.findProjectMembersRadio().should('be.checked');
    maasWizardField.findSubscribedUsersRadio().should('be.enabled');
    maasWizardField.findSubscribedUsersCard().click();
    editAvailabilityModal().findByRole('button', { name: 'Save' }).click();

    expectModelRefCreated(deployment);
    cy.wait('@patchAccessSettings').its('request.url').should('include', 'dryRun=All');
    cy.wait<Patch[], LLMInferenceServiceKind>('@patchAccessSettings').then(
      ({ request, response }) => {
        expect(request.url).not.to.include('dryRun=All');
        if (!response) {
          throw new Error('The access settings PATCH returned no response.');
        }
        expect(response.statusCode).to.equal(200);
        expectPublishedAccess(response.body);
      },
    );
    editAvailabilityModal().should('not.exist');
    cy.get('@writeTokenSecret.all').should('have.length', 0);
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
    const { deployment, resource } = mockAvailabilityDeployment();
    initMockModelAuthIntercepts({ modelName: deployment.metadata.name, getResponse: 404 });
    cy.interceptK8s('PATCH', resource, {
      statusCode: 403,
      body: mock403Error({ message: 'Access settings cannot be updated' }),
    }).as('rejectAccessUpdate');

    openAvailabilityEditor();
    maasWizardField.findProjectMembersRadio().should('be.enabled');
    maasWizardField.findProjectMembersCard().click();
    modelServingWizardEdit.findTokenAuthenticationCheckbox().check();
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
    modelServingWizard.findTokenAuthenticationCheckbox().should('be.checked').uncheck();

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

    // The deployment list can load as soon as the wizard finishes saving.
    cy.interceptK8sList(
      { model: LLMInferenceServiceModel, ns: 'test-project' },
      mockK8sResourceList([
        mockLLMInferenceServiceK8sResource({
          name: 'test-llm-inference-service',
          displayName: 'Test LLM Inference Service',
          isMaaS: true,
        }),
      ]),
    );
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
  const unpublishCases = [
    { keepDefaultToken: true, description: 'and create the default token' },
    { keepDefaultToken: false, description: 'after confirming the token auth opt-out' },
  ];
  unpublishCases.forEach(({ keepDefaultToken, description }) => {
    it(`should delete the MaaSModelRef ${description}`, () => {
      const { deployment } = mockAvailabilityDeployment();
      if (keepDefaultToken) {
        initMockModelAuthIntercepts({ modelName: deployment.metadata.name, getResponse: 404 });
      }

      openAvailabilityInWizard();
      maasWizardField.findSubscribedUsersRadio().should('be.checked');
      modelServingWizardEdit.assertGatewaySelectDisabled();
      modelServingWizardEdit
        .findGatewaySelect()
        .should('contain.text', 'maas-default-gateway | openshift-ingress');

      maasWizardField.findProjectMembersCard().click();
      maasWizardField.findProjectMembersRadio().should('be.checked');
      modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked');
      modelServingWizardEdit.findNextButton().should('be.disabled');
      if (keepDefaultToken) {
        modelServingWizardEdit.findTokenAuthenticationCheckbox().check();
        modelServingWizardEdit.findSecretNameByIndex(0).should('have.value', 'default-name');
        modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.exist');
      } else {
        modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.be.checked').check();
      }
      modelServingWizardEdit.assertGatewaySelectEnabled();
      modelServingWizardEdit.openGatewaySelect();
      cy.get(
        `[data-testid="${modelServingWizardEdit.getGatewaySelectOptionTestId(
          'maas-default-gateway | openshift-ingress',
        )}"]`,
      ).should('not.exist');
      modelServingWizardEdit.findGatewaySelectOption('other-gateway | other-ns').should('exist');
      modelServingWizardEdit.findGatewaySelect().closeSelectMenu();
      modelServingWizardEdit.findNextButton().should('be.enabled').click();
      modelServingWizardEdit.findSubmitButton().click();

      cy.wait('@deleteMaaSModelRef').its('request.url').should('include', 'dryRun=true');
      cy.wait('@updateLLMInferenceService').its('request.url').should('include', 'dryRun=All');
      cy.wait<LLMInferenceServiceKind, LLMInferenceServiceKind>('@updateLLMInferenceService').then(
        ({ request }) => {
          expect(request.url).not.to.include('dryRun=All');
          if (keepDefaultToken) {
            expect(request.body.spec.router?.gateway?.refs ?? []).to.deep.equal([]);
            expect(request.body.metadata.annotations ?? {}).not.to.have.property(authAnnotation);
          } else {
            expectUnpublishedAccess({
              ...request.body,
              status: deployment.status,
              metadata: { ...request.body.metadata, resourceVersion: '5188931' },
            });
          }
        },
      );
      cy.wait('@deleteMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
      if (keepDefaultToken) {
        cy.wait(['@createServiceAccountSecret', '@createServiceAccountSecret']).then(
          (interceptions) => {
            interceptions.forEach(({ request }) => {
              expect(request.body.metadata.name).to.equal(
                `default-name-${deployment.metadata.name}-sa`,
              );
            });
          },
        );
      } else {
        cy.get('@writeTokenSecret.all').should('have.length', 0);
      }
      modelServingGlobal.findMaaSPublishedPostDeployAlert().should('not.exist');
    });
  });

  it('should keep token auth enabled in the wizard when the deployer cannot provision a token', () => {
    mockAvailabilityDeployment();
    denyRoleBindingCreation();

    openAvailabilityInWizard();
    maasWizardField.findProjectMembersCard().click();
    modelServingWizardEdit
      .findTokenAuthenticationCheckbox()
      .should('be.checked')
      .and('be.disabled');
    modelServingWizardEdit.findAllSecretNameInputs().should('not.exist');
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.exist');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();

    cy.wait('@deleteMaaSModelRef').its('request.url').should('include', 'dryRun=true');
    cy.wait('@updateLLMInferenceService').its('request.url').should('include', 'dryRun=All');
    cy.wait<LLMInferenceServiceKind, LLMInferenceServiceKind>('@updateLLMInferenceService').then(
      ({ request }) => {
        expect(request.url).not.to.include('dryRun=All');
        expect(request.body.metadata.annotations?.[authAnnotation]).to.equal('true');
      },
    );
    cy.wait('@deleteMaaSModelRef').its('request.url').should('not.include', 'dryRun=true');
    cy.get('@writeTokenSecret.all').should('have.length', 0);
  });

  it('should preserve saved token auth when only replicas change and rolebindings/create is denied', () => {
    mockAvailabilityDeployment(false, 'true');
    denyRoleBindingCreation();

    openDeploymentStepInWizard();
    modelServingWizardEdit.findNumReplicasInputField().should('have.value', '2');
    modelServingWizardEdit.findNumReplicasPlusButton().click();
    modelServingWizardEdit.findNumReplicasInputField().should('have.value', '3');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    maasWizardField.findProjectMembersRadio().should('be.checked');
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('be.disabled');
    modelServingWizardEdit.findConfirmTokenAuthOffCheckbox().should('not.exist');
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();

    cy.wait('@updateLLMInferenceService').its('request.url').should('include', 'dryRun=All');
    cy.wait<LLMInferenceServiceKind, LLMInferenceServiceKind>('@updateLLMInferenceService').then(
      ({ request }) => {
        expect(request.url).not.to.include('dryRun=All');
        expect(request.body.spec.replicas).to.equal(3);
        expect(request.body.metadata.annotations?.[authAnnotation]).to.equal('true');
      },
    );
    cy.get('@writeTokenSecret.all').should('have.length', 0);
  });

  it('should publish an existing project deployment from the wizard', () => {
    const { deployment } = mockAvailabilityDeployment(false);

    openAvailabilityInWizard();
    maasWizardField.findProjectMembersRadio().should('be.checked');
    modelServingWizardEdit.findGatewaySelect().should('contain.text', 'test-gateway | test-ns');
    maasWizardField.findSubscribedUsersRadio().should('be.enabled');
    maasWizardField.findSubscribedUsersCard().click();
    modelServingWizardEdit.findNextButton().should('be.enabled').click();
    modelServingWizardEdit.findSubmitButton().click();

    expectModelRefCreated(deployment);
    cy.wait('@updateLLMInferenceService').its('request.url').should('include', 'dryRun=All');
    cy.wait<LLMInferenceServiceKind, LLMInferenceServiceKind>('@updateLLMInferenceService').then(
      ({ request }) => {
        expect(request.url).not.to.include('dryRun=All');
        expectPublishedAccess(request.body);
      },
    );
    cy.get('@writeTokenSecret.all').should('have.length', 0);
  });

  it('should turn MaaS off from a YAML edit of an existing MaaS deployment', () => {
    initMaaSDeploymentIntercepts();
    initMockModelAuthIntercepts({ modelName: 'test-llm-inference-service', getResponse: 404 });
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
    modelServingWizardEdit.findTokenAuthenticationCheckbox().should('not.be.checked');
    modelServingWizardEdit.findNextButton().should('be.disabled');
    modelServingWizardEdit.findTokenAuthenticationCheckbox().check();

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
