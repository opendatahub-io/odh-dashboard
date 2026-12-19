import React from 'react';
import {
  NO_YAML_USAGE_TRACKING,
  useYamlUsageTrackingState,
  type YamlUsageTracking,
} from './yaml/useYamlUsageTrackingState';

/**
 * Tracking state for one deployment wizard session, one part per area of the wizard. Add a new
 * part here rather than another provider.
 */
type DeploymentWizardTracking = {
  yamlUsage: YamlUsageTracking;
};

// Outside a wizard session nothing is recorded
const DeploymentWizardTrackingContext = React.createContext<DeploymentWizardTracking>({
  yamlUsage: NO_YAML_USAGE_TRACKING,
});

type DeploymentWizardTrackingProviderProps = React.PropsWithChildren<{
  yamlSession: Parameters<typeof useYamlUsageTrackingState>[0];
}>;

/** Mount it above anything that remounts mid-session, or what the session recorded is lost. */
export const DeploymentWizardTrackingProvider: React.FC<DeploymentWizardTrackingProviderProps> = ({
  yamlSession,
  children,
}) => {
  const yamlUsage = useYamlUsageTrackingState(yamlSession);

  const value = React.useMemo(() => ({ yamlUsage }), [yamlUsage]);

  return (
    <DeploymentWizardTrackingContext.Provider value={value}>
      {children}
    </DeploymentWizardTrackingContext.Provider>
  );
};

export const useDeploymentWizardTracking = (): DeploymentWizardTracking =>
  React.useContext(DeploymentWizardTrackingContext);
