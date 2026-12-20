import React from 'react';
import {
  NO_YAML_USAGE_TRACKING,
  useYamlUsageTrackingState,
  type YamlUsageTracking,
} from './yaml/useYamlUsageTrackingState';

/** Tracking for one visit to the wizard. Add a part here rather than another provider. */
type DeploymentWizardTracking = {
  yamlUsage: YamlUsageTracking;
};

const DeploymentWizardTrackingContext = React.createContext<DeploymentWizardTracking>({
  yamlUsage: NO_YAML_USAGE_TRACKING,
});

/**
 * Mount above anything that remounts during the visit (Refresh, the form remount after a YAML
 * edit), or what was recorded is lost.
 */
export const DeploymentWizardTrackingProvider: React.FC<React.PropsWithChildren> = ({
  children,
}) => {
  const yamlUsage = useYamlUsageTrackingState();

  const value = React.useMemo(() => ({ yamlUsage }), [yamlUsage]);

  return (
    <DeploymentWizardTrackingContext.Provider value={value}>
      {children}
    </DeploymentWizardTrackingContext.Provider>
  );
};

export const useDeploymentWizardTracking = (): DeploymentWizardTracking =>
  React.useContext(DeploymentWizardTrackingContext);
