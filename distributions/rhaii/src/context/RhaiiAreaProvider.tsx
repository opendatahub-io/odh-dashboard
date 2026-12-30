import React, { useMemo, type FC, type PropsWithChildren } from 'react';
import { useFeatureFlag } from '@openshift/dynamic-plugin-sdk';
import {
  AreaContext,
  SupportedArea,
  type IsAreaAvailableStatus,
} from '@odh-dashboard/plugin-core/areas';

const availableAreaStatus: IsAreaAvailableStatus = {
  status: true,
  devFlags: null,
  featureFlags: null,
  reliantAreas: null,
  requiredCapabilities: null,
  requiredComponents: null,
};

const getAreasStatus = ({
  unifiedProjectSelectorEnabled,
  modelServingEnabled,
  llmdEnabled,
}: {
  unifiedProjectSelectorEnabled: boolean;
  modelServingEnabled: boolean;
  llmdEnabled: boolean;
}): Record<string, IsAreaAvailableStatus> => ({
  [SupportedArea.MODEL_SERVING]: { ...availableAreaStatus, status: modelServingEnabled },
  [SupportedArea.LLMD_SERVING]: { ...availableAreaStatus, status: llmdEnabled },
  [SupportedArea.UNIFIED_PROJECT_SELECTOR]: {
    ...availableAreaStatus,
    status: unifiedProjectSelectorEnabled,
  },
});

const RhaiiAreaProvider: FC<PropsWithChildren> = ({ children }) => {
  const [unifiedProjectSelectorEnabled] = useFeatureFlag('unified-project-selector');
  const [modelServingEnabled] = useFeatureFlag(SupportedArea.MODEL_SERVING);
  const [llmdEnabled] = useFeatureFlag(SupportedArea.LLMD_SERVING);

  const areaContextValue = useMemo(
    () => ({
      dscStatus: null,
      dsciStatus: null,
      areasStatus: getAreasStatus({
        unifiedProjectSelectorEnabled: unifiedProjectSelectorEnabled === true,
        modelServingEnabled: modelServingEnabled === true,
        llmdEnabled: llmdEnabled === true,
      }),
    }),
    [llmdEnabled, unifiedProjectSelectorEnabled, modelServingEnabled],
  );

  return <AreaContext.Provider value={areaContextValue}>{children}</AreaContext.Provider>;
};

export default RhaiiAreaProvider;
