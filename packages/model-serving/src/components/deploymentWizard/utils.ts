import {
  MetadataAnnotation,
  getDisplayNameFromK8sResource,
  getResourceNameFromK8sResource,
  getConnectionTypeRef,
  getModelServingCompatibility,
  getModelServingConnectionTypeName,
  ModelServingCompatibleTypes,
} from '@odh-dashboard/k8s-core';
import type {
  SecretKind,
  Connection,
  ConnectionTypeConfigMapObj,
  ProjectKind,
} from '@odh-dashboard/k8s-core';
import type { SecretOps } from '@odh-dashboard/plugin-core';
import { type TokenAuthenticationFieldData } from './fields/TokenAuthenticationField';
import { DeployExtension } from './deploying/useDeployMethod';
import { ExternalDataMap } from './ExternalDataLoader';
import { RunPreDeployFns } from './deploying/useWizardFieldPreDeploy';
import { RunPostDeployFns } from './deploying/useWizardFieldPostDeploy';
import { WizardFormState } from './useDeploymentWizardReducer';
import {
  ModelLocationType,
  ModelLocationData,
  WizardFormData,
  type InitialWizardFormData,
  WizardStepTitle,
} from '../../shared/types/form-data';
import { shouldAttachHfTokenOwnerRefs } from '../../shared/wizard-fields';
import {
  handleConnectionCreation,
  handleSecretOwnerReferencePatch,
} from '../../concepts/connectionUtils';
import { getHfTokenServiceAccountName } from '../../shared/hfTokenConstants';
import { getHfTokenSecretNameFromServiceAccount } from '../../shared/hfTokenSecret';
import {
  patchHfTokenSecretOwnerReference,
  patchHfTokenServiceAccountOwnerReference,
} from '../../concepts/hfTokenSecretUtils';
import type {
  Deployment,
  DeploymentEndpoint,
  DeploymentHookPayload,
} from '../../../extension-points';
import { DeploymentAssemblyFn } from '../../../extension-points/deployment-wizard';
import { isDeploymentAuthEnabled } from '../../concepts/auth';

export const getDeploymentWizardRoute = (): string => {
  return '/ai-hub/models/deployments/deploy';
};

export const getConnectionSecret = (wizardFormState: WizardFormState): string | undefined =>
  wizardFormState.modelLocationData.data?.connection ??
  wizardFormState.createConnectionData.data.nameDesc?.k8sName.value;

export const isExistingModelLocation = (data?: ModelLocationData): data is ModelLocationData => {
  return data?.type === ModelLocationType.EXISTING;
};

export const getExternalRouteFromDeployment = (deployment: Deployment): boolean => {
  return (
    deployment.endpoints?.some((endpoint: DeploymentEndpoint) => endpoint.type === 'external') ??
    false
  );
};

export const getTokenAuthenticationFromDeployment = (
  deployment: Deployment,
  deploymentSecrets: SecretKind[],
  platformAuthCheck?: (deployment: Deployment) => boolean,
): TokenAuthenticationFieldData | undefined => {
  const isTokenAuthEnabled = isDeploymentAuthEnabled(deployment, platformAuthCheck);

  // Explicitly disabled (e.g. enable-auth: "false" in the YAML) — keep the form unchecked
  if (!isTokenAuthEnabled) {
    return [];
  }

  // Not persisted yet (YAML editor round-trip for a new deployment) — no token state to
  // restore, so pass undefined and let the field default (auto-check) apply
  if (!deployment.model.metadata.resourceVersion) {
    return undefined;
  }

  return deploymentSecrets.map((secret) => ({
    uuid: secret.metadata.uid ?? '',
    k8sName: getResourceNameFromK8sResource(secret),
    displayName: getDisplayNameFromK8sResource(secret),
    error: '',
  }));
};

// Deploy paths that assemble the model internally (e.g. KServe) don't provide
// a pre-assembled model resource, so `model` may be undefined here. The
// preDeploy/postDeploy hooks still need to run — they create side-effect
// resources (PVCs, secrets, etc.) that don't depend on the model resource.
const toDeploymentHookPayload = (
  platform: string,
  model?: Deployment['model'],
  server?: Deployment['server'],
): DeploymentHookPayload => ({ modelServingPlatformId: platform, model, server });

