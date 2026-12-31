import {
  applyK8sAPIOptions,
  getDisplayNameFromK8sResource,
  type SecretKind,
} from '@odh-dashboard/k8s-core';
import { getGenericErrorCode } from '@odh-dashboard/k8s-core/api/errorUtils';
import { createPatchesFromDiff } from '@odh-dashboard/k8s-core/api/k8sUtils';
import { assembleSecretSA, replaceSecret } from '@odh-dashboard/k8s-core/api/secrets';
import type { ResolvedExtension } from '@openshift/dynamic-plugin-sdk';
import { k8sGetResource, k8sPatchResource } from '@openshift/dynamic-plugin-sdk-utils';
import { get, isEqual } from 'lodash-es';
import type { Deployment } from '../../../extension-points';
import type {
  DeploymentAssemblyFn,
  ModelServingAvailabilityEditor,
  UsersAndAvailabilitySettings,
} from '../../../extension-points/deployment-wizard';
import {
  filterSecretsForServiceAccount,
  getTokenAuthTestPatch,
  getTokenNames,
  setUpTokenAuth,
  type TokenAuthEntry,
} from '../../concepts/auth';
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
  canEditTokenAuthentication: boolean;
  existingAuthTokens?: SecretKind[];
  listSecrets: (namespace: string) => Promise<SecretKind[]>;
};

const getAvailabilityModel = async (
  deployment: Deployment,
  modelType: AvailabilityEditor['model'],
): Promise<{
  model: Deployment['model'];
  resource: {
    model: AvailabilityEditor['model'];
    queryOptions: { name: string; ns: string };
  };
}> => {
  const { name, namespace, uid } = deployment.model.metadata;
  const resource = { model: modelType, queryOptions: { name, ns: namespace } };
  const unavailableMessage = 'This deployment is no longer available for editing.';
  const model = await k8sGetResource<Deployment['model']>(resource).catch((error: unknown) => {
    if (getGenericErrorCode(error) === 404) {
      throw new Error(unavailableMessage);
    }
    throw error;
  });
  if (!uid || model.metadata.uid !== uid || model.metadata.deletionTimestamp) {
    throw new Error(unavailableMessage);
  }
  return { model, resource };
};

const getPatchPathKeys = (path: string): string[] =>
  path
    .slice(1)
    .split('/')
    .map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~'));

const prepareTokenChanges = async (
  tokens: TokenAuthEntry[],
  existingAuthTokens: SecretKind[],
  deployment: Deployment['model'],
  listSecrets: SaveUsersAndAvailabilityOptions['listSecrets'],
) => {
  const { name, namespace, uid } = deployment.metadata;
  const { serviceAccountName } = getTokenNames(name, namespace);
  const currentSecrets = filterSecretsForServiceAccount(
    await listSecrets(namespace),
    serviceAccountName,
  );
  const originals = new Map(existingAuthTokens.map((secret) => [secret.metadata.name, secret]));
  const remainingOriginalSecrets = currentSecrets.filter(({ metadata }) => {
    const original = originals.get(metadata.name);
    return original && original.metadata.uid === metadata.uid;
  });
  const resolvedTokens = tokens.map((token) => {
    if (token.k8sName) {
      const secret = remainingOriginalSecrets.find(
        ({ metadata }) => metadata.name === token.k8sName,
      );
      if (!secret) {
        throw new Error(
          'The deployment tokens changed while you were editing. Reopen the form and try again.',
        );
      }
      return { token, secret };
    }
    // A previous save may have created this token before a later request failed.
    const secretName = assembleSecretSA(token.displayName, serviceAccountName, namespace).metadata
      .name;
    const secret = currentSecrets.find(
      ({ metadata }) =>
        metadata.name === secretName &&
        !originals.has(secretName) &&
        metadata.ownerReferences?.some((owner) => owner.uid === uid),
    );
    return { token, secret };
  });
  const tokensToCreate = resolvedTokens.flatMap(({ token, secret }) => (secret ? [] : [token]));
  const secretsToRename = resolvedTokens.flatMap(({ token, secret }) => {
    if (!secret) {
      return [];
    }
    const displayName = token.displayName.trim();
    const original = originals.get(secret.metadata.name);
    if (
      (original && getDisplayNameFromK8sResource(original) === token.displayName) ||
      getDisplayNameFromK8sResource(secret) === displayName
    ) {
      return [];
    }
    return [
      {
        ...secret,
        metadata: {
          ...secret.metadata,
          annotations: {
            ...secret.metadata.annotations,
            'openshift.io/display-name': displayName,
          },
        },
      },
    ];
  });
  const secretsToDelete = remainingOriginalSecrets.filter(
    ({ metadata }) => !resolvedTokens.some(({ secret }) => secret?.metadata.name === metadata.name),
  );
  return { tokensToCreate, secretsToRename, secretsToDelete };
};

