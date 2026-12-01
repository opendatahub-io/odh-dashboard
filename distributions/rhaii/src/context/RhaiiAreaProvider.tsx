import React, { useLayoutEffect, useMemo, useState, type FC, type PropsWithChildren } from 'react';
import { useFeatureFlag, usePluginStore } from '@openshift/dynamic-plugin-sdk';
import { Alert, AlertActionLink } from '@patternfly/react-core';
import { MODEL_SERVING_CREATE_ACCESS_REVIEW_FLAG } from '@odh-dashboard/model-serving/extension-points/deployment-wizard';
import {
  AreaContext,
  SupportedArea,
  type IsAreaAvailableStatus,
} from '@odh-dashboard/plugin-core/areas';
import { useBootstrapState, useBootstrapReload } from './AppBootstrapProvider';

const servingPlatformNames = { llmdServing: 'LLM-d', kServe: 'KServe' };

const availableAreaStatus: IsAreaAvailableStatus = {
  status: true,
  devFlags: null,
  featureFlags: null,
  reliantAreas: null,
  requiredCapabilities: null,
  requiredComponents: null,
};

/**
 * MODEL_SERVING is the statically composed hub and always available; the serving
 * areas follow the discovered capabilities.
 */
const getAreasStatus = (
  unifiedProjectSelectorEnabled: boolean,
  capabilities: { kServe: boolean; llmdServing: boolean },
): Record<string, IsAreaAvailableStatus> => ({
  [SupportedArea.MODEL_SERVING]: availableAreaStatus,
  [SupportedArea.K_SERVE]: { ...availableAreaStatus, status: capabilities.kServe },
  [SupportedArea.LLMD_SERVING]: { ...availableAreaStatus, status: capabilities.llmdServing },
  [SupportedArea.UNIFIED_PROJECT_SELECTOR]: {
    ...availableAreaStatus,
    status: unifiedProjectSelectorEnabled,
  },
});

/**
 * Mirror the discovered area statuses into the plugin store's feature flags so
 * area-gated extensions follow real cluster capabilities. Children are revealed
 * only after the flags apply, so no extension activates ungated.
 */
const RhaiiAreaProvider: FC<PropsWithChildren> = ({ children }) => {
  const [unifiedProjectSelectorEnabled] = useFeatureFlag('unified-project-selector');
  const { capabilities, unverifiedPlatforms } = useBootstrapState();
  const reload = useBootstrapReload();
  const pluginStore = usePluginStore();

  const areasStatus = useMemo(
    () => getAreasStatus(unifiedProjectSelectorEnabled === true, capabilities),
    [unifiedProjectSelectorEnabled, capabilities],
  );

  const areaContextValue = useMemo(
    () => ({
      dscStatus: null,
      dsciStatus: null,
      areasStatus,
    }),
    [areasStatus],
  );

  const areaFlags = useMemo(() => {
    const flags: Record<string, boolean> = {};
    for (const [area, status] of Object.entries(areasStatus)) {
      flags[area] = status.status;
    }
    return flags;
  }, [areasStatus]);

  const [areaFlagsApplied, setAreaFlagsApplied] = useState(false);
  useLayoutEffect(() => {
    pluginStore.setFeatureFlags({ ...areaFlags, [MODEL_SERVING_CREATE_ACCESS_REVIEW_FLAG]: true });
    setAreaFlagsApplied(true);
  }, [pluginStore, areaFlags]);

  // AppBootstrapProvider owns the spinner; no fallback UI here.
  if (!areaFlagsApplied) {
    return null;
  }

  return (
    <AreaContext.Provider value={areaContextValue}>
      {unverifiedPlatforms.length > 0 && (
        <Alert
          variant="warning"
          isInline
          title="Model serving availability could not be verified"
          data-testid="capabilities-degraded-notice"
          actionLinks={<AlertActionLink onClick={reload}>Retry</AlertActionLink>}
        >
          Serving API discovery failed for{' '}
          {unverifiedPlatforms.map((platform) => servingPlatformNames[platform]).join(', ')}. Click
          Retry to check again.
        </Alert>
      )}
      {children}
    </AreaContext.Provider>
  );
};

export default RhaiiAreaProvider;