export const deployModel = async (
  wizardState: WizardFormData['state'],
  externalData: ExternalDataMap,
  secretOps: SecretOps,
  secretName?: string,
  deployMethod?: DeployExtension,
  existingDeployment?: Deployment,
  modelResource?: Deployment['model'],
  serverResource?: Deployment['server'],
  serverResourceTemplateName?: string,
  overwrite?: boolean,
  initialWizardData?: InitialWizardFormData,
  applyAllFieldDataFn?: DeploymentAssemblyFn,
  runPreDeploy?: RunPreDeployFns,
  runPostDeploy?: RunPostDeployFns,
): Promise<Deployment> => {
  const projectName = wizardState.project.projectName || modelResource?.metadata.namespace;
  if (!projectName) {
    throw new Error('Project is required');
  }
  let modelResourceWithNamespace = modelResource;
  if (modelResource && !modelResource.metadata.namespace) {
    // Use the project user came from if they didn't specify one in yaml edit
    modelResourceWithNamespace = structuredClone(modelResource);
    modelResourceWithNamespace.metadata.namespace = projectName;
  }

  if (!deployMethod) {
    throw new Error('Deploy method is required. Model serving platform could be missing.');
  }

  // ----- Dry Runs -----

  // If connection name doesn't exist yet, it will fail the dry run. An edit
  // that keeps the deployment's connection keeps its annotation: that
  // connection exists, and dropping the annotation would make an overwrite
  // patch remove one another writer may already have removed.
  const dryRunModelResource = structuredClone(modelResourceWithNamespace);
  const dryRunAnnotations = dryRunModelResource?.metadata.annotations;
  const existingConnectionName =
    existingDeployment?.model.metadata.annotations?.[MetadataAnnotation.ConnectionName];
  if (
    dryRunAnnotations &&
    (!existingConnectionName ||
      dryRunAnnotations[MetadataAnnotation.ConnectionName] !== existingConnectionName)
  ) {
    delete dryRunAnnotations[MetadataAnnotation.ConnectionName];
  }

  // Dry run order doesn't matter since they don't change cluster state
  const dryRuns: Promise<unknown>[] = [];
  dryRuns.push(
    handleConnectionCreation(
      secretOps,
      wizardState.createConnectionData.data,
      projectName,
      wizardState.modelLocationData.data,
      secretName,
      true,
      wizardState.modelLocationData.selectedConnection,
    ),
  );
  if (runPreDeploy) {
    dryRuns.push(
      runPreDeploy(
        toDeploymentHookPayload(deployMethod.platform, dryRunModelResource, serverResource),
        existingDeployment,
        true,
      ),
    );
  }

  // A force update dry-runs too, with the same overwrite (a patch, which a
  // stale resource version cannot conflict with), so its validation and every
  // write it would make, token and Hugging Face setup included, are checked
  // before anything is written.
  dryRuns.push(
    deployMethod.deploy(
      wizardState,
      externalData,
      projectName,
      existingDeployment,
      dryRunModelResource,
      serverResource,
      serverResourceTemplateName,
      true,
      undefined,
      overwrite,
      initialWizardData,
      applyAllFieldDataFn,
    ),
  );
  if (runPostDeploy) {
    dryRuns.push(
      runPostDeploy(
        toDeploymentHookPayload(deployMethod.platform, dryRunModelResource, serverResource),
        existingDeployment,
        true,
      ),
    );
  }
  await Promise.all(dryRuns);

  // ----- Real Runs -----

  // Create secret
  const newSecret = await handleConnectionCreation(
    secretOps,
    wizardState.createConnectionData.data,
    projectName,
    wizardState.modelLocationData.data,
    secretName,
    false,
    wizardState.modelLocationData.selectedConnection,
  );

  // newSecret.metadata.name is the name of the secret created during secret creation,
  const createdSecretName = newSecret?.metadata.name ?? secretName;

  // Create deployment
  const modelResourceWithConnection = structuredClone(modelResourceWithNamespace);
  if (createdSecretName && modelResourceWithConnection?.metadata.annotations) {
    modelResourceWithConnection.metadata.annotations[MetadataAnnotation.ConnectionName] =
      createdSecretName;
  }
  if (runPreDeploy) {
    await runPreDeploy(
      toDeploymentHookPayload(deployMethod.platform, modelResourceWithConnection, serverResource),
      existingDeployment,
    );
  }
  const deploymentResult = await deployMethod.deploy(
    wizardState,
    externalData,
    projectName,
    existingDeployment,
    modelResourceWithConnection,
    serverResource,
    serverResourceTemplateName,
    false,
    createdSecretName,
    overwrite,
    initialWizardData,
    applyAllFieldDataFn,
  );

  // Potentially skip this if YAML is used and model location is set directly in the YAML
  if (newSecret && createdSecretName && wizardState.modelLocationData.data) {
    await handleSecretOwnerReferencePatch(
      secretOps,
      wizardState.createConnectionData.data,
      deploymentResult.model,
      wizardState.modelLocationData.data,
      createdSecretName,
      deploymentResult.model.metadata.uid ?? '',
      false,
    );
  }
  // OwnerRefs use the shared `{deployment}-hf-sa` name; only run when the wizard HF field
  // supplied a token / configured secret (avoids probing the cluster on every deploy).
  if (shouldAttachHfTokenOwnerRefs(wizardState.huggingFaceApiKey.data)) {
    const deploymentName = deploymentResult.model.metadata.name;
    const hfServiceAccountName = deploymentName
      ? getHfTokenServiceAccountName(deploymentName)
      : undefined;
    const deploymentUid = deploymentResult.model.metadata.uid ?? '';
    const hfSecretName = hfServiceAccountName
      ? await getHfTokenSecretNameFromServiceAccount(hfServiceAccountName, projectName).catch(
          (err) => {
            console.warn('Skipping HF token owner reference patch; could not resolve Secret', err);
            return undefined;
          },
        )
      : undefined;
    await patchHfTokenSecretOwnerReference(
      secretOps,
      projectName,
      deploymentResult.model,
      hfSecretName,
      deploymentUid,
      false,
    );
    await patchHfTokenServiceAccountOwnerReference(
      projectName,
      deploymentResult.model,
      hfServiceAccountName,
      deploymentUid,
      false,
    );
  }
  if (runPostDeploy) {
    await runPostDeploy(deploymentResult, existingDeployment);
  }

  return deploymentResult;
};

