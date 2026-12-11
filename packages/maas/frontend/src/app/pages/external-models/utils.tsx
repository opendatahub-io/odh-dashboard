import { K8sResourceCommon } from '@odh-dashboard/k8s-core';
import * as React from 'react';
import { AuthMechanism, ExternalModel, ProviderRef } from '~/app/types/external-models';
import { PhaseStatus } from '~/app/utilities/phaseLabelUtils';

/** Ready-condition message on the companion MaaSModelRef when sub+auth pairing is missing. */
export const AWAITING_GOVERNANCE_PAIRING_MESSAGE = 'Awaiting governance pairing';

export const isMissingMaaSModelRef = (externalModel: ExternalModel): boolean =>
  externalModel.maaSModelRef === undefined;

export const isAwaitingGovernancePairing = (externalModel: ExternalModel): boolean =>
  externalModel.maaSModelRef?.statusMessage === AWAITING_GOVERNANCE_PAIRING_MESSAGE ||
  externalModel.maaSModelRef?.governanceAttached === false;

export const filterExternalModelsByKeyword = (
  models: ExternalModel[],
  keyword?: string,
): ExternalModel[] => {
  const normalized = keyword?.trim().toLowerCase();
  if (!normalized) {
    return models;
  }
  return models.filter(
    (model) =>
      model.name.toLowerCase().includes(normalized) ||
      model.displayName?.toLowerCase().includes(normalized) ||
      model.description?.toLowerCase().includes(normalized),
  );
};

export const getExternalModelStatusMessage = (externalModel: ExternalModel): React.ReactNode => {
  const modelName = <strong>{externalModel.displayName ?? externalModel.name}</strong>;

  if (externalModel.phase === PhaseStatus.PENDING) {
    return <>{modelName} is being set up. This typically completes within a few seconds.</>;
  }
  if (externalModel.phase === PhaseStatus.FAILED) {
    return (
      <>
        {modelName} failed to set up. Common causes include a missing provider reference or secret,
        invalid path configuration, or a network policy issue. For details, check the model&apos;s
        conditions.
      </>
    );
  }
  if (externalModel.phase === PhaseStatus.READY) {
    return <>{modelName} is ready. Requests are being routed to the configured provider(s).</>;
  }
  return 'The status of this external model is unknown.';
};

export const mapAuthMechanismToHumanReadable = (authMechanism: AuthMechanism): string => {
  switch (authMechanism) {
    case 'apikey':
      return 'API key';
    case 'sigv4':
      return 'Signature Version 4';
    case 'oauth2':
      return 'OAuth 2.0';
    default:
      return '-';
  }
};

export const getAuthMechanismDescription = (authMechanism: AuthMechanism): string => {
  switch (authMechanism) {
    case 'apikey':
      return 'Authenticates requests with a bearer token in the Authorization header. Most common for providers like OpenAI and Anthropic.';
    case 'sigv4':
      return 'An AWS request signing protocol that uses access key credentials to authenticate requests. Used with AWS services.';
    case 'oauth2':
      return 'Authenticates using a client credentials flow. A service account credential is exchanged for a short-lived access token.';
    default:
      return '';
  }
};

export const convertStringToAuthMechanism = (authMechanism: string): AuthMechanism => {
  switch (authMechanism) {
    case 'apikey':
      return 'apikey';
    case 'sigv4':
      return 'sigv4';
    case 'oauth2':
      return 'oauth2';
    default:
      return 'apikey';
  }
};

export const getExternalModelResource = (model: ExternalModel): K8sResourceCommon => ({
  apiVersion: 'maas.opendatahub.io/v1alpha1',
  kind: 'ExternalModel',
  metadata: {
    name: model.name,
    namespace: model.namespace,
  },
});

export const getProviderRefResource = (providerRef: ProviderRef): K8sResourceCommon => ({
  apiVersion: 'maas.opendatahub.io/v1alpha1',
  kind: 'ExternalProvider',
  metadata: {
    name: providerRef.providerName,
  },
});

/** True when the referenced ExternalProvider CR is missing (e.g. deleted). */
export const isProviderRefMissing = (providerRef: ProviderRef): boolean => !providerRef.provider;

export const getExternalModelsPageLoaded = ({
  namespacesLoaded,
  hasTerminalNamespaceState,
  hasFinishedExternalModelsRequest,
}: {
  namespacesLoaded: boolean;
  hasTerminalNamespaceState: boolean;
  hasFinishedExternalModelsRequest: boolean;
}): boolean => hasTerminalNamespaceState || (namespacesLoaded && hasFinishedExternalModelsRequest);
