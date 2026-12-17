import type { K8sResourceListResult, K8sStatus } from '@openshift/dynamic-plugin-sdk-utils';
import type { GenericStaticResponse, RouteHandlerController } from 'cypress/types/net-stubbing';
import type {
  FeatureService,
  FeatureServicesList,
} from '@odh-dashboard/feature-store/types/featureServices';
import type {
  MetricsCountResponse,
  PopularTagsResponse,
  RecentlyVisitedResponse,
} from '@odh-dashboard/feature-store/types/metrics';
import type { DataSetList, DataSet } from '@odh-dashboard/feature-store/types/dataSets';
import type { GlobalSearchResponse } from '@odh-dashboard/feature-store/types/search';
import type { FeatureView, FeatureViewsList } from '@odh-dashboard/feature-store/types/featureView';
import type { Entity, EntityList } from '@odh-dashboard/feature-store/types/entities';
import type { Features, FeaturesList } from '@odh-dashboard/feature-store/types/features';
import type { ProjectList } from '@odh-dashboard/feature-store/types/featureStoreProjects';
import type { DataSource, DataSourceList } from '@odh-dashboard/feature-store/types/dataSources';
import type {
  FeatureStoreLineage,
  FeatureViewLineage,
} from '@odh-dashboard/feature-store/types/lineage';
import type {
  CatalogSourceList,
  CatalogArtifactList,
  CatalogFilterOptionsList,
  CatalogModel,
  CatalogModelList,
} from '@odh-dashboard/model-registry/types/modelCatalogTypes';
import type {
  BaseMetricCreationResponse,
  BaseMetricListResponse,
} from '@odh-dashboard/trustyai/types';
import type {
  ModelArtifact,
  ModelArtifactList,
  ModelVersion,
  ModelVersionList,
  RegisteredModel,
  RegisteredModelList,
} from '@odh-dashboard/internal/concepts/modelRegistry/types';
import type {
  AIHubNamespaceResponse,
  ConfigMapKind,
  ConnectionTypeConfigMap,
  DashboardConfigKind,
  DataScienceClusterInitializationKindStatus,
  DataScienceClusterKindStatus,
  NotebookKind,
  OdhApplication,
  OperatorSubscriptionStatus,
  RoleBindingKind,
  SecretKind,
  TemplateKind,
} from '@odh-dashboard/k8s-core';
import type { FeatureStoreKind } from '@odh-dashboard/feature-store/k8sTypes';
import type {
  ConsoleLinkKind,
  ListConfigSecretsResponse,
  ModelRegistry,
  ModelRegistryKind,
  OdhQuickStart,
} from '@odh-dashboard/internal/k8sTypes';
import type { NimServingResponse, ServingRuntimeKind } from '@odh-dashboard/model-serving/shared';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import type { StartNotebookData } from '@odh-dashboard/internal/pages/projects/types';
// eslint-disable-next-line @odh-dashboard/no-restricted-imports
import type { AllowedUser } from '@odh-dashboard/internal/pages/notebookController/screens/admin/types';
import type { StatusResponse } from '@odh-dashboard/internal/redux/types';
import type {
  BYONImage,
  DetectedAccelerators,
  ImageInfo,
  OdhDocument,
  PrometheusQueryResponse,
  ResponseStatus,
} from '@odh-dashboard/internal/types';
import type { ClusterSettingsType } from '@odh-dashboard/plugin-core/host-api';
import type { PrometheusQueryRangeResponse } from '@odh-dashboard/ui-core/types/metrics';
import type { IntegrationAppStatus } from '@odh-dashboard/plugin-core/integrations';
import type {
  ArgoWorkflowPipelineVersion,
  ExperimentKF,
  GoogleRpcStatusKF,
  ListExperimentsResponseKF,
  ListPipelineRecurringRunsResourceKF,
  ListPipelineRunsResourceKF,
  ListPipelinesResponseKF,
  PipelineKF,
  PipelineRecurringRunKF,
  PipelineRunKF,
  PipelineVersionKF,
} from '@odh-dashboard/internal/concepts/pipelines/kfTypes';
import type { GrpcResponse } from '@odh-dashboard/internal/__mocks__/mlmd/utils';
import type { BuildMockPipelinveVersionsType } from '@odh-dashboard/internal/__mocks__';
import type { ArtifactStorage } from '@odh-dashboard/internal/concepts/pipelines/types';
import type {
  APIKey,
  APIKeyConfig,
  APIKeyListResponse,
  BulkRevokeResponse,
  CreateAPIKeyResponse,
} from '@odh-dashboard/maas/types/api-key';
import type {
  MaaSSubscription,
  SubscriptionInfoResponse,
  UserSubscription,
  CreateSubscriptionResponse,
  MaaSAuthPolicy,
  MaaSModelRefSummary,
} from '@odh-dashboard/maas/types/subscriptions';
import type { MaaSModelRef } from '@odh-dashboard/maas/types/maas-model';
import type { PolicyInfoResponse } from '@odh-dashboard/maas/types/auth-policies';
import type {
  CreateSecretResponse,
  ExternalModel,
  ExternalProvider,
  SecretSummary,
} from '@odh-dashboard/maas/types/external-models';