export const resolveConnectionType = (
  connection: Connection,
  connectionTypes: ConnectionTypeConfigMapObj[],
): ConnectionTypeConfigMapObj | undefined => {
  const connectionTypeRef = getConnectionTypeRef(connection);
  const connectionType = connectionTypes.find((ct) => ct.metadata.name === connectionTypeRef);
  // If we find the connection type, return it
  if (connectionType) {
    return connectionType;
  }
  const compatibleTypes = getModelServingCompatibility(connection);

  // If we don't find the connection type, return the first compatible type
  switch (compatibleTypes[0]) {
    case ModelServingCompatibleTypes.S3ObjectStorage:
      return connectionTypes.find(
        (ct) =>
          ct.metadata.name ===
          getModelServingConnectionTypeName(ModelServingCompatibleTypes.S3ObjectStorage),
      );
    case ModelServingCompatibleTypes.OCI:
      return connectionTypes.find(
        (ct) =>
          ct.metadata.name === getModelServingConnectionTypeName(ModelServingCompatibleTypes.OCI),
      );
    case ModelServingCompatibleTypes.URI:
      return connectionTypes.find(
        (ct) =>
          ct.metadata.name === getModelServingConnectionTypeName(ModelServingCompatibleTypes.URI),
      );
    default:
      return undefined;
  }
};

export const isWizardStepTitle = (value: string): value is WizardStepTitle => {
  return Object.values(WizardStepTitle).some((title) => title === value);
};

export const shouldShowPreconfigureStep = (
  project: ProjectKind | null | undefined,
  existingData?: Pick<InitialWizardFormData, 'validatedConfigurations' | 'isEditing'>,
): boolean =>
  !project ||
  (!existingData?.isEditing && (existingData?.validatedConfigurations?.length ?? 0) > 0);
