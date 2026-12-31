import type { LLMdDeployment } from '@odh-dashboard/llmd-serving/types';
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import {
  WizardFieldApplyExtension,
  WizardFieldDeploymentFunctionsExtension,
  WizardFieldExtension,
  WizardFieldExtractorExtension,
} from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import type {
  ModelServingDeploymentsBannerExtension,
  ModelServingDeploymentUserAccess,
} from '@odh-dashboard/model-serving/extension-points';
import { MAAS_MULTI_TENANCY, MODEL_AS_SERVICE_ID } from '~/odh/odhExtensions/odhExtensions';
import type { MaaSFieldType, MaaSFieldValue } from './modelDeploymentWizard/MaaSEndpointCheckbox';
import {
  MaaSGatewayFieldWizardField,
  type MaaSGatewayFieldType,
} from './modelDeploymentWizard/MaaSGatewayField';

const MAAS_ENDPOINT_FIELD_ID = 'maas/save-as-maas-checkbox';

const MAAS_GATEWAY_FIELD_EXTENSION: WizardFieldExtension<MaaSGatewayFieldType, LLMdDeployment> = {
  type: 'model-serving.deployment/wizard-field',
  flags: { required: [MODEL_AS_SERVICE_ID, MAAS_MULTI_TENANCY] },
  properties: {
    platform: MODEL_AS_SERVICE_ID,
    field: () => Promise.resolve(MaaSGatewayFieldWizardField),
  },
};

const MAAS_CHECKBOX_FIELD_EXTENSION: WizardFieldExtension<MaaSFieldType, LLMdDeployment> = {
  type: 'model-serving.deployment/wizard-field',
  flags: {
    required: [MODEL_AS_SERVICE_ID],
  },
  properties: {
    platform: MODEL_AS_SERVICE_ID,
    field: () =>
      import('./modelDeploymentWizard/MaaSEndpointCheckbox').then(
        (m) => m.MaaSEndpointFieldWizardField,
      ),
  },
};

export type ModelServingExtensions =
  | WizardFieldExtension<MaaSFieldType, LLMdDeployment>
  | WizardFieldApplyExtension<MaaSFieldValue, LLMdDeployment>
  | WizardFieldExtractorExtension<MaaSFieldValue, LLMdDeployment>
  | WizardFieldDeploymentFunctionsExtension<MaaSFieldValue, LLMdDeployment>
  | WizardFieldExtension<MaaSGatewayFieldType, LLMdDeployment>
  | ModelServingDeploymentsBannerExtension
  | ModelServingDeploymentUserAccess<LLMdDeployment>;

const MODEL_SERVING_EXTENSIONS: ModelServingExtensions[] = [
  MAAS_GATEWAY_FIELD_EXTENSION,
  {
    type: 'model-serving.deployments-table/user-access',
    flags: { required: [MODEL_AS_SERVICE_ID, SupportedArea.LLMD_SERVING] },
    properties: {
      platform: SupportedArea.LLMD_SERVING,
      isSubscribed: () =>
        import('./modelDeploymentWizard/maasDeploymentTransformer').then((m) => m.isMaaSDeployment),
      PendingIndicator: () => import('./MaaSDeploymentAccessPending').then((m) => m.default),
    },
  },
  MAAS_CHECKBOX_FIELD_EXTENSION,
  {
    type: 'model-serving.deployment/wizard-field-apply',
    flags: {
      required: [MODEL_AS_SERVICE_ID, SupportedArea.LLMD_SERVING],
    },
    properties: {
      fieldId: MAAS_ENDPOINT_FIELD_ID,
      platform: SupportedArea.LLMD_SERVING,
      apply: () =>
        import('./modelDeploymentWizard/maasDeploymentTransformer').then(
          (m) => m.applyMaaSEndpointData,
        ),
    },
  },
  {
    type: 'model-serving.deployment/wizard-field-extractor',
    flags: {
      required: [MODEL_AS_SERVICE_ID, SupportedArea.LLMD_SERVING],
    },
    properties: {
      fieldId: MAAS_ENDPOINT_FIELD_ID,
      platform: SupportedArea.LLMD_SERVING,
      extract: () =>
        import('./modelDeploymentWizard/maasDeploymentTransformer').then(
          (m) => m.extractMaaSEndpointData,
        ),
    },
  },
  {
    type: 'model-serving.deployment/wizard-field-deployment-functions',
    flags: {
      required: [MODEL_AS_SERVICE_ID, SupportedArea.LLMD_SERVING],
    },
    properties: {
      fieldId: MAAS_ENDPOINT_FIELD_ID,
      platform: SupportedArea.LLMD_SERVING,
      preDeploy: () =>
        import('./modelDeploymentWizard/maas-model-ref').then((m) => m.preDeployMaaSModelRef),
      postDeploy: () =>
        import('./modelDeploymentWizard/maas-model-ref').then((m) => m.postDeployMaaSModelRef),
    },
  },
  {
    type: 'model-serving.deployments/banner',
    flags: {
      required: [MODEL_AS_SERVICE_ID],
    },
    properties: {
      id: 'maas-published-post-deploy-alert',
      component: () =>
        import('./MaaSPublishedPostDeployAlert').then(
          (m) => m.MaaSPublishedInternalPostDeployAlert,
        ),
    },
  },
];

export default MODEL_SERVING_EXTENSIONS;
