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
import { SupportedArea } from '@odh-dashboard/plugin-core/areas';
import { isEqual } from 'lodash-es';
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
import { isPVCUri } from '../../shared/utils/pvcUtils';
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

export const hasDirectModelUri = (data?: ModelLocationData): boolean =>
  data?.type === ModelLocationType.NEW &&
  !data.connection &&
  !data.connectionTypeObject &&
  typeof data.fieldValues.URI === 'string' &&
  !!data.fieldValues.URI.trim();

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

const getModelResourceUri = (resource?: Deployment['model']): string | undefined => {
  const model: unknown = resource?.spec?.model;
  return typeof model === 'object' &&
    model !== null &&
    'uri' in model &&
    typeof model.uri === 'string'
    ? model.uri
    : undefined;
};

export type YamlSubmissionSource = { modelAtEntry?: Deployment['model'] };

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
  yamlSource?: YamlSubmissionSource,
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

  const submittedUri = getModelResourceUri(modelResourceWithNamespace);
  const hasSubmittedUri = !!submittedUri?.trim();
  const isLLMd = deployMethod.platform === SupportedArea.LLMD_SERVING;
  const usesDirectPVC = isLLMd && !!submittedUri && isPVCUri(submittedUri);
  const existingConnectionName =
    existingDeployment?.model.metadata.annotations?.[MetadataAnnotation.ConnectionName]?.trim();
  if (usesDirectPVC && existingConnectionName) {
    // Removing the old connection can cause admission to clear the submitted PVC URI.
    throw new Error(
      'This deployment uses a model connection and cannot be saved with a direct PVC location. Create a new deployment to use the PVC directly.',
    );
  }
  const submittedConnectionName = usesDirectPVC
    ? undefined
    : modelResourceWithNamespace?.metadata.annotations?.[MetadataAnnotation.ConnectionName];
  const yamlConnectionName = submittedConnectionName?.trim() || undefined;
  const modelAtEntry = yamlSource?.modelAtEntry;
  const connectionAtEntry =
    modelAtEntry?.metadata.annotations?.[MetadataAnnotation.ConnectionName]?.trim() || undefined;
  // A preset can supply the model location when YAML has no explicit URI.
  const useYamlConnection =
    isLLMd &&
    !!yamlSource &&
    (!modelAtEntry ||
      yamlConnectionName !== connectionAtEntry ||
      (yamlConnectionName
        ? yamlConnectionName !== secretName
        : submittedUri !== getModelResourceUri(modelAtEntry) ||
          (!hasSubmittedUri &&
            !isEqual(modelAtEntry.spec?.baseRefs, modelResourceWithNamespace?.spec?.baseRefs))));
  const formLocation = wizardState.modelLocationData.data;
  // A direct URI extracted from an existing deployment has no connection type to save.
  const hasDirectFormUri =
    isLLMd &&
    hasSubmittedUri &&
    !submittedConnectionName &&
    !secretName &&
    hasDirectModelUri(formLocation);
  if (
    (useYamlConnection || hasDirectFormUri) &&
    !yamlConnectionName &&
    existingConnectionName &&
    hasSubmittedUri
  ) {
    throw new Error(
      'This deployment uses a model connection and cannot be saved with a direct model URI. Keep a model connection or create a new deployment to use the URI directly.',
    );
  }
  const useFormConnection = !usesDirectPVC && !hasDirectFormUri && !useYamlConnection;
  const connectionLocation = useFormConnection ? formLocation : undefined;
  const requestedConnectionName = useFormConnection ? secretName : yamlConnectionName;
  const dryRunConnectionName =
    requestedConnectionName ?? (useFormConnection ? submittedConnectionName : undefined);

  // ----- Dry Runs -----

  const dryRunModelResource = structuredClone(modelResourceWithNamespace);
  // The explicit YAML reference names an existing Secret that admission can validate.
  // Form-generated names may not exist yet, so those travel separately in the dry run.
  if (!useYamlConnection || !yamlConnectionName) {
    delete dryRunModelResource?.metadata.annotations?.[MetadataAnnotation.ConnectionName];
  }

  // Validate the connection first so generated names are available to the deployment dry run.
  const dryRuns: Promise<unknown>[] = [];
  const connectionDryRun = handleConnectionCreation(
    secretOps,
    wizardState.createConnectionData.data,
    projectName,
    connectionLocation,
    requestedConnectionName,
    true,
    wizardState.modelLocationData.selectedConnection,
  );
  dryRuns.push(connectionDryRun);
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
      connectionDryRun.then((connection) =>
        deployMethod.deploy(
          wizardState,
          externalData,
          projectName,
          existingDeployment,
          dryRunModelResource,
          serverResource,
          serverResourceTemplateName,
          true,
          connection?.metadata.name ?? dryRunConnectionName,
          undefined,
          initialWizardData,
          applyAllFieldDataFn,
        ),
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

  // Create secret
  const newSecret = await handleConnectionCreation(
    secretOps,
    wizardState.createConnectionData.data,
    projectName,
    connectionLocation,
    requestedConnectionName,
    false,
    wizardState.modelLocationData.selectedConnection,
  );

  // newSecret.metadata.name is the name of the secret created during secret creation,
  const createdSecretName = newSecret?.metadata.name ?? requestedConnectionName;

  // Create deployment
  const modelResourceWithConnection = structuredClone(modelResourceWithNamespace);
  if (usesDirectPVC || (useYamlConnection && !yamlConnectionName)) {
    delete modelResourceWithConnection?.metadata.annotations?.[MetadataAnnotation.ConnectionName];
  } else if (createdSecretName && modelResourceWithConnection) {
    modelResourceWithConnection.metadata.annotations ??= {};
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
  if (newSecret && createdSecretName && connectionLocation) {
    await handleSecretOwnerReferencePatch(
      secretOps,
      wizardState.createConnectionData.data,
      deploymentResult.model,
      connectionLocation,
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