export const saveUsersAndAvailability = async ({
  deployment,
  editor,
  settings,
  applyFields,
  runPreDeploy,
  runPostDeploy,
  canEditTokenAuthentication,
  existingAuthTokens = [],
  listSecrets,
}: SaveUsersAndAvailabilityOptions): Promise<void> => {
  const { name, namespace } = deployment.model.metadata;
  const { model: currentModel, resource } = await getAvailabilityModel(deployment, editor.model);

  const { tokenAuthentication, ...availabilitySettings } = settings;
  const tokens = canEditTokenAuthentication ? tokenAuthentication : undefined;
  const updated = applyFields({
    ...deployment,
    model: editor.apply(currentModel, { ...availabilitySettings, tokenAuthentication: tokens }),
  });
  const patches = createPatchesFromDiff(currentModel, updated.model);
  const patchPaths = new Set(patches.map(({ path }) => path));
  if (availabilitySettings.requireTokenAuthentication) {
    // Check auth even if it was already enabled and the patch only changes the gateway.
    patchPaths.add(getTokenAuthTestPatch(currentModel).path);
  }
  const fieldTests = Array.from(patchPaths, (path) => {
    const keys = getPatchPathKeys(path);
    const currentValue: unknown = get(currentModel, keys);
    if (
      !isEqual(get(deployment.model, keys), currentValue) &&
      !isEqual(get(updated.model, keys), currentValue)
    ) {
      throw new Error(
        'These settings changed while you were editing. Reopen the form and try again.',
      );
    }
    // Kubernetes JSON Patch treats a missing object key as null for a test operation.
    return { op: 'test' as const, path, value: currentValue ?? null };
  });

  const patchModel = (dryRun: boolean) =>
    patches.length > 0
      ? k8sPatchResource<Deployment['model']>(
          applyK8sAPIOptions(
            {
              ...resource,
              patches: [
                { op: 'test', path: '/metadata/uid', value: currentModel.metadata.uid },
                { op: 'test', path: '/metadata/deletionTimestamp', value: null },
                ...fieldTests,
                ...patches,
              ],
            },
            { dryRun },
          ),
        )
      : Promise.resolve(currentModel);

  const tokenChanges =
    tokens && (tokens.length || existingAuthTokens.length)
      ? await prepareTokenChanges(tokens, existingAuthTokens, currentModel, listSecrets)
      : undefined;
  const updateTokens = async (owner: Deployment['model'], dryRun: boolean) => {
    if (!tokenChanges) {
      return;
    }
    const { tokensToCreate, secretsToRename, secretsToDelete } = tokenChanges;
    await Promise.all(secretsToRename.map((secret) => replaceSecret(secret, { dryRun })));
    if (tokensToCreate.length || secretsToDelete.length) {
      await setUpTokenAuth(
        tokensToCreate,
        name,
        namespace,
        tokensToCreate.length > 0,
        owner,
        editor.tokenAuthResource,
        secretsToDelete,
        { dryRun },
      );
    }
  };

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
