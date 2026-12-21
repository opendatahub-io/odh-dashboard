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
  modelServingEnabled,
  llmdEnabled,
}: {
  modelServingEnabled: boolean;
  llmdEnabled: boolean;
}): Record<string, IsAreaAvailableStatus> => ({
  [SupportedArea.MODEL_SERVING]: { ...availableAreaStatus, status: modelServingEnabled },
  [SupportedArea.LLMD_SERVING]: { ...availableAreaStatus, status: llmdEnabled },
});

const RhaiiAreaProvider: FC<PropsWithChildren> = ({ children }) => {
  const [modelServingEnabled] = useFeatureFlag(SupportedArea.MODEL_SERVING);
  const [llmdEnabled] = useFeatureFlag(SupportedArea.LLMD_SERVING);

  const areaContextValue = useMemo(
    () => ({
      dscStatus: null,
      dsciStatus: null,
      areasStatus: getAreasStatus({
        modelServingEnabled: modelServingEnabled === true,
        llmdEnabled: llmdEnabled === true,
      }),
    }),
    [llmdEnabled, modelServingEnabled],
  );

  return <AreaContext.Provider value={areaContextValue}>{children}</AreaContext.Provider>;
};

export default RhaiiAreaProvider;
