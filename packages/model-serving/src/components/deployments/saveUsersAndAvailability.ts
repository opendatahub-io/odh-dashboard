import { applyK8sAPIOptions, type SecretKind } from '@odh-dashboard/k8s-core';
import { createPatchesFromDiff } from '@odh-dashboard/k8s-core/api/k8sUtils';
import { assembleSecretSA } from '@odh-dashboard/k8s-core/api/secrets';
import type { ResolvedExtension } from '@openshift/dynamic-plugin-sdk';
import { k8sGetResource, k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { get, isEqual } from 'lodash-es';
import type { Deployment } from '../../../extension-points';
import type {
  DeploymentAssemblyFn,
  ModelServingAvailabilityEditor,
  UsersAndAvailabilitySettings,
} from '../../../extension-points/deployment-wizard';
import { getTokenNames, setUpTokenAuth, type TokenAuthEntry } from '../../concepts/auth';
import type { RunPreDeployFns } from '../deploymentWizard/deploying/useWizardFieldPreDeploy';
import type { RunPostDeployFns } from '../deploymentWizard/deploying/useWizardFieldPostDeploy';

export type AvailabilityEditor = ResolvedExtension<ModelServingAvailabilityEditor>['properties'];

type SaveUsersAndAvailabilityOptions = {
  deployment: Deployment;
  editor: AvailabilityEditor;
  settings: UsersAndAvailabilitySettings;
  applyFields: DeploymentAssemblyFn;
  runPreDeploy: RunPreDeployFns;
  runPostDeploy: RunPostDeployFns;
  canCreateRoleBindings: boolean;
  existingAuthTokens?: SecretKind[];
  listSecrets: (namespace: string) => Promise<SecretKind[]>;
};

export const getAvailabilityModel = async (
  deployment: Deployment,
  modelType: AvailabilityEditor['model'],
): Promise<{
  model: Deployment['model'];
  resource: {
    model: AvailabilityEditor['model'];
    queryOptions: { name: string; ns: string };
  };
  resourceVersion: string;
}> => {
  const { name, namespace, uid } = deployment.model.metadata;
  const resource = { model: modelType, queryOptions: { name, ns: namespace } };
  const model = await k8sGetResource<Deployment['model']>(resource);
  const { resourceVersion } = model.metadata;
  if (!resourceVersion || model.metadata.uid !== uid || model.metadata.deletionTimestamp) {
    throw new Error('This deployment is no longer available for editing.');
  }
  return { model, resource, resourceVersion };
};

const prepareTokenChanges = async (
  tokens: TokenAuthEntry[],
  existingAuthTokens: SecretKind[],
  deployment: Deployment['model'],
  listSecrets: SaveUsersAndAvailabilityOptions['listSecrets'],
) => {
  const { name, namespace, uid } = deployment.metadata;
  const { serviceAccountName } = getTokenNames(name, namespace);
  const currentSecrets = (await listSecrets(namespace)).filter(
    (secret) =>
      secret.metadata.annotations?.['kubernetes.io/service-account.name'] === serviceAccountName,
  );
  const remainingOriginalSecrets = existingAuthTokens.filter((original) =>
    currentSecrets.some(
      (secret) =>
        secret.metadata.name === original.metadata.name &&
        secret.metadata.uid === original.metadata.uid,
    ),
  );
  const tokensToSave = tokens.map((token) => {
    if (token.k8sName) {
      if (!remainingOriginalSecrets.some((secret) => secret.metadata.name === token.k8sName)) {
        throw new Error(
          'The deployment tokens changed while you were editing. Reopen the form and try again.',
        );
      }
      return token;
    }
    // A previous save may have created this token before a later request failed.
    const secretName = assembleSecretSA(token.displayName, serviceAccountName, namespace).metadata
      .name;
    const existing = currentSecrets.find(
      (secret) =>
        secret.metadata.name === secretName &&
        secret.metadata.ownerReferences?.some((owner) => owner.uid === uid),
    );
    return existing ? { ...token, k8sName: existing.metadata.name } : token;
  });
  return { tokensToSave, remainingOriginalSecrets };
};

export const saveUsersAndAvailability = async ({
  deployment,
  editor,
  settings,
  applyFields,
  runPreDeploy,
  runPostDeploy,
  canCreateRoleBindings,
  existingAuthTokens = [],
  listSecrets,
}: SaveUsersAndAvailabilityOptions): Promise<void> => {
  const { name, namespace } = deployment.model.metadata;
  const {
    model: currentModel,
    resource,
    resourceVersion,
  } = await getAvailabilityModel(deployment, editor.model);

  const updated = applyFields({ ...deployment, model: editor.apply(currentModel, settings) });
  const patches = createPatchesFromDiff(currentModel, updated.model);
  const hasConflict = patches.some(({ path }) => {
    const keys = path
      .slice(1)
      .split('/')
      .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));
    return !isEqual(get(deployment.model, keys), get(currentModel, keys));
  });
  if (hasConflict) {
    throw new Error(
      'These settings changed while you were editing. Reopen the form and try again.',
    );
  }

  const patchModel = (dryRun: boolean) =>
    patches.length > 0
      ? k8sPatchResource<Deployment['model']>(
          applyK8sAPIOptions(
            {
              ...resource,
              patches: [
                { op: 'test', path: '/metadata/resourceVersion', value: resourceVersion },
                ...patches,
              ],
            },
            { dryRun },
          ),
        )
      : Promise.resolve(currentModel);

  const tokens = settings.tokenAuthentication;
  const tokenChanges =
    canCreateRoleBindings && tokens && (tokens.length || existingAuthTokens.length)
      ? await prepareTokenChanges(tokens, existingAuthTokens, currentModel, listSecrets)
      : undefined;
  const updateTokens = (owner: Deployment['model'], dryRun: boolean) =>
    tokenChanges &&
    setUpTokenAuth(
      tokenChanges.tokensToSave,
      name,
      namespace,
      tokenChanges.tokensToSave.length > 0,
      owner,
      editor.tokenAuthResource,
      tokenChanges.remainingOriginalSecrets,
      { dryRun },
    );

  await Promise.all([
    runPreDeploy(updated, deployment, true),
    runPostDeploy(updated, deployment, true),
    patchModel(true),
    updateTokens(currentModel, true),
  ]);

  await runPreDeploy(updated, deployment);
  const model = await patchModel(false);
  await updateTokens(model, false);
  await runPostDeploy({ ...updated, model }, deployment);
};
