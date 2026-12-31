import React from 'react';
import { useLocation } from 'react-router-dom';
import { TrackingOutcome } from '@odh-dashboard/analytics/types';
import { useTrackEvent } from '@odh-dashboard/analytics/react';
import { MetadataAnnotation } from '@odh-dashboard/k8s-core';
import { KUEUE_QUEUE_LABEL } from '@odh-dashboard/k8s-core/kueue/workloadStatus';
import { RecursivePartial } from '@odh-dashboard/foundation';
import { SupportedArea, useIsAreaAvailable } from '@odh-dashboard/plugin-core/areas';
import {
  fireModelDeployed as fireDeploymentFormTracking,
  type DeploymentTrackingProperties,
  type ServingRuntimeSource,
} from './deploymentTracking';
import {
  getDeployWizardNavState,
  getModelDeployedTrackingProperties,
  type ModelDeployedTrackingProperties,
} from './deployWizardTracking';
import { useWizardTrackingProperties } from './useWizardTrackingProperties';
import { getRuntimeTelemetry, type RuntimeTelemetryProperties } from './runtimeTelemetry';
import {
  getCapabilityCounts,
  type ModelDeployedCapabilityProperties,
} from './modelCapabilitiesTracking';
import { MODEL_CAPABILITIES_FIELD_ID } from '../../components/deploymentWizard/fields/modelCapabilities/ModelCapabilitiesField';
import type { WizardFormState } from '../../components/deploymentWizard/useDeploymentWizardReducer';
import type { InitialWizardFormData } from '../types/form-data';
import type { ExternalDataMap } from '../../components/deploymentWizard/ExternalDataLoader';
import { DeploymentAssemblyResources } from '../../../extension-points/deployment-wizard';

export const getBaseModelDeployedTrackingProperties = (
  formState: WizardFormState,
): Omit<DeploymentTrackingProperties, 'outcome' | 'success' | 'error'> &
  ModelDeployedCapabilityProperties => {
  const capabilitiesRaw: unknown = formState[MODEL_CAPABILITIES_FIELD_ID];
  const capabilities: string[] = Array.isArray(capabilitiesRaw) ? capabilitiesRaw : [];
  const template = formState.modelServer?.data?.selection?.template;
  const servingRuntimeSource: ServingRuntimeSource | undefined = template?.metadata?.labels?.[
    'platform.opendatahub.io/part-of'
  ]
    ? 'preinstalled'
    : template?.metadata?.annotations?.[MetadataAnnotation.InstalledFromCatalog] === 'true'
    ? 'created-from-catalog'
    : undefined;
  const deploymentMethod = formState.deploymentMethod?.method;
  return {
    deploymentMethod: deploymentMethod === '' ? undefined : deploymentMethod,
    modelType: formState.modelType.data?.type,
    servingRuntimeFormat: formState.modelFormatState.modelFormat?.name,
    numReplicas: formState.numReplicas.data ?? undefined,
    modelLocationType: formState.modelLocationData.data?.type,
    ...getCapabilityCounts(capabilities),
    ...(servingRuntimeSource && { servingRuntimeSource }),
  };
};

const toDeploymentTrackingProperties = (
  properties: ModelDeployedTrackingProperties,
): DeploymentTrackingProperties => {
  const trackingProperties: DeploymentTrackingProperties = {
    outcome: properties.outcome === 'cancel' ? TrackingOutcome.cancel : TrackingOutcome.submit,
    success: properties.success,
  };

  for (const [key, value] of Object.entries(properties)) {
    if (key === 'outcome' || value === undefined) {
      continue;
    }
    trackingProperties[key] = Array.isArray(value) ? value.join(',') : value;
  }

  return trackingProperties;
};

export const useModelDeployedTracking = (
  formState: WizardFormState,
  initialWizardData?: InitialWizardFormData,
  platformId?: string,
  isEdit?: boolean,
  externalData?: ExternalDataMap,
  resources?: RecursivePartial<DeploymentAssemblyResources>,
  submissionSource: 'form' | 'yaml' = 'form',
): {
  fireModelDeployedTracking: (outcome: 'submit' | 'cancel', success?: boolean) => Promise<void>;
} => {
  const location = useLocation();
  const trackEvent = useTrackEvent();
  const { getTrackingProperties } = useWizardTrackingProperties(formState, platformId);

  const isKueueFeatureEnabled = useIsAreaAvailable(SupportedArea.KUEUE).status;
  const kueueQueueName = resources?.model?.metadata?.labels?.[KUEUE_QUEUE_LABEL];

  const fireModelDeployedTracking = React.useCallback(
    async (outcome: 'submit' | 'cancel', success?: boolean) => {
      const platformTrackingProperties = await getTrackingProperties(externalData);
      const template = formState.modelServer?.data?.selection?.template;
      // Edits can retain a deployed runtime that differs from the current wizard selection.
      const hasRuntimeProvenance = submissionSource === 'form' && !isEdit;
      const additionalTracking = {
        ...platformTrackingProperties,
        ...(hasRuntimeProvenance &&
        platformId === SupportedArea.K_SERVE &&
        template?.kind === 'Template'
          ? getRuntimeTelemetry(template)
          : undefined),
      };
      if (!hasRuntimeProvenance) {
        const runtimeKeys: (keyof RuntimeTelemetryProperties)[] = [
          'runtimeResourceType',
          'supportStatus',
          'isFastRhaiisBuild',
          'rhaiisVersion',
        ];
        for (const key of runtimeKeys) {
          delete additionalTracking[key];
        }
      }
      const wizardProperties = getModelDeployedTrackingProperties({
        navState: getDeployWizardNavState(location.state),
        validatedConfigurations: initialWizardData?.validatedConfigurations,
        selectedValidatedConfigurations:
          formState.validatedConfigurationSelection.selectedValidatedConfigurations,
        runtimeArgs: formState.runtimeArgs.data?.args,
        outcome,
        success,
        additionalProperties: {
          ...getBaseModelDeployedTrackingProperties(formState),
          ...additionalTracking,
          ...(isKueueFeatureEnabled
            ? {
                hasKueueEnabled: Boolean(kueueQueueName),
                kueueSubState: 'none',
                isKueueBlocking: false,
                kueueQueueName,
              }
            : undefined),
          admittedReplicaCount: 0,
          primaryDeploymentStatus: 'Pending',
          deploymentKind: resources?.model?.kind,
        },
      });

      fireDeploymentFormTracking(
        trackEvent,
        toDeploymentTrackingProperties(wizardProperties),
        isEdit,
      );
    },
    [
      location.state,
      initialWizardData?.validatedConfigurations,
      formState,
      platformId,
      submissionSource,
      getTrackingProperties,
      trackEvent,
      isEdit,
      externalData,
      isKueueFeatureEnabled,
      resources?.model?.kind,
      kueueQueueName,
    ],
  );

  return { fireModelDeployedTracking };
};
