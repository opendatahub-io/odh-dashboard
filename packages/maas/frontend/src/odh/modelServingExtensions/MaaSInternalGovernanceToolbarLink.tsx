import React from 'react';
import { isLLMInferenceService } from '@odh-dashboard/llmd-serving/types';
import type { Deployment } from '@odh-dashboard/model-serving/extension-points';
import MaaSGovernanceToolbarLink from './MaaSGovernanceToolbarLink';
import { isMaaSDeployment } from './modelDeploymentWizard/maasDeploymentTransformer';

const MaaSInternalGovernanceToolbarLink: React.FC<{
  deployments: readonly Deployment[];
}> = ({ deployments }) => (
  <MaaSGovernanceToolbarLink
    hasMaaSModel={deployments.some(
      ({ model }) => isLLMInferenceService(model) && isMaaSDeployment({ model }),
    )}
  />
);

export default MaaSInternalGovernanceToolbarLink;
