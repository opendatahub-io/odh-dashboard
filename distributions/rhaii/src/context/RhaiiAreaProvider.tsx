import React, { createContext, useMemo, type FC, type PropsWithChildren } from 'react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import {
  AreaContext,
  SupportedArea,
  type IsAreaAvailableStatus,
} from '@odh-dashboard/plugin-core/areas';
import type { ServingCapabilities } from './fetchServingCapabilities';
import {
  useServingCapabilityUpdates,
  type ServingDiscoveryUpdate,
} from './useServingCapabilityUpdates';

export const ServingDiscoveryUpdateContext = createContext<ServingDiscoveryUpdate>({
  initialDiscoveryPending: false,
  wizardAvailability: 'available',
  pending: false,
});

const availableAreaStatus: IsAreaAvailableStatus = {
  status: true,
  devFlags: null,
  featureFlags: null,
  reliantAreas: null,
  requiredCapabilities: null,
  requiredComponents: null,
};

/**
 * The hub follows remote availability and the serving areas follow discovery.
 */
const getAreasStatus = (
  unifiedProjectSelectorEnabled: boolean,
  modelServingEnabled: boolean,
  capabilities: ServingCapabilities,
): Record<string, IsAreaAvailableStatus> => ({
  [SupportedArea.MODEL_SERVING]: { ...availableAreaStatus, status: modelServingEnabled },
  [SupportedArea.K_SERVE]: { ...availableAreaStatus, status: capabilities.kServe },
  [SupportedArea.LLMD_SERVING]: { ...availableAreaStatus, status: capabilities.llmdServing },
  [SupportedArea.UNIFIED_PROJECT_SELECTOR]: {
    ...availableAreaStatus,
    status: unifiedProjectSelectorEnabled,
  },
});

/**
 * Publish the serving areas after their feature flags have been applied.
 */
const RhaiiAreaProvider: FC<PropsWithChildren> = ({ children }) => {
  const [unifiedProjectSelectorEnabled] = useFeatureFlag('unified-project-selector');
  const [modelServingEnabled] = useFeatureFlag(SupportedArea.MODEL_SERVING);
  const { appliedCapabilities, discoveryUpdate } = useServingCapabilityUpdates();

  const areaContextValue = useMemo(
    () =>
      appliedCapabilities && {
        dscStatus: null,
        dsciStatus: null,
        areasStatus: getAreasStatus(
          unifiedProjectSelectorEnabled === true,
          modelServingEnabled === true,
          appliedCapabilities,
        ),
      },
    [appliedCapabilities, unifiedProjectSelectorEnabled, modelServingEnabled],
  );

  // Apply the serving flags before mounting the shell's extension consumers.
  if (!areaContextValue) {
    return null;
  }

  return (
    <AreaContext.Provider value={areaContextValue}>
      <ServingDiscoveryUpdateContext.Provider value={discoveryUpdate}>
        {children}
      </ServingDiscoveryUpdateContext.Provider>
    </AreaContext.Provider>
  );
};

export default RhaiiAreaProvider;