type SuccessErrorResponse = {
  success: boolean;
  error?: string;
};

type OdhResponse<V = SuccessErrorResponse> =
  | V
  | GenericStaticResponse<string, V>
  | RouteHandlerController;

type Replacement<R extends string = string> = Record<R, string | undefined>;
type Query<Q extends string = string> = Record<Q, string>;

type Options = { path?: Replacement; query?: Query; times?: number } | null;

/* eslint-disable @typescript-eslint/no-namespace */
declare global {
  namespace Cypress {
    interface Chainable {
      interceptOdh: ((type: 'GET /oauth2/sign_out') => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry',
          options: { path: { apiVersion: string } },
          response: { data: OdhResponse<ModelRegistry[]> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/namespaces',
          options: { path: { apiVersion: string } },
          response: { data: OdhResponse<{ metadata: { name: string } }[]> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/user',
          options: { path: { apiVersion: string } },
          response: { data: OdhResponse<{ userId: string; clusterAdmin: boolean }> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/settings/role_bindings',
          options: { path: { apiVersion: string } },
          response: { data: OdhResponse<RoleBindingKind[]> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_versions',
          options: { path: { modelRegistryName: string; apiVersion: string } },
          response: { data: OdhResponse<ModelVersionList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models',
          options: { path: { modelRegistryName: string; apiVersion: string } },
          response: { data: OdhResponse<RegisteredModelList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models',
          options: { path: { modelRegistryName: string; apiVersion: string } },
          response: { data: OdhResponse<RegisteredModel> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models/:registeredModelId/versions',
          options: {
            path: { modelRegistryName: string; apiVersion: string; registeredModelId: number };
          },
          response: { data: OdhResponse<ModelVersion> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_versions/:modelVersionId',
          options: {
            path: { modelRegistryName: string; apiVersion: string; modelVersionId: number };
          },
          response: { data: OdhResponse<ModelVersion> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_versions/:modelVersionId',
          options: {
            path: { modelRegistryName: string; apiVersion: string; modelVersionId: number };
          },
          response: { data: OdhResponse<ModelVersion> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models/:registeredModelId',
          options: {
            path: { modelRegistryName: string; apiVersion: string; registeredModelId: number };
          },
          response: { data: OdhResponse<RegisteredModel> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models/:registeredModelId',
          options: {
            path: { modelRegistryName: string; apiVersion: string; registeredModelId: number };
          },
          response: { data: OdhResponse<RegisteredModel> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/registered_models/:registeredModelId/versions',
          options: {
            path: { modelRegistryName: string; apiVersion: string; registeredModelId: number };
          },
          response: { data: OdhResponse<ModelVersionList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_catalog/sources',
          options: {
            path: { apiVersion: string };
          },
          response: { data: OdhResponse<CatalogSourceList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_catalog/models',
          options: {
            path: { apiVersion: string };
            query: { sourceLabel: string };
          },
          response: { data: OdhResponse<CatalogModelList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_catalog/models/filter_options',
          options: {
            path: { apiVersion: string };
          },
          response: { data: OdhResponse<CatalogFilterOptionsList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_catalog/sources/:sourceId/models/:modelName',
          options: {
            path: { apiVersion: string; sourceId: string; modelName: string };
          },
          response: { data: OdhResponse<CatalogModel> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_catalog/sources/:sourceId/artifacts/:modelName',
          options: {
            path: { apiVersion: string; sourceId: string; modelName: string };
          },
          response: { data: OdhResponse<CatalogArtifactList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/console-links',
          response: OdhResponse<ConsoleLinkKind[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/components',
          options: {
            query?: {
              installed: 'true' | 'false';
            };
          } | null,
          response: OdhResponse<OdhApplication[]>,
        ) => Cypress.Chainable<null>) &
        ((type: 'GET /api/docs', response: OdhResponse<OdhDocument[]>) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/quickstarts',
          response: OdhResponse<OdhQuickStart[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/dsc/status',
          response: OdhResponse<DataScienceClusterKindStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/aihub',
          response: OdhResponse<AIHubNamespaceResponse | null>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/status',
          response: OdhResponse<StatusResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/operator-subscription-status',
          response: OdhResponse<OperatorSubscriptionStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/status/openshift-ai-notebooks/allowedUsers',
          response: OdhResponse<AllowedUser[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/status/openshift-ai-notebooks/allowedUsers',
          response: OdhResponse<AllowedUser>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/rolebindings/opendatahub/openshift-ai-notebooks-image-pullers',
          response: OdhResponse<K8sResourceListResult<RoleBindingKind>>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/config',
          response: OdhResponse<DashboardConfigKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/dsci/status',
          response: OdhResponse<DataScienceClusterInitializationKindStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/dashboardConfig/opendatahub/odh-dashboard-config',
          response: OdhResponse<DashboardConfigKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/cluster-settings',
          response: OdhResponse<ClusterSettingsType>,
        ) => Cypress.Chainable<null>) &
        ((type: 'PUT /api/cluster-settings', response: OdhResponse) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/namespaces/:namespace/:context',
          options: {
            path: {
              namespace: string;
              context: '0' | '1' | '2' | '*';
            };
          },
          response: OdhResponse<{ applied: boolean }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/templates/:namespace',
          options: { path: { namespace: string }; query?: { labelSelector: string } },
          response: OdhResponse<K8sResourceListResult<TemplateKind>>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/templates/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<TemplateKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/templates/',
          response: OdhResponse<TemplateKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/templates/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<TemplateKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /api/templates/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<TemplateKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/servingRuntimes/',
          options: { query: { dryRun: 'All' } } | null,
          response: OdhResponse<ServingRuntimeKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /api/storage-class/:name/config',
          options: { path: { name: string }; times?: number },
          response: OdhResponse<ResponseStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/images/byon',
          response: OdhResponse<BYONImage[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/images/:type',
          options: { path: { type: string } },
          response: OdhResponse<ImageInfo[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/images/:image',
          options: { path: { image: string } },
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /api/images/:image',
          options: { path: { image: string } },
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/images',
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/notebooks',
          response: OdhResponse<StartNotebookData>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /api/notebooks',
          response: OdhResponse<StartNotebookData>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/notebooks/openshift-ai-notebooks/:username/status',
          options: {
            path: { username: string };
          },
          response: OdhResponse<NotebookKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/pvc',
          response: OdhResponse<{ code: number; response: PrometheusQueryResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/query',
          response: OdhResponse<{ code: number; response: PrometheusQueryResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/cluster/query',
          response: OdhResponse<{ code: number; response: PrometheusQueryResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/serving',
          response: OdhResponse<{ code: number; response: PrometheusQueryRangeResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/bias',
          response: OdhResponse<{ code: number; response: PrometheusQueryRangeResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/queryRange',
          response: OdhResponse<{ code: number; response: PrometheusQueryRangeResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/prometheus/cluster/queryRange',
          response: OdhResponse<{ code: number; response: PrometheusQueryRangeResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/service/trustyai/:namespace/trustyai-service/metrics/all/requests',
          options: {
            path: { namespace: string };
            query?: { type: string };
          },
          response: OdhResponse<BaseMetricListResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/service/trustyai/:namespace/trustyai-service/metrics/spd/requests',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<BaseMetricListResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/service/trustyai/:namespace/trustyai-service/metrics/spd/request',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<BaseMetricListResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/service/trustyai/:namespace/trustyai-service/metrics/spd/request',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<undefined>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/service/trustyai/:namespace/trustyai-service/metrics/dir/requests',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<BaseMetricListResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/service/trustyai/:namespace/trustyai-service/metrics/dir/request',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<BaseMetricCreationResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/service/trustyai/:namespace/trustyai-service/metrics/dir/request',
          options: {
            path: { namespace: string };
          },
          response: OdhResponse<undefined>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_versions/:modelVersionId/artifacts',
          options: {
            path: { modelRegistryName: string; apiVersion: string; modelVersionId: number };
          },
          response: { data: OdhResponse<ModelArtifactList> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_versions/:modelVersionId/artifacts',
          options: {
            path: { modelRegistryName: string; apiVersion: string; modelVersionId: number };
          },
          response: { data: OdhResponse<ModelArtifact> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/modelRegistries',
          response: OdhResponse<K8sResourceListResult<ModelRegistryKind>>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/modelRegistries',
          response: OdhResponse<ModelRegistryKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /api/modelRegistries/:modelRegistryName',
          options: {
            path: { modelRegistryName: string };
          },
          response: OdhResponse<{ modelRegistry: ModelRegistryKind; databasePassword?: string }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/modelRegistries/:modelRegistryName',
          options: {
            path: { modelRegistryName: string };
          },
          response: OdhResponse<{ modelRegistry: ModelRegistryKind; databasePassword?: string }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId`,
          options: {
            path: {
              namespace: string;
              serviceName: string;
              pipelineId: string;
              pipelineVersionId: string;
            };
          },
          response: OdhResponse<
            PipelineVersionKF | ArgoWorkflowPipelineVersion | GoogleRpcStatusKF
          >,
        ) => Cypress.Chainable<null>) &
        ((
          type: `DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions/:pipelineVersionId`,
          options: {
            path: {
              namespace: string;
              serviceName: string;
              pipelineId: string;
              pipelineVersionId: string;
            };
            times?: number;
          },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId`,
          options: { path: { namespace: string; serviceName: string; pipelineId: string } },
          response: OdhResponse<PipelineKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId`,
          options: {
            path: { namespace: string; serviceName: string; pipelineId: string };
            times?: number;
          },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/upload_version`,
          options: {
            path: { namespace: string; serviceName: string };
            query?: { pipelineid: string; name: string; description?: string };
            times?: number;
          },
          response: OdhResponse<PipelineVersionKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions`,
          options: {
            path: { namespace: string; serviceName: string; pipelineId: string };
            times?: number;
          },
          response: OdhResponse<PipelineVersionKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/:pipelineId/versions`,
          options: {
            path: { namespace: string; serviceName: string; pipelineId: string };
            times?: number;
          },
          response: OdhResponse<BuildMockPipelinveVersionsType | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines`,
          options: {
            path: { namespace: string; serviceName: string };
            query?: { sort_by: string };
            times?: number;
          },
          response: OdhResponse<ListPipelinesResponseKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /apis/v2beta1/pipelines/names/:pipelineName`,
          options: {
            path: { pipelineName: string };
            times?: number;
          },
          response: OdhResponse<PipelineKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/names/:pipelineName',
          options: {
            path: { namespace: string; serviceName: string; pipelineName: string };
            times?: number;
          },
          response: OdhResponse<PipelineKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /apis/v2beta1/pipelines/:pipelineId/versions`,
          options: {
            path: {
              pipelineId: string;
            };
            query?: { sort_by: string };
            times?: number;
          },
          response: OdhResponse<ListPipelinesResponseKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId`,
          options: { path: { namespace: string; serviceName: string; recurringRunId: string } },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId:mode`,
          options: {
            path: {
              namespace: string;
              serviceName: string;
              recurringRunId: string;
              mode: string;
            };
          },
          response: OdhResponse<{ data: object }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId`,
          options: { path: { namespace: string; serviceName: string; recurringRunId: string } },
          response: OdhResponse<PipelineRecurringRunKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns/:recurringRunId`,
          options: { path: { namespace: string; serviceName: string; recurringRunId: string } },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/create`,
          options: { path: { namespace: string; serviceName: string }; times?: number },
          response: OdhResponse<PipelineKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/pipelines/upload`,
          options: { path: { namespace: string; serviceName: string }; times?: number },
          response: OdhResponse<PipelineKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<ListPipelineRunsResourceKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs`,
          options: { path: { namespace: string; serviceName: string }; times?: number },
          response: OdhResponse<PipelineRunKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `DELETE /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId`,
          options: { path: { namespace: string; serviceName: string; runId: string } },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId`,
          options: { path: { namespace: string; serviceName: string; runId: string } },
          response: OdhResponse<PipelineRunKF | GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/runs/:runId`,
          options: { path: { namespace: string; serviceName: string; runId: string } },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<ListExperimentsResponseKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments/:experimentId`,
          options: { path: { namespace: string; serviceName: string; experimentId: string } },
          response: OdhResponse<GoogleRpcStatusKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/experiments/:experimentId`,
          options: { path: { namespace: string; serviceName: string; experimentId: string } },
          response: OdhResponse<ExperimentKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns`,
          options: { path: { namespace: string; serviceName: string }; times?: number },
          response: OdhResponse<PipelineRecurringRunKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/recurringruns`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<ListPipelineRecurringRunsResourceKF>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetArtifacts`,
          options: { path: { namespace: string; serviceName: string }; times?: number },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetArtifactsByID`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetArtifactTypes`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetContextByTypeAndName`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetContextsByExecution`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetArtifactsByContext`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetExecutionsByContext`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetContextType`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetExecutions`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetExecutionsByID`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetEventsByExecutionIDs`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetEventsByArtifactIDs`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: `POST /api/service/mlmd/:namespace/:serviceName/ml_metadata.MetadataStoreService/GetContextsByType`,
          options: { path: { namespace: string; serviceName: string } },
          response: OdhResponse<GrpcResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/rolebindings/opendatahub/openshift-ai-notebooks-image-pullers',
          response: OdhResponse<K8sResourceListResult<RoleBindingKind>>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/notebooks/openshift-ai-notebooks/:username/status',
          options: {
            path: { username: string };
          },
          response: OdhResponse<{ notebook: NotebookKind; isRunning: boolean }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/envs/configmap/openshift-ai-notebooks/:filename',
          options: {
            path: { filename: string };
          },
          response: OdhResponse<ConfigMapKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/envs/secret/openshift-ai-notebooks/:filename',
          options: {
            path: { filename: string };
          },
          response: OdhResponse<SecretKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/service/pipelines/:namespace/:serviceName/apis/v2beta1/artifacts/:artifactId',
          options: {
            query: { view: string };
            path: { namespace: string; serviceName: string; artifactId: string };
          },
          response: OdhResponse<ArtifactStorage>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/connection-types',
          response: OdhResponse<ConnectionTypeConfigMap[]>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /api/connection-types/:name',
          options: {
            path: { name: string };
          },
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/connection-types/:name',
          options: {
            path: { name: string };
          },
          response: OdhResponse<ConnectionTypeConfigMap>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/connection-types',
          response: ConnectionTypeConfigMap[],
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/modelRegistryCertificates',
          response: OdhResponse<ListConfigSecretsResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/connection-types',
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/connection-types/:name',
          options: { path: { name: string } },
          response: OdhResponse<SuccessErrorResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /api/connection-types/:name',
          options: {
            path: { name: string };
          },
          response: SuccessErrorResponse,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/modelRegistryRoleBindings',
          response: OdhResponse<K8sResourceListResult<RoleBindingKind>>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /api/modelRegistryRoleBindings/:name',
          options: { path: { name: string } },
          response: OdhResponse<K8sStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /api/modelRegistryRoleBindings',
          response: OdhResponse<RoleBindingKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PATCH /model-registry/api/:apiVersion/model_registry/:modelRegistryName/model_artifacts/:artifactId',
          options: {
            path: { apiVersion: string; modelRegistryName: string; artifactId: string };
          },
          response: { data: OdhResponse<ModelArtifact> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/accelerators',
          response: OdhResponse<DetectedAccelerators>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/nim-serving/:resource',
          options: {
            path: {
              resource: string;
            };
          },
          response: OdhResponse<NimServingResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/integrations/:internalRoute',
          options: {
            path: {
              internalRoute: string;
            };
          },
          response: OdhResponse<IntegrationAppStatus>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/projects',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
          },
          response: OdhResponse<ProjectList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/workbench-integration',
          response: OdhResponse<{
            namespaces: Array<{
              namespace: string;
              clientConfigs: Array<{
                configName: string;
                projectName: string;
                hasAccessToFeatureStore: boolean;
                permissionLevel: string[];
              }>;
            }>;
          }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/projects-with-workbenches',
          response: OdhResponse<{
            connectedWorkbenches: Array<{
              feastProjectName: string;
              namespace: string;
              description?: string;
              permissionLevel: string[];
              connectedWorkbenches: Array<{
                workbenchName: string;
                workbenchNamespace: string;
                projectName: string;
              }>;
            }>;
          }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/k8s/apis/feast.dev/v1/namespaces/*/featurestores',
          options: {
            query?: { labelSelector: string };
          },
          response: OdhResponse<FeatureStoreKind>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/features/all',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
          },
          response: OdhResponse<FeaturesList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/features',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project: string };
          },
          response: OdhResponse<FeaturesList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/entities/all',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
          },
          response: OdhResponse<EntityList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/entities',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project: string };
          },
          response: OdhResponse<EntityList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/entities/:entityName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              entityName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<Entity>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/features/:featureViewName/:featureName',
          options: {
            path: {
              namespace: string;
              serviceName: string;
              apiVersion: string;
              featureViewName: string;
              featureName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<Features>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_views/all',
          options: { path: { namespace: string; projectName: string; apiVersion: string } },
          response: OdhResponse<FeatureViewsList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_views',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: {
              project?: string;
              feature_service?: string;
              entity?: string;
              feature?: string;
              data_source?: string;
            };
          },
          response: OdhResponse<FeatureViewsList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_views/:featureViewName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              featureViewName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<FeatureView>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_services/all',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
          },
          response: OdhResponse<FeatureServicesList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_services',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project?: string; feature_view?: string };
          },
          response: OdhResponse<FeatureServicesList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/feature_services/:featureServiceName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              featureServiceName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<FeatureService>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/metrics/recently_visited',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project?: string; limit?: string };
          },
          response: OdhResponse<RecentlyVisitedResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/metrics/popular_tags',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project?: string; limit?: string };
          },
          response: OdhResponse<PopularTagsResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/metrics/resource_counts',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project?: string };
          },
          response: OdhResponse<MetricsCountResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/lineage/complete',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project: string };
          },
          response: OdhResponse<FeatureStoreLineage>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/lineage/objects/featureView/:featureViewName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              featureViewName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<FeatureViewLineage>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/saved_datasets/all',
          options: { path: { namespace: string; projectName: string; apiVersion: string } },
          response: OdhResponse<DataSetList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/saved_datasets',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project: string };
          },
          response: OdhResponse<DataSetList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/saved_datasets/:dataSetName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              dataSetName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<DataSet>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/data_sources/all',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
          },
          response: OdhResponse<DataSourceList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/data_sources',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { project: string };
          },
          response: OdhResponse<DataSourceList>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/data_sources/:dataSourceName',
          options: {
            path: {
              namespace: string;
              projectName: string;
              apiVersion: string;
              dataSourceName: string;
            };
            query?: { project: string };
          },
          response: OdhResponse<DataSource>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /api/featurestores/:namespace/:projectName/api/:apiVersion/search',
          options: {
            path: { namespace: string; projectName: string; apiVersion: string };
            query?: { query: string; projects: string; page?: string; limit?: string };
          },
          response: OdhResponse<GlobalSearchResponse>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/api-keys/search',
          response: { data: OdhResponse<APIKeyListResponse> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/api-keys/search/tenant',
          response: { data: OdhResponse<APIKeyListResponse> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/api-keys/bulk-revoke',
          response: { data: OdhResponse<BulkRevokeResponse> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/api-keys/:id',
          options: { path: { id: string } },
          response: { data: OdhResponse<APIKey> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/api-keys',
          response: { data: OdhResponse<CreateAPIKeyResponse> },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/api-keys-config',
          response: OdhResponse<{ data: APIKeyConfig }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/whoami',
          response: OdhResponse<{ data: { sub: string; isAdmin: boolean } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/user',
          response: OdhResponse<{ data: { userId: string; clusterAdmin: boolean } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/is-maas-admin',
          response: OdhResponse<{ data: { allowed: boolean } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/namespaces',
          response: OdhResponse<{ data: { name: string; displayName?: string }[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/externalmodel',
          options: { query: { namespace: string } },
          response: OdhResponse<{ data: ExternalModel[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/externalmodel',
          response: OdhResponse<{ data: ExternalModel }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /maas/api/v1/externalmodel/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: ExternalModel }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/externalmodel/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: null }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/all-subscriptions',
          response: OdhResponse<{ data: MaaSSubscription[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/subscription/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: { message: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/subscription-info/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: SubscriptionInfoResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/subscriptions',
          response: { data: UserSubscription[] },
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/maasmodel',
          response: OdhResponse<{ data: MaaSModelRef }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/maasmodel/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: { message: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /maas/api/v1/maasmodel/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: MaaSModelRef }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/new-subscription',
          response: OdhResponse<{ data: CreateSubscriptionResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /maas/api/v1/update-subscription/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: CreateSubscriptionResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/all-maas-models',
          response: OdhResponse<{ data: MaaSModelRefSummary[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/all-groups',
          response: OdhResponse<{ data: string[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/all-policies',
          response: OdhResponse<{ data: MaaSAuthPolicy[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/new-policy',
          response: OdhResponse<{ data: MaaSAuthPolicy }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/yaml',
          response: OdhResponse<{ content: string }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/view-policy/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: PolicyInfoResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /maas/api/v1/update-policy/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: MaaSAuthPolicy }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/delete-policy/:name',
          options: { path: { name: string } },
          response: OdhResponse<{ data: { message: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'DELETE /maas/api/v1/externalprovider/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: null }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/externalprovider',
          options: { query: { namespace: string } },
          response: OdhResponse<{ data: ExternalProvider[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/externalprovider',
          response: OdhResponse<{ data: ExternalProvider }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /maas/api/v1/externalprovider/:namespace/:name',
          options: { path: { namespace: string; name: string } },
          response: OdhResponse<{ data: ExternalProvider }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/secrets',
          options: { query: { namespace: string } },
          response: OdhResponse<{ data: SecretSummary[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'POST /maas/api/v1/secrets',
          response: OdhResponse<{ data: CreateSecretResponse }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/subscriptions/:id',
          options: { path: { id: string } },
          response: OdhResponse<{ data: UserSubscription }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/gateway-url',
          response: OdhResponse<{ data: { url: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /maas/api/v1/models',
          response: OdhResponse<{
            data: {
              object: string;
              data: Array<{
                id: string;
                object: string;
                created: number;
                owned_by: string;
                ready: boolean;
                url?: string;
                subscriptions?: Array<{
                  name: string;
                  displayName?: string;
                  description?: string;
                }>;
              }>;
            };
          }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'PUT /api/mlflow-global-namespace',
          response: OdhResponse<{
            success: boolean;
            globalMLflowNamespaces: string[];
            warnings?: string[];
          }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /gen-ai/api/v1/user',
          response: OdhResponse<{ data: { userId: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /gen-ai/api/v1/namespaces',
          response: OdhResponse<{ data: { name: string }[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /gen-ai/api/v1/lsd/status',
          response: OdhResponse<{ data: { name: string; phase: string; version: string } }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /gen-ai/api/v1/lsd/vectorstores',
          response: OdhResponse<{ data: unknown[] }>,
        ) => Cypress.Chainable<null>) &
        ((
          type: 'GET /gen-ai/api/v1/aaa/vectorstores',
          response: OdhResponse<{ data: unknown[] }>,
        ) => Cypress.Chainable<null>);
    }
  }
}

Cypress.Commands.add(
  'interceptOdh',
  (type: string, ...args: [Options | null, OdhResponse<unknown>] | [OdhResponse<unknown>]) => {
    if (!type) {
      throw new Error('Invalid type parameter.');
    }
    const options = args.length === 2 ? args[0] : null;
    const response = (args.length === 2 ? args[1] : args[0]) ?? '';

    const pathParts = type.match(/:[a-z][a-zA-Z0-9-_]+/g);
    const [method, staticPathname] = type.split(' ');
    let pathname = staticPathname;
    if (pathParts?.length) {
      if (!options || !options.path) {
        throw new Error(`${type}: missing path replacements`);
      }
      const { path: pathReplacements } = options;
      pathParts.forEach((p) => {
        // remove the starting colun from the regex match
        const part = p.substring(1);
        const replacement = pathReplacements[part];
        if (!replacement) {
          throw new Error(`${type} missing path replacement: ${part}`);
        }
        pathname = pathname.replace(new RegExp(`:${part}\\b`), replacement);
      });
    }
    return cy.intercept(
      { method, pathname, query: options?.query, ...(options?.times && { times: options.times }) },
      response,
    );
  },
);
