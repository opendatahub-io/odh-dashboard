import {
  MetadataAnnotation,
  getConnectionTypeRef,
  getModelServingCompatibility,
  getModelServingConnectionTypeName,
  ModelServingCompatibleTypes,
  getResourceNameFromK8sResource,
  isGeneratedSecretName,
} from '@odh-dashboard/k8s-core';
import type {
  Connection,
  ConnectionTypeConfigMapObj,
  ProjectKind,
  SecretKind,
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
import { isExistingResource } from '../../concepts/utils';

export const getDeploymentWizardRoute = (): string => {
  return '/ai-hub/models/deployments/deploy';
};

export const getConnectionSecret = (wizardFormState: WizardFormState): string | undefined => {
  const modelLocationData = wizardFormState.modelLocationData.data;
  const createConnectionData = wizardFormState.createConnectionData.data;

  if (modelLocationData?.type === ModelLocationType.NEW && !createConnectionData.saveConnection) {
    // Show the reserved generated name in YAML. It is replaced by the created Secret's real name
    // after deploy, and lets YAML edits create the same hidden connection the form requested.
    if (isGeneratedSecretName(modelLocationData.connection ?? '')) {
      return modelLocationData.connection;
    }
    return createConnectionData.generatedConnectionName;
  }
  return modelLocationData?.connection ?? createConnectionData.nameDesc?.k8sName.value ?? undefined;
};

export const isExistingModelLocation = (data?: ModelLocationData): data is ModelLocationData => {
  return data?.type === ModelLocationType.EXISTING;
};

export const getExternalRouteFromDeployment = (deployment: Deployment): boolean => {
  return (
    deployment.endpoints?.some((endpoint: DeploymentEndpoint) => endpoint.type === 'external') ??
    false
  );
};

/**
 * The token authentication field's data for a deployment, read from its `authTokenSecrets`. A
 * deployment that doesn't hold them (e.g. a watched one) needs them loaded onto it first.
 */
export const getTokenAuthenticationFromDeployment = (
  deployment: Deployment & { authTokenSecrets: Deployment['authTokenSecrets'] },
  platformAuthCheck?: (deployment: Deployment) => boolean,
): TokenAuthenticationFieldData | undefined => {
  const isTokenAuthEnabled = isDeploymentAuthEnabled(deployment, platformAuthCheck);

  // Explicitly disabled (e.g. enable-auth: "false" in the YAML) — keep the form unchecked
  if (!isTokenAuthEnabled) {
    return [];
  }

  const { authTokenSecrets = [] } = deployment;

  // Auth is on but there are no secrets: pass undefined and let the default (auto-check) apply
  if (authTokenSecrets.length === 0) {
    return undefined;
  }

  return authTokenSecrets.map((secret, index) => {
    // A secret assembled from a row whose name was left empty has an empty display name: keep the
    // row empty and invalid instead of naming it after the resource
    const displayName =
      secret.metadata.annotations?.['openshift.io/display-name'] ??
      getResourceNameFromK8sResource(secret);
    return {
      // Only tells the rows of this list apart. Not the secret's uid or name: rows whose display
      // names get the same resource name (e.g. `my-token` and `my token`) share those
      uuid: String(index),
      // Only a saved secret has a name to keep: one that isn't saved is named when it's assembled,
      // after the deployment name of that moment
      ...(isExistingResource(secret) ? { k8sName: getResourceNameFromK8sResource(secret) } : {}),
      displayName,
      error: displayName ? '' : 'Required',
    };
  });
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
  { shouldCreateConnection = true }: { shouldCreateConnection?: boolean } = {},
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

  // If connection name doesn't exist yet, it will fail the dry run
  const dryRunModelResource = structuredClone(modelResourceWithNamespace);
  delete dryRunModelResource?.metadata.annotations?.[MetadataAnnotation.ConnectionName];

  const createConnection = async (dryRun: boolean): Promise<SecretKind | undefined> =>
    shouldCreateConnection
      ? handleConnectionCreation(
          secretOps,
          wizardState.createConnectionData.data,
          projectName,
          wizardState.modelLocationData.data,
          secretName,
          dryRun,
          wizardState.modelLocationData.selectedConnection,
        )
      : undefined;

  // Dry run order doesn't matter since they don't change cluster state
  const dryRuns: Promise<unknown>[] = [createConnection(true)];
  if (runPreDeploy) {
    dryRuns.push(
      runPreDeploy(
        toDeploymentHookPayload(deployMethod.platform, dryRunModelResource, serverResource),
        existingDeployment,
        true,
      ),
    );
  }

  if (!overwrite) {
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
        undefined,
        initialWizardData,
        applyAllFieldDataFn,
      ),
    );
  }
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

  let newSecret: SecretKind | undefined;
  let createdSecretName: string | undefined;
  let deploymentResult: Deployment;
  try {
    // shouldCreateConnection is false when YAML omitted the connection annotation. In that case
    // createConnection resolves to undefined and the model must stay connectionless.
    newSecret = await createConnection(false);

    createdSecretName =
      newSecret?.metadata.name ?? (shouldCreateConnection ? secretName : undefined);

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
    deploymentResult = await deployMethod.deploy(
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
  } catch (error) {
    // A failed submit must not leave a newly-created hidden credential Secret behind. Otherwise
    // the next retry reuses the reserved generated name and conflicts on create.
    if (
      newSecret &&
      !wizardState.createConnectionData.data.saveConnection &&
      !wizardState.modelLocationData.selectedConnection
    ) {
      try {
        await secretOps.deleteSecret(projectName, newSecret.metadata.name);
      } catch (cleanupError) {
        console.warn('Failed to clean up connection Secret after deploy failure', cleanupError);
      }
    }
    throw error;
  }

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
